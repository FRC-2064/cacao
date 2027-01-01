import { emailBodyText, extractReceipt, extractUploadedReceipt } from '../../../convex/receiptParsing';
import { buildJpegPdf, MAX_INPUT_RECEIPT_BYTES, MAX_STORED_RECEIPT_BYTES, type JpegPdfPage } from './compress';
import type { ReceiptMimeType } from '$lib/types';

export interface Box { x0: number; y0: number; x1: number; y1: number }
export interface TextLine { text: string; bbox: Box }

const addressHeader = /\b(?:(?:ship(?:ped|ping)?|bill(?:ed|ing)?|deliver(?:ed|y)?|sold)\s+(?:to|address)|customer (?:name|address)|recipient)\b/i;
const sensitive = [
  /\b(?:thank you for your order[,!]|hi |hello |dear |ticket number|invoice[: #]|application pan|entry method|approval code|app?rv code|auth(?:orization)? code|sequence:|aid:|ref:|tvr:|tsi:|atc:|iad:|arc:|cid:|customer number)/i,
  /(?:[*•xX.\-]\s*){2,}\d{4}\b|^\s*\d{4}\s*$/,
  /@|https?:\/\/|\bwww\./i,
  /\b\d{1,6}\s+.{1,60}\b(?:st|street|ave|avenue|rd|road|dr|drive|ln|lane|ct|court|blvd|boulevard|way|place|pl|circle|cir|pkwy|parkway|terrace|ter|hwy|highway)\b/i,
  /\b(?:p\.?\s*o\.?\s*box|apt|suite|unit)\s*#?\s*\w+|\b[A-Z]{2}\s+\d{5}(?:-\d{4})?\b/i,
  /(?:\d[\s().+-]*){10,}|(?:[*•xX]\s*){3,}\d{2,}/,
  /\b(?:tel|phone|mobile|e-?mail|cardholder|visa|amex|mastercard|discover|ending in|account|tracking|loyalty|member|authorization|auth code|customer id|order (?:number|no\b|#))\b/i,
  /\border\s*#|\b(?:name|customer|contact|address)\s*:/i
];

export function automaticMasks(lines: TextLine[]): Box[] {
  let following = 0;
  const boxes: Box[] = [];
  for (const { text, bbox } of lines) {
    // Keep payment evidence when the line contains only a card brand and amount.
    if (!following && /^\s*(?:mastercard|visa|amex|discover)\s*(?:\$\s*\d+\.\d{2})?\s*$/i.test(text)) continue;
    if (addressHeader.test(text)) following = 5;
    else if (/^\s*(?:subtotal|total|tax|items?|quantity|qty)\b/i.test(text)) following = 0;
    if (following || sensitive.some(pattern => pattern.test(text))) {
      boxes.push({ x0: bbox.x0 - 8, x1: bbox.x1 + 8, y0: bbox.y0 - 5, y1: bbox.y1 + 5 });
    }
    if (following) following--;
  }
  return boxes;
}

export function visibleText(lines: TextLine[], masks: Box[]) {
  return lines.filter(({ bbox: b }) => !masks.some(m =>
    m.x0 <= b.x1 && m.x1 >= b.x0 && m.y0 <= b.y1 && m.y1 >= b.y0
  )).map(l => l.text.trim()).join('\n');
}

function surface(width: number, height: number) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(width);
  canvas.height = Math.ceil(height);
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx || !canvas.width || !canvas.height) throw new Error('Cannot render this receipt on this device.');
  // Document pixels, independent of the application's theme.
  ctx.fillStyle = 'white';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  return ctx;
}

export interface ReceiptPage {
  canvas: HTMLCanvasElement;
  lines?: TextLine[];
  count: number;
  shipping?: boolean;
}

const limit = 12;
const tooLong = 'Split this receipt into files of 12 pages or fewer and try again.';

/** Render only plain text. No remote images, message headers, links or attached files. */
async function* emailPages(file: File): AsyncGenerator<ReceiptPage> {
  const { default: PostalMime } = await import('postal-mime');
  const email = await PostalMime.parse(await file.arrayBuffer());
  if (!email.subject && !email.from) throw new Error('Choose a saved email or its receipt attachment.');
  const shipping = extractReceipt(email.subject ?? '', '').shipping;
  const text = emailBodyText(email).trim();
  if (!text) throw new Error('No readable email body. Choose the receipt attachment instead.');
  if (text.length > 40000) throw new Error(tooLong);
  const rows = text.split(/\r?\n/).flatMap(row =>
    row.trim().replace(/\s+/g, ' ').match(/.{1,78}(?:\s|$)|.{1,78}/gu) ?? []
  );
  const count = Math.ceil(rows.length / 38);
  if (count > limit) throw new Error(tooLong);
  for (let i = 0; i < count; i++) {
    const ctx = surface(1400, 1800);
    ctx.font = '27px monospace';
    ctx.fillStyle = 'black';
    const lines = rows.slice(i * 38, (i + 1) * 38).map((text, index) => {
      const y = 66 + index * 45;
      ctx.fillText(text, 48, y, 1304);
      return { text, bbox: { x0: 40, y0: y - 29, x1: 1360, y1: y + 7 } };
    });
    yield { canvas: ctx.canvas, lines, count, shipping };
  }
}

export async function* receiptPages(file: File, mime: ReceiptMimeType): AsyncGenerator<ReceiptPage> {
  if (!file.size || file.size > MAX_INPUT_RECEIPT_BYTES) throw new Error('Choose a nonempty file up to 15 MB.');
  if (mime === 'message/rfc822') return yield* emailPages(file);
  if (mime === 'application/pdf') {
    const { getDocumentProxy, registerImageDecoders } = await import('unpdf');
    registerImageDecoders();
    const pdf = await getDocumentProxy(new Uint8Array(await file.arrayBuffer()));
    try {
      if (pdf.numPages > limit) throw new Error(tooLong);
      for (let i = 1; i <= pdf.numPages; i++) {
        const page = await pdf.getPage(i);
        const base = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: Math.min(1600 / base.width, 3200 / base.height) });
        const ctx = surface(viewport.width, viewport.height);
        await page.render({ canvas: ctx.canvas, canvasContext: ctx, viewport }).promise;
        yield { canvas: ctx.canvas, count: pdf.numPages };
        page.cleanup();
      }
    } finally {
      await pdf.cleanup();
    }
    return;
  }
  const image = await createImageBitmap(file);
  const scale = Math.min(1, 2400 / Math.max(image.width, image.height));
  try {
    const ctx = surface(image.width * scale, image.height * scale);
    ctx.drawImage(image, 0, 0, ctx.canvas.width, ctx.canvas.height);
    yield { canvas: ctx.canvas, count: 1 };
  } finally {
    image.close();
  }
}

export async function flattenPage(canvas: HTMLCanvasElement, masks: Box[]): Promise<JpegPdfPage> {
  const ctx = surface(canvas.width, canvas.height);
  ctx.drawImage(canvas, 0, 0);
  ctx.fillStyle = 'black';
  for (const { x0, y0, x1, y1 } of masks) {
    ctx.fillRect(Math.floor(x0), Math.floor(y0), Math.ceil(x1) - Math.floor(x0), Math.ceil(y1) - Math.floor(y0));
  }
  const jpeg = await new Promise<Blob | null>(resolve => ctx.canvas.toBlob(resolve, 'image/jpeg', 0.83));
  if (!jpeg?.size || jpeg.type !== 'image/jpeg') throw new Error('Could not create a safe copy. Try a different device.');
  return {
    jpegBytes: new Uint8Array(await jpeg.arrayBuffer()),
    pixelWidth: canvas.width, pixelHeight: canvas.height,
    pageWidthPt: 612, pageHeightPt: 612 * canvas.height / canvas.width
  };
}

const approved = new WeakSet<File>();
export function isReviewed(file: File) { return approved.has(file); }

export function reviewedReceipt(pages: JpegPdfPage[], text: string, photo: boolean) {
  const file = photo
    ? new File([new Uint8Array(pages[0].jpegBytes)], 'receipt.jpg', { type: 'image/jpeg' })
    : new File([buildJpegPdf(pages)], 'receipt.pdf', { type: 'application/pdf' });
  if (file.size > MAX_STORED_RECEIPT_BYTES) throw new Error('The reviewed copy exceeds 5 MB. Split it into smaller files.');
  approved.add(file);
  // Never use the original filename, hidden PDF text, or free-form item suggestions.
  const { vendor, total, purchaseDate, expectedDeliveryDate, orderNumber } =
    extractUploadedReceipt(file.name, text.slice(0, 32000));
  const shipping = extractReceipt(text.split('\n')[0] ?? '', '').shipping;
  return { file, parsed: { vendor, total, purchaseDate, expectedDeliveryDate, orderNumber, shipping } };
}
