import { describe, expect, it } from 'vitest';
import { readEmailReceipt } from './email';

const eml = (headers: Record<string, string>, html: string) =>
  new TextEncoder().encode(
    Object.entries({ 'MIME-Version': '1.0', 'Content-Type': 'text/html; charset=utf-8', ...headers })
      .map(([k, v]) => `${k}: ${v}`)
      .join('\r\n') +
      '\r\n\r\n' +
      html
  );

describe('readEmailReceipt', () => {
  it('reads an order confirmation that has no attachment', async () => {
    const r = await readEmailReceipt(
      eml(
        {
          From: 'Staples <support@orders.staples.com>',
          Subject: 'Your order #5550001112 is in',
          Date: 'Thu, 05 Nov 2026 23:35:29 -0800'
        },
        '<style>.a{color:red}</style><td>Merchandise Total:</td><td>$30.00</td><td>Tax:</td><td>$2.00</td>' +
          '<td>Total:</td><td>&nbsp;$32.00</td>'
      )
    );
    // Sent late on the 5th in California, which is already the 6th for the team.
    expect(r).toMatchObject({
      vendor: 'Staples',
      total: 32,
      orderNumber: '5550001112',
      purchaseDate: '2026-11-06',
      shipping: false
    });
    expect(r.excerpt).not.toContain('color:red');
  });

  it('flags shipping notices', async () => {
    const r = await readEmailReceipt(
      eml({ From: 'Zoro <zoro@e.zoro.com>', Subject: 'Your Zoro order #AB5550001 has shipped.' }, '<p>On its way</p>')
    );
    expect(r).toMatchObject({ shipping: true, orderNumber: 'AB5550001' });
  });

  it('never takes the vendor or date from a person who forwarded the email', async () => {
    const r = await readEmailReceipt(
      eml(
        { From: 'Pat Example <pat@gmail.com>', Subject: 'Fwd: receipt', Date: 'Thu, 05 Nov 2026 12:00:00 -0500' },
        '<p>Sold on https://www.andymark.com</p><p>Order total $12.00</p>'
      )
    );
    expect(r).toMatchObject({ vendor: 'AndyMark', total: 12 });
    expect(r.purchaseDate).toBeUndefined();
  });

  it('rejects a file that is not an email', async () => {
    await expect(readEmailReceipt(new TextEncoder().encode('hello'))).rejects.toThrow('saved email');
  });
});
