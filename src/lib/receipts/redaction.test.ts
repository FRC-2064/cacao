import { describe, expect, it } from 'vitest';
import { getDocumentProxy } from 'unpdf';
import { automaticMasks, isReviewed, receiptPages, reviewedReceipt, visibleText } from './redaction';
import { MAX_STORED_RECEIPT_BYTES } from './compress';

const lines = (...rows: string[]) => rows.map((text, i) => ({
  text, bbox: { x0: 20, x1: 500, y0: i * 50, y1: i * 50 + 30 }
}));

describe('receipt privacy review', () => {
  it('masks an address block including the name while keeping the total', () => {
    const rows = lines('Vendor', 'Ship to:', 'Test Person', '12 Test Street', 'Example, CT 00000', 'Total $19.50');
    expect(visibleText(rows, automaticMasks(rows))).toBe('Vendor\nTotal $19.50');
  });

  it.each([
    'Thank you for your order, Sam!', 'Master•• 1234', 'Ticket Number 123', 'Entry Method: Chip',
    '123 Sample Lane', 'P.O. Box 44', 'Newtown CT 06470', 'pat@example.com',
    '(203) 555-0100', '**** 4567', '4111 1111 1111 1111', 'Order #A123',
    'Tracking 12345', 'Customer: Test Person', 'https://example.com/receipt'
  ])('covers %s', text => {
    const rows = lines(text);
    expect(visibleText(rows, automaticMasks(rows))).toBe('');
  });

  it('preserves card brand and payment amount without card digits', () => {
    const rows = lines('Mastercard', '****1234', 'VISA $40.40');
    expect(visibleText(rows, automaticMasks(rows))).toBe('Mastercard\nVISA $40.40');
  });

  it('drops a whole line from suggestions even if only one character was covered', () => {
    expect(visibleText(lines('Order 123', 'Total $20'), [{ x0: 499, x1: 520, y0: 10, y1: 11 }]))
      .toBe('Total $20');
  });

  const page = {
    jpegBytes: new Uint8Array([255, 216, 255, 217]),
    pixelWidth: 50, pixelHeight: 70, pageWidthPt: 50, pageHeightPt: 70
  };

  it('allows only a newly built copy, with no source name, OCR excerpt or PDF text layer', async () => {
    const { file, parsed } = reviewedReceipt([page, page], 'Secret Person\nTotal $19.50', false);
    expect(file.name).toBe('receipt.pdf');
    expect(isReviewed(file)).toBe(true);
    expect(isReviewed(new File([file], file.name, { type: file.type }))).toBe(false);
    expect(parsed).not.toHaveProperty('excerpt');
    expect(parsed).not.toHaveProperty('suggestedTitle');
    expect(await file.text()).not.toContain('Secret Person');
    const pdf = await getDocumentProxy(new Uint8Array(await file.arrayBuffer()));
    expect(pdf.numPages).toBe(2);
    expect((await (await pdf.getPage(1)).getTextContent()).items).toEqual([]);
    await pdf.cleanup();
  });

  it('fails closed for oversized copies and unreadable inputs', async () => {
    expect(() => reviewedReceipt([{ ...page, jpegBytes: new Uint8Array(MAX_STORED_RECEIPT_BYTES + 1) }], '', true))
      .toThrow(/5 MB/);
    await expect(receiptPages(new File([], 'empty.jpg'), 'image/jpeg').next()).rejects.toThrow(/nonempty/);
  });
});
