import {
  emailBodyText,
  extractEmailReceipt,
  type UploadedReceiptSuggestions
} from '../../../convex/receiptParsing';

const MAX_PDFS = 3;

/** Read a saved email (.eml), including the text of any PDF receipts attached to it. */
export async function readEmailReceipt(
  bytes: Uint8Array
): Promise<UploadedReceiptSuggestions & { excerpt: string; notice?: string }> {
  const { default: PostalMime } = await import('postal-mime');
  const email = await PostalMime.parse(bytes);
  if (!email.from && !email.subject) {
    throw new Error('This is not a saved email. Choose the .eml file your mail app downloads.');
  }
  let text = emailBodyText(email).slice(0, 32000);
  let notice: string | undefined;
  const pdfs = email.attachments.filter((a) => a.mimeType === 'application/pdf').slice(0, MAX_PDFS);
  for (const pdf of pdfs) {
    if (typeof pdf.content === 'string') continue;
    try {
      const { extractText } = await import('unpdf');
      const result = await extractText(new Uint8Array(pdf.content), {
        mergePages: true,
        pages: [1, 2, 3, 4, 5, 6, 7, 8]
      });
      text += '\n' + result.text.slice(0, 32000);
    } catch {
      notice = 'Could not read a PDF in this email. Check the details yourself.';
    }
  }
  const received = email.date ? new Date(email.date) : undefined;
  return {
    ...extractEmailReceipt({
      subject: email.subject ?? '',
      from: email.from?.address ?? '',
      received: received && Number.isFinite(received.valueOf()) ? received : undefined,
      text
    }),
    excerpt: text.slice(0, 12000),
    notice
  };
}
