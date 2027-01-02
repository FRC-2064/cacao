import { api } from '../../../convex/_generated/api';
import { isReviewed } from './redaction';
import { getConvexClient, convexUrl } from '$lib/convex/client';
import { fetchConvexToken } from '$lib/auth/google.svelte';
import type { ReceiptMimeType, ReceiptUploadPayload } from '$lib/types';
import { MAX_INPUT_RECEIPT_BYTES, MAX_STORED_RECEIPT_BYTES } from './compress';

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
  vendor?: string;
  suggestedTitle?: string;
  total?: number;
  purchaseDate?: string;
  orderNumber?: string;
  expectedDeliveryDate?: string;
  shipping: boolean;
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

export async function uploadReceiptToStorage(
  file: File,
  parsed?: ParsedReceiptFile | null
): Promise<ReceiptUploadPayload> {
  const client = getConvexClient();
  if (!client) {
    throw new Error('Connect to Cacao before uploading receipts.');
  }
  if (!isReviewed(file) || !file.size || file.size > MAX_STORED_RECEIPT_BYTES) {
    throw new Error('Review the receipt before uploading.');
  }
  const mimeType = file.type === 'image/jpeg' ? 'image/jpeg' : 'application/pdf';
  const uploadUrl = await client.mutation(api.receipts.generateUploadUrl, { reviewed: true });
  const res = await fetch(uploadUrl, {
    method: 'POST',
    headers: { 'Content-Type': mimeType },
    body: file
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
    filename: file.name,
    mimeType,
    vendor: parsed?.vendor,
    date: parsed?.purchaseDate,
    total: parsed?.total,
    orderNumber: parsed?.orderNumber,
    expectedDeliveryDate: parsed?.expectedDeliveryDate,
    shipping: parsed?.shipping
  };
}

function parseFilenameHeader(header: string | null, fallback: string): string {
  if (!header) return fallback;
  const match = header.match(/filename="([^"]+)"/i);
  return match?.[1] || fallback;
}

export async function fetchReceiptOriginal(
  receiptId: string,
  options?: { inline?: boolean; team?: boolean }
): Promise<{ blob: Blob; filename: string }> {
  const token = await fetchConvexToken();
  if (!token) throw new Error('Sign in to access receipt files.');
  const qs = new URLSearchParams({ id: receiptId });
  if (options?.team) qs.set('team', '1');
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

export async function openReceiptPreview(receiptId: string, fallbackName = 'receipt.pdf', team = false): Promise<void> {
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
    const { blob, filename } = await fetchReceiptOriginal(receiptId, { inline: true, team });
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
