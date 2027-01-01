import type { ReceiptMimeType } from '$lib/types';

/** Maximum raw file size accepted from the picker before client-side compression. */
export const MAX_INPUT_RECEIPT_BYTES = 15 * 1024 * 1024;
/** Maximum stored size uploaded to Convex storage after compression (protects the 1 GB free tier). */
export const MAX_STORED_RECEIPT_BYTES = 5 * 1024 * 1024;

const MAX_IMAGE_EDGE_PX = 1600;
const WEBP_QUALITY = 0.72;
const JPEG_QUALITY = 0.75;
const PDF_RENDER_WIDTH_PX = 1240;
const PDF_JPEG_QUALITY = 0.68;
const PDF_MAX_COMPACT_PAGES = 8;
const SCANNED_PDF_COMPACT_THRESHOLD = 120 * 1024;
const DIGITAL_PDF_COMPACT_THRESHOLD = 300 * 1024;

export interface JpegPdfPage {
  jpegBytes: Uint8Array;
  pixelWidth: number;
  pixelHeight: number;
  pageWidthPt: number;
  pageHeightPt: number;
}

export interface PreparedReceiptBlob {
  blob: Blob;
  filename: string;
  mimeType: ReceiptMimeType;
  encoding?: 'gzip';
  originalSizeBytes: number;
  storedSizeBytes: number;
  compacted: boolean;
}

const ASCII = new TextEncoder();

function concatChunks(chunks: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const total = chunks.reduce((sum, c) => sum + c.byteLength, 0);
  const out = new Uint8Array(new ArrayBuffer(total));
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

/**
 * Assemble a compact, spec-compliant PDF 1.4 wrapping JPEG-encoded page images
 * (`/Filter /DCTDecode`). Pure binary assembly so JPEG bytes are never altered.
 */
export function buildJpegPdf(pages: JpegPdfPage[]): Uint8Array<ArrayBuffer> {
  if (pages.length === 0) {
    throw new Error('Cannot build a PDF with zero pages.');
  }

  const chunks: Uint8Array[] = [];
  let length = 0;
  const pushText = (s: string) => {
    const encoded = ASCII.encode(s);
    chunks.push(encoded);
    length += encoded.byteLength;
  };
  const pushBytes = (b: Uint8Array) => {
    chunks.push(b);
    length += b.byteLength;
  };

  pushText('%PDF-1.4\n%\xFF\xFF\xFF\xFF\n');

  const offsets: number[] = [0]; // index 0 is the free head entry
  const beginObj = (objNum: number) => {
    offsets[objNum] = length;
    pushText(`${objNum} 0 obj\n`);
  };
  const endObj = () => pushText('\nendobj\n');

  const pageObjNums = pages.map((_, i) => 3 + i * 3);

  beginObj(1);
  pushText('<< /Type /Catalog /Pages 2 0 R >>');
  endObj();

  beginObj(2);
  pushText(
    `<< /Type /Pages /Kids [${pageObjNums.map((n) => `${n} 0 R`).join(' ')}] /Count ${pages.length} >>`
  );
  endObj();

  for (let i = 0; i < pages.length; i++) {
    const p = pages[i];
    const pageObj = 3 + i * 3;
    const imgObj = pageObj + 1;
    const contentObj = pageObj + 2;
    const wPt = Number(p.pageWidthPt.toFixed(2));
    const hPt = Number(p.pageHeightPt.toFixed(2));
    const content = `q ${wPt} 0 0 ${hPt} 0 0 cm /Im0 Do Q`;

    beginObj(pageObj);
    pushText(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${wPt} ${hPt}] /Resources << /XObject << /Im0 ${imgObj} 0 R >> >> /Contents ${contentObj} 0 R >>`
    );
    endObj();

    beginObj(imgObj);
    pushText(
      `<< /Type /XObject /Subtype /Image /Width ${Math.round(p.pixelWidth)} /Height ${Math.round(p.pixelHeight)} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpegBytes.byteLength} >>\nstream\n`
    );
    pushBytes(p.jpegBytes);
    pushText('\nendstream');
    endObj();

    beginObj(contentObj);
    pushText(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
    endObj();
  }

  const xrefOffset = length;
  const totalObjects = 3 + pages.length * 3;
  pushText(`xref\n0 ${totalObjects}\n`);
  pushText('0000000000 65535 f \n');
  for (let n = 1; n < totalObjects; n++) {
    pushText(`${String(offsets[n]).padStart(10, '0')} 00000 n \n`);
  }
  pushText(`trailer\n<< /Size ${totalObjects} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`);

  return concatChunks(chunks);
}

/** Losslessly gzip bytes using Web Streams `CompressionStream`, or null if unsupported. */
export async function gzipBytes(bytes: Uint8Array): Promise<Uint8Array<ArrayBuffer> | null> {
  if (typeof CompressionStream === 'undefined') return null;
  try {
    const copy = new Uint8Array(new ArrayBuffer(bytes.byteLength));
    copy.set(bytes);
    const stream = new Blob([copy]).stream().pipeThrough(new CompressionStream('gzip'));
    const buffer = await new Response(stream).arrayBuffer();
    return new Uint8Array(buffer);
  } catch {
    return null;
  }
}

function replaceExtension(filename: string, ext: string): string {
  const dot = filename.lastIndexOf('.');
  if (dot > 0) return filename.slice(0, dot) + ext;
  return filename + ext;
}

function canvasToBlob(canvas: HTMLCanvasElement, mimeType: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), mimeType, quality);
  });
}

async function decodeImageDimensions(
  file: File
): Promise<{ source: CanvasImageSource; width: number; height: number; cleanup: () => void }> {
  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(file);
    return {
      source: bitmap,
      width: bitmap.width,
      height: bitmap.height,
      cleanup: () => bitmap.close()
    };
  }
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not decode image.'));
      el.src = url;
    });
    return {
      source: img,
      width: img.naturalWidth || img.width,
      height: img.naturalHeight || img.height,
      cleanup: () => URL.revokeObjectURL(url)
    };
  } catch (e) {
    URL.revokeObjectURL(url);
    throw e;
  }
}

async function compressImageFile(
  file: File,
  mimeType: ReceiptMimeType
): Promise<{ blob: Blob; filename: string; mimeType: ReceiptMimeType; compacted: boolean }> {
  if (typeof document === 'undefined') {
    return { blob: file, filename: file.name, mimeType, compacted: false };
  }
  try {
    const decoded = await decodeImageDimensions(file);
    try {
      const longest = Math.max(decoded.width, decoded.height);
      const scale = longest > MAX_IMAGE_EDGE_PX ? MAX_IMAGE_EDGE_PX / longest : 1;
      const width = Math.max(1, Math.round(decoded.width * scale));
      const height = Math.max(1, Math.round(decoded.height * scale));

      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) return { blob: file, filename: file.name, mimeType, compacted: false };

      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(decoded.source, 0, 0, width, height);

      let encoded = await canvasToBlob(canvas, 'image/webp', WEBP_QUALITY);
      let nextMime: ReceiptMimeType = 'image/webp';
      let nextExt = '.webp';
      if (!encoded || encoded.type !== 'image/webp') {
        encoded = await canvasToBlob(canvas, 'image/jpeg', JPEG_QUALITY);
        nextMime = 'image/jpeg';
        nextExt = '.jpg';
      }

      if (encoded && encoded.size > 0 && encoded.size < file.size) {
        return {
          blob: encoded,
          filename: replaceExtension(file.name, nextExt),
          mimeType: nextMime,
          compacted: true
        };
      }
      return { blob: file, filename: file.name, mimeType, compacted: false };
    } finally {
      decoded.cleanup();
    }
  } catch {
    return { blob: file, filename: file.name, mimeType, compacted: false };
  }
}

async function compactLargePdfBytes(
  pdfBytes: Uint8Array,
  hasText: boolean
): Promise<{ bytes: Uint8Array; compacted: boolean }> {
  if (typeof document === 'undefined') return { bytes: pdfBytes, compacted: false };
  const threshold = hasText ? DIGITAL_PDF_COMPACT_THRESHOLD : SCANNED_PDF_COMPACT_THRESHOLD;
  if (pdfBytes.byteLength <= threshold) return { bytes: pdfBytes, compacted: false };

  try {
    const { getDocumentProxy, registerImageDecoders } = await import('unpdf');
    registerImageDecoders();
    const pdf = await getDocumentProxy(new Uint8Array(pdfBytes));
    try {
      if (pdf.numPages < 1 || pdf.numPages > PDF_MAX_COMPACT_PAGES) {
        return { bytes: pdfBytes, compacted: false };
      }
      const renderedPages: JpegPdfPage[] = [];
      for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
        const page = await pdf.getPage(pageNumber);
        const baseViewport = page.getViewport({ scale: 1 });
        const scale = Math.min(2, Math.max(0.5, PDF_RENDER_WIDTH_PX / Math.max(baseViewport.width, 1)));
        const viewport = page.getViewport({ scale });
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(viewport.width));
        canvas.height = Math.max(1, Math.round(viewport.height));
        const ctx = canvas.getContext('2d');
        if (!ctx) return { bytes: pdfBytes, compacted: false };

        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({
          canvas,
          canvasContext: ctx,
          viewport,
          background: '#ffffff'
        }).promise;

        const jpegBlob = await canvasToBlob(canvas, 'image/jpeg', PDF_JPEG_QUALITY);
        if (!jpegBlob || jpegBlob.size === 0) return { bytes: pdfBytes, compacted: false };
        renderedPages.push({
          jpegBytes: new Uint8Array(await jpegBlob.arrayBuffer()),
          pixelWidth: canvas.width,
          pixelHeight: canvas.height,
          pageWidthPt: baseViewport.width,
          pageHeightPt: baseViewport.height
        });
      }

      const compacted = buildJpegPdf(renderedPages);
      const requiredRatio = hasText ? 0.65 : 0.85;
      if (compacted.byteLength <= pdfBytes.byteLength * requiredRatio) {
        return { bytes: compacted, compacted: true };
      }
      return { bytes: pdfBytes, compacted: false };
    } finally {
      await pdf.cleanup();
    }
  } catch {
    return { bytes: pdfBytes, compacted: false };
  }
}

/**
 * Compress a receipt photo or PDF in the browser so Convex file storage and
 * egress stay tiny (keeping hosting comfortably inside free tiers):
 *
 * - Photos are downscaled to <= 1600px on the longest edge and re-encoded as WebP/JPEG.
 * - Large or scanned PDFs are re-rendered into compact JPEG-in-PDF pages when that
 *   achieves major size savings, and all PDFs are losslessly gzipped for storage
 *   when gzip shrinks them by >= 5% and >= 1 KB.
 */
export async function prepareReceiptForUpload(
  file: File,
  mimeType: ReceiptMimeType,
  options?: { hasText?: boolean; rawBytes?: Uint8Array }
): Promise<PreparedReceiptBlob> {
  const originalSizeBytes = file.size;

  const email = mimeType === 'message/rfc822';
  if (mimeType !== 'application/pdf' && !email) {
    const compressed = await compressImageFile(file, mimeType);
    if (compressed.blob.size > MAX_STORED_RECEIPT_BYTES) {
      throw new Error('This image is still over 5 MB after compression. Try a smaller photo.');
    }
    return {
      blob: compressed.blob,
      filename: compressed.filename,
      mimeType: compressed.mimeType,
      originalSizeBytes,
      storedSizeBytes: compressed.blob.size,
      compacted: compressed.compacted
    };
  }

  const rawBytes = options?.rawBytes ?? new Uint8Array(await file.arrayBuffer());
  const { bytes: candidate, compacted } = email
    ? { bytes: rawBytes, compacted: false }
    : await compactLargePdfBytes(rawBytes, Boolean(options?.hasText));
  const gzipped = await gzipBytes(candidate);
  const useGzip =
    gzipped !== null &&
    gzipped.byteLength <= candidate.byteLength * 0.95 &&
    candidate.byteLength - gzipped.byteLength >= 1024;

  const finalBytes = useGzip ? gzipped : candidate;
  const copy = new Uint8Array(new ArrayBuffer(finalBytes.byteLength));
  copy.set(finalBytes);
  const blob = new Blob([copy], { type: useGzip ? 'application/gzip' : mimeType });

  if (blob.size > MAX_STORED_RECEIPT_BYTES) {
    throw new Error(
      email
        ? 'This email is still over 5 MB after compression. Upload the receipt attached to it instead.'
        : 'This PDF is still over 5 MB after compression. Try splitting or shrinking it first.'
    );
  }

  return {
    blob,
    filename: email && !/\.eml$/i.test(file.name) ? file.name + '.eml' : file.name,
    mimeType,
    encoding: useGzip ? 'gzip' : undefined,
    originalSizeBytes,
    storedSizeBytes: blob.size,
    compacted: compacted || useGzip
  };
}
