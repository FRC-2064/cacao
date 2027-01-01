import { describe, expect, it } from 'vitest';
import { getDocumentProxy } from 'unpdf';
import {
  MAX_STORED_RECEIPT_BYTES,
  buildJpegPdf,
  gzipBytes,
  prepareReceiptForUpload
} from './compress';

describe('receipt compression helpers', () => {
  it('builds a valid multi-page JPEG-in-PDF document readable by unpdf', async () => {
    // Minimal JPEG markers (SOI + EOI) are enough to verify valid PDF xref/page structure.
    const fakeJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
    const pdfBytes = buildJpegPdf([
      { jpegBytes: fakeJpeg, pixelWidth: 800, pixelHeight: 1000, pageWidthPt: 612, pageHeightPt: 792 },
      { jpegBytes: fakeJpeg, pixelWidth: 800, pixelHeight: 1000, pageWidthPt: 612, pageHeightPt: 792 }
    ]);

    const header = new TextDecoder('latin1').decode(pdfBytes.subarray(0, 8));
    expect(header).toBe('%PDF-1.4');
    const tail = new TextDecoder('latin1').decode(pdfBytes.subarray(pdfBytes.length - 10));
    expect(tail).toContain('%%EOF');

    const doc = await getDocumentProxy(new Uint8Array(pdfBytes));
    try {
      expect(doc.numPages).toBe(2);
    } finally {
      await doc.cleanup();
    }
  });

  it('losslessly gzips compressible PDFs and round-trips exact bytes', async () => {
    const raw = new TextEncoder().encode('%PDF-1.4\n' + 'Staples Order 1234567890 Total $37.39\n'.repeat(200));
    const compressed = await gzipBytes(raw);
    expect(compressed).not.toBeNull();
    expect(compressed!.byteLength).toBeLessThan(raw.byteLength * 0.25);

    const stream = new Blob([compressed!]).stream().pipeThrough(new DecompressionStream('gzip'));
    const restored = new Uint8Array(await new Response(stream).arrayBuffer());
    expect(restored).toEqual(raw);
  });

  it('prepares compressible PDFs with gzip encoding and reports exact size reduction', async () => {
    const raw = new TextEncoder().encode('%PDF-1.4\n' + 'Line item description 12345\n'.repeat(300));
    const file = new File([raw], 'order.pdf', { type: 'application/pdf' });

    const prepared = await prepareReceiptForUpload(file, 'application/pdf', {
      hasText: true,
      rawBytes: raw
    });
    expect(prepared.encoding).toBe('gzip');
    expect(prepared.mimeType).toBe('application/pdf');
    expect(prepared.compacted).toBe(true);
    expect(prepared.storedSizeBytes).toBeLessThan(raw.byteLength);
    expect(prepared.blob.type).toBe('application/gzip');
  });

  it('rejects files that remain over the 5 MB Convex storage cap', async () => {
    // Pseudo-random incompressible bytes larger than 5 MB.
    const big = new Uint8Array(MAX_STORED_RECEIPT_BYTES + 100 * 1024);
    for (let i = 0; i < big.length; i++) {
      big[i] = (i * 2654435761) >>> 24;
    }
    const file = new File([big], 'huge.jpg', { type: 'image/jpeg' });
    await expect(prepareReceiptForUpload(file, 'image/jpeg')).rejects.toThrow(/5 MB/);
  });

  it('stores a saved email unchanged apart from gzip, always with an .eml name', async () => {
    const raw = 'Subject: Order\r\n\r\n' + 'Order total $12.00\r\n'.repeat(300);
    const prepared = await prepareReceiptForUpload(
      new File([raw], 'Your order', { type: 'message/rfc822' }),
      'message/rfc822'
    );
    expect(prepared).toMatchObject({ filename: 'Your order.eml', mimeType: 'message/rfc822', encoding: 'gzip' });
    const stream = prepared.blob.stream().pipeThrough(new DecompressionStream('gzip'));
    expect(await new Response(stream).text()).toBe(raw);
  });
});
