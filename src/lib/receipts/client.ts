import { api } from '../../../convex/_generated/api';
import { extractUploadedReceipt } from '../../../convex/receiptParsing';
import { getConvexClient, convexUrl } from '$lib/convex/client';
import { fetchConvexToken } from '$lib/auth/google.svelte';
import type { ReceiptMimeType, ReceiptUploadPayload } from '$lib/types';
import { readEmailReceipt } from './email';
import {
  MAX_INPUT_RECEIPT_BYTES,
  MAX_STORED_RECEIPT_BYTES,
  prepareReceiptForUpload,
  type PreparedReceiptBlob
} from './compress';

export { MAX_INPUT_RECEIPT_BYTES, MAX_STORED_RECEIPT_BYTES };
export const ACCEPTED_RECEIPT_INPUT =
  'application/pdf,image/png,image/jpeg,image/webp,message/rfc822,.pdf,.png,.jpg,.jpeg,.webp,.eml';

const MIME_BY_EXT: Record<string, ReceiptMimeType> = {
  pdf: 'application/pdf',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  eml: 'message/rfc822'
};

export interface ParsedReceiptFile {
  filename: string;
  mimeType: ReceiptMimeType;
  sizeBytes: number;
  storedSizeBytes: number;
  compacted: boolean;
  prepared: PreparedReceiptBlob;
  vendor?: string;
  suggestedTitle?: string;
  total?: number;
  purchaseDate?: string;
  orderNumber?: string;
  expectedDeliveryDate?: string;
  shipping: boolean;
  excerpt: string;
  notice?: string;
  hasText: boolean;
}

export function resolveReceiptMimeType(file: File): ReceiptMimeType | null {
  const raw = file.type.split(';')[0].trim().toLowerCase();
  if (raw === 'application/pdf') return 'application/pdf';
  if (raw === 'image/png') return 'image/png';
  if (raw === 'image/jpeg' || raw === 'image/jpg') return 'image/jpeg';
  if (raw === 'image/webp') return 'image/webp';
  if (raw === 'message/rfc822') return 'message/rfc822';
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  return MIME_BY_EXT[ext] ?? null;
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Validate a locally selected receipt file, extract text from PDFs for
 * instant form auto-fill, and compress images/PDFs in the browser so Convex
 * storage and bandwidth stay minimal.
 */
export async function inspectReceiptFile(file: File): Promise<ParsedReceiptFile> {
  const mimeType = resolveReceiptMimeType(file);
  if (!mimeType) {
    throw new Error('Choose a PDF, a photo (PNG, JPEG or WebP), or a saved email (.eml).');
  }
  if (file.size <= 0) {
    throw new Error('The selected file is empty.');
  }
  if (file.size > MAX_INPUT_RECEIPT_BYTES) {
    throw new Error('Choose a receipt file 15 MB or smaller.');
  }

  if (mimeType === 'message/rfc822') {
    const rawBytes = new Uint8Array(await file.arrayBuffer());
    const suggestions = await readEmailReceipt(rawBytes);
    const prepared = await prepareReceiptForUpload(file, mimeType, { rawBytes });
    return {
      filename: prepared.filename,
      mimeType,
      sizeBytes: file.size,
      storedSizeBytes: prepared.storedSizeBytes,
      compacted: prepared.compacted,
      prepared,
      ...suggestions,
      hasText: true
    };
  }

  if (mimeType !== 'application/pdf') {
    const prepared = await prepareReceiptForUpload(file, mimeType);
    return {
      filename: prepared.filename,
      mimeType: prepared.mimeType,
      sizeBytes: file.size,
      storedSizeBytes: prepared.storedSizeBytes,
      compacted: prepared.compacted,
      prepared,
      shipping: false,
      excerpt: '',
      hasText: false
    };
  }

  const rawPdfBytes = new Uint8Array(await file.arrayBuffer());
  let rawText = '';
  let parseNotice: string | undefined;
  let hasText = false;

  try {
    const { extractText } = await import('unpdf');
    const extracted = await extractText(new Uint8Array(rawPdfBytes), {
      mergePages: true,
      pages: [1, 2, 3, 4, 5, 6, 7, 8]
    });
    rawText = (extracted.text ?? '').trim();
    hasText = rawText.length > 0;
    if (!hasText) {
      parseNotice = 'No selectable text was found in this PDF. Enter the details manually.';
    }
  } catch {
    parseNotice = 'Could not read text from this PDF automatically. Enter the details manually.';
  }

  const prepared = await prepareReceiptForUpload(file, 'application/pdf', {
    hasText,
    rawBytes: rawPdfBytes
  });

  const suggestions = hasText
    ? extractUploadedReceipt(file.name, rawText.slice(0, 32000))
    : { shipping: false };

  return {
    filename: prepared.filename,
    mimeType: prepared.mimeType,
    sizeBytes: file.size,
    storedSizeBytes: prepared.storedSizeBytes,
    compacted: prepared.compacted,
    prepared,
    ...suggestions,
    excerpt: rawText.slice(0, 12000),
    notice: parseNotice,
    hasText
  };
}

/**
 * Upload a compressed receipt blob directly from the browser into private
 * Convex storage (bypassing Vercel completely) and return the metadata payload
 * ready for `expenses.*`, `income.*`, `receipts.attachUpload`, or `receipts.uploadToInbox`.
 */
export async function uploadReceiptToStorage(
  file: File,
  parsed?: ParsedReceiptFile | null
): Promise<ReceiptUploadPayload> {
  const client = getConvexClient();
  if (!client) {
    throw new Error('Connect to Cacao before uploading receipts.');
  }
  const resolvedMime = parsed?.mimeType ?? resolveReceiptMimeType(file);
  if (!resolvedMime) {
    throw new Error('Choose a PDF, a photo (PNG, JPEG or WebP), or a saved email (.eml).');
  }

  const prepared =
    parsed?.prepared ??
    (await prepareReceiptForUpload(file, resolvedMime, { hasText: parsed?.hasText }));

  if (prepared.storedSizeBytes <= 0 || prepared.storedSizeBytes > MAX_STORED_RECEIPT_BYTES) {
    throw new Error('Compressed receipt files must be non-empty and 5 MB or smaller.');
  }

  const uploadUrl = await client.mutation(api.receipts.generateUploadUrl, {});
  const uploadContentType = prepared.encoding === 'gzip' ? 'application/gzip' : prepared.mimeType;
  const res = await fetch(uploadUrl, {
    method: 'POST',
    headers: { 'Content-Type': uploadContentType },
    body: prepared.blob
  });
  if (!res.ok) {
    throw new Error('Could not upload the receipt file. Please try again.');
  }
  const body = (await res.json()) as { storageId?: unknown };
  if (typeof body.storageId !== 'string' || !body.storageId) {
    throw new Error('Upload succeeded without a storage reference. Please try again.');
  }

  return {
    storageId: body.storageId,
    filename: prepared.filename,
    mimeType: prepared.mimeType,
    encoding: prepared.encoding,
    vendor: parsed?.vendor,
    date: parsed?.purchaseDate,
    total: parsed?.total,
    orderNumber: parsed?.orderNumber,
    expectedDeliveryDate: parsed?.expectedDeliveryDate,
    suggestedTitle: parsed?.suggestedTitle,
    shipping: parsed?.shipping,
    excerpt: parsed?.excerpt || undefined,
    notice: parsed?.notice
  };
}

function parseFilenameHeader(header: string | null, fallback: string): string {
  if (!header) return fallback;
  const match = header.match(/filename="([^"]+)"/i);
  return match?.[1] || fallback;
}

export async function fetchReceiptOriginal(
  receiptId: string,
  options?: { inline?: boolean }
): Promise<{ blob: Blob; filename: string }> {
  const token = await fetchConvexToken();
  if (!token) throw new Error('Mentor sign-in is required to access receipt files.');
  const qs = new URLSearchParams({ id: receiptId });
  if (options?.inline) qs.set('disposition', 'inline');
  const endpoint = convexUrl.replace('.convex.cloud', '.convex.site') + '/receipts/original?' + qs;
  const res = await fetch(endpoint, {
    headers: { Authorization: 'Bearer ' + token },
    cache: 'no-store'
  });
  if (!res.ok) throw new Error('Could not download the receipt file.');
  const blob = await res.blob();
  const filename = parseFilenameHeader(res.headers.get('Content-Disposition'), 'receipt');
  return { blob, filename };
}

export async function openReceiptPreview(receiptId: string, fallbackName = 'receipt.pdf'): Promise<void> {
  // Browsers cannot show an email file, and its contents should never run here.
  if (/\.eml$/i.test(fallbackName)) return downloadReceiptOriginal(receiptId, fallbackName);
  // Open the tab synchronously during the click gesture to avoid popup blockers.
  const tab = window.open('about:blank', '_blank');
  if (tab) {
    try {
      tab.opener = null;
    } catch {
      // Cross-origin or sandboxed window; safe to ignore.
    }
  }
  try {
    const { blob, filename } = await fetchReceiptOriginal(receiptId, { inline: true });
    const url = URL.createObjectURL(blob);
    if (tab && !tab.closed) {
      tab.location.replace(url);
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } else {
      const link = document.createElement('a');
      link.href = url;
      link.download = filename || fallbackName;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 5_000);
    }
  } catch (e) {
    if (tab && !tab.closed) tab.close();
    throw e;
  }
}

export async function downloadReceiptOriginal(
  receiptId: string,
  fallbackName = 'receipt'
): Promise<void> {
  const { blob, filename } = await fetchReceiptOriginal(receiptId);
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename || fallbackName;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 5_000);
}
