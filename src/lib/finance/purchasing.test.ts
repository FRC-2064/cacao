import { describe, expect, test } from 'vitest';
import {
  buildQuickBuyExport,
  buyingGroups,
  canonicalVendorName,
  checkoutMatches,
  findVendorProfile,
  parseBatchItems
} from './purchasing';
import type { Expense, PurchaseProject, PurchaseRequest, PurchaseVendor } from '../types';

const baseVendor: PurchaseVendor = {
  _id: 'v1',
  name: 'West Coast Products',
  aliases: ['WCP', 'WCProducts'],
  quickOrderFormat: 'wcp_csv',
  accountStatus: 'active',
  taxExemptStatus: 'approved',
  updatedAt: 1
};

const makeReq = (overrides: Partial<PurchaseRequest>): PurchaseRequest => ({
  _id: 'r1',
  version: 1,
  title: 'Hex bearings',
  vendor: 'WCP',
  quantity: 4,
  unitCents: 399,
  category: 'robot_parts',
  seasonId: 's1',
  status: 'approved',
  neededBy: '2027-01-20',
  mine: true,
  claimed: false,
  claimedByMe: false,
  account: 'hcb_bank',
  ordered: 0,
  received: 0,
  ...overrides
});

describe('vendor canonicalization and grouping', () => {
  test('matches vendor profile by alias and groups aliases together', () => {
    expect(findVendorProfile('wcp', [baseVendor])?._id).toBe('v1');
    expect(canonicalVendorName('WCProducts', [baseVendor])).toBe('West Coast Products');
    const groups = buyingGroups(
      [
        makeReq({ _id: 'r1', vendor: 'WCP' }),
        makeReq({ _id: 'r2', vendor: 'West Coast Products' })
      ],
      [baseVendor]
    );
    expect(groups).toHaveLength(1);
    expect(groups[0].map((r) => r._id)).toEqual(['r1', 'r2']);
  });
});

describe('checkoutMatches', () => {
  const expense = (overrides: Partial<Expense>) =>
    ({
      _id: 'e1',
      title: 'Bearings',
      vendor: 'WCP',
      amount: 54,
      currency: 'USD',
      category: 'robot_parts',
      status: 'pending_approval',
      seasonId: 's1',
      season: '2026-2027',
      paymentMethod: 'personal_reimbursement',
      ...overrides
    }) as Expense;
  const order = {
    request: makeReq({ vendor: 'West Coast Products' }),
    account: 'cash_box' as const,
    cents: 5400,
    vendors: [baseVendor]
  };
  const ids = (list: Expense[]) => list.map((e) => e._id);

  test('separates open claims, purchases already recorded and payments from the order account', () => {
    const expenses = [
      expense({ _id: 'open' }),
      expense({ _id: 'approved', status: 'approved' }),
      expense({ _id: 'repaid', status: 'reimbursed' }),
      expense({ _id: 'bought', status: 'purchased' }),
      expense({ _id: 'cash', status: 'purchased', paymentMethod: 'cash', account: 'cash_box' }),
      expense({ _id: 'school', status: 'purchased', paymentMethod: 'other', account: 'school_account' }),
      expense({ _id: 'rejected', status: 'rejected' })
    ];
    const { claims, recorded, payments } = checkoutMatches(expenses, order);
    expect(ids(claims)).toEqual(['open', 'approved']);
    expect(ids(recorded)).toEqual(['repaid', 'bought', 'cash', 'school']);
    expect(ids(payments)).toEqual(['cash']);
  });

  test('ignores linked expenses and any other vendor, amount, season, category, currency or grant', () => {
    const expenses = [
      expense({ purchaseOrderId: 'o1' }),
      expense({ vendor: 'REV' }),
      expense({ finalPaidAmount: 50 }),
      expense({ seasonId: 's2' }),
      expense({ category: 'tools_shop' }),
      expense({ currency: 'CAD' }),
      expense({ linkedGrantId: 'g1' })
    ];
    expect(checkoutMatches(expenses, order)).toEqual({ claims: [], recorded: [], payments: [] });
  });
});

describe('buildQuickBuyExport', () => {
  test('combines duplicate SKUs across projects for WCP CSV and reports missing part numbers', () => {
    const out = buildQuickBuyExport(
      [
        makeReq({ _id: 'r1', partNumber: 'WCP-0940', quantity: 4, projectId: 'p1' }),
        makeReq({ _id: 'r2', partNumber: 'wcp-0940', quantity: 6, ordered: 2, projectId: 'p2' }),
        makeReq({ _id: 'r3', partNumber: 'WCP-0252', quantity: 2, projectId: 'p1' }),
        makeReq({ _id: 'r4', title: 'Custom gusset', partNumber: undefined, quantity: 3, projectId: 'p2' })
      ],
      { vendorName: 'West Coast Products', format: 'wcp_csv' }
    );
    expect(out.mode).toBe('csv');
    expect(out.filename).toBe('west-coast-products-quick-buy.csv');
    expect(out.content).toBe('"SKU","QTY"\n"WCP-0940","8"\n"WCP-0252","2"');
    expect(out.rowCount).toBe(2);
    expect(out.totalUnits).toBe(10);
    expect(out.missingPartItems.map((r) => r._id)).toEqual(['r4']);
  });

  test('formats McMaster-Carr tab-separated paste output', () => {
    const out = buildQuickBuyExport(
      [
        makeReq({ _id: 'r1', vendor: 'McMaster-Carr', partNumber: '91292A332', quantity: 10 }),
        makeReq({ _id: 'r2', vendor: 'McMaster-Carr', partNumber: '7540K135', quantity: 2 })
      ],
      { vendorName: 'McMaster-Carr', format: 'mcmaster_paste' }
    );
    expect(out.mode).toBe('paste');
    expect(out.content).toBe('91292A332\t10\n7540K135\t2');
  });

  test('generic CSV includes project name, items without part numbers, and guards formulas', () => {
    const projects: PurchaseProject[] = [
      { _id: 'p1', name: 'Pit / Battery Cart', seasonId: 's1', category: 'tools_shop', archived: false, updatedAt: 1 }
    ];
    const out = buildQuickBuyExport(
      [
        makeReq({
          _id: 'r1',
          title: '=SUM(A1:A2)',
          partNumber: undefined,
          quantity: 1,
          unitCents: 1624,
          projectId: 'p1',
          itemLink: 'https://example.com/item'
        })
      ],
      { vendorName: 'Zoro', format: 'generic_csv', projects }
    );
    expect(out.missingPartItems).toEqual([]);
    expect(out.content).toBe(
      "Part Number,Quantity,Item,Project,Unit Estimate ($),Link\n,1,'=SUM(A1:A2),Pit / Battery Cart,16.24,https://example.com/item"
    );
  });
});

describe('parseBatchItems', () => {
  test('parses markdown tables with links, SKUs, and prices while skipping subtotal rows', () => {
    const md = `
| Item | Vendor | Part # | Qty | Unit Est. | Link |
|---|---|---|---:|---:|---|
| Drawer slides (1 pair) | Zoro | \`G8672716\` | 1 | $16.24 | [Zoro](https://www.zoro.com/item) |
| Blue SB120 kit | Powerwerx | — | 2 | $18.11 | [Powerwerx](https://powerwerx.com/sb120) |
| **Subtotal** | | | | **$52.46** | |
`;
    expect(parseBatchItems(md)).toEqual([
      {
        title: 'Drawer slides (1 pair)',
        vendor: 'Zoro',
        partNumber: 'G8672716',
        quantity: 1,
        unitPrice: '16.24',
        itemLink: 'https://www.zoro.com/item'
      },
      {
        title: 'Blue SB120 kit',
        vendor: 'Powerwerx',
        partNumber: '',
        quantity: 2,
        unitPrice: '18.11',
        itemLink: 'https://powerwerx.com/sb120'
      }
    ]);
  });

  test('parses WCP Quick Buy quoted SKU,QTY CSV and infers vendor', () => {
    const wcpCsv = `"SKU","QTY"\n"WCP-0914","4"\n"WCP-1023","4"\n"WCP-1554","20"`;
    expect(parseBatchItems(wcpCsv)).toEqual([
      {
        title: '',
        vendor: 'West Coast Products',
        partNumber: 'WCP-0914',
        quantity: 4,
        unitPrice: '',
        itemLink: ''
      },
      {
        title: '',
        vendor: 'West Coast Products',
        partNumber: 'WCP-1023',
        quantity: 4,
        unitPrice: '',
        itemLink: ''
      },
      {
        title: '',
        vendor: 'West Coast Products',
        partNumber: 'WCP-1554',
        quantity: 20,
        unitPrice: '',
        itemLink: ''
      }
    ]);
  });

  test('parses headerless SKU + QTY lines for REV and AndyMark', () => {
    const text = `REV-21-1652\t2\nam-3104\t5`;
    expect(parseBatchItems(text)).toEqual([
      { title: '', vendor: 'REV Robotics', partNumber: 'REV-21-1652', quantity: 2, unitPrice: '', itemLink: '' },
      { title: '', vendor: 'AndyMark', partNumber: 'am-3104', quantity: 5, unitPrice: '', itemLink: '' }
    ]);
  });
});
