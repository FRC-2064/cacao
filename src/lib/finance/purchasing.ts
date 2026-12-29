import type { Account, PurchaseRequest, Purchasing } from '../types';

export function toBuy(r: PurchaseRequest) {
  return r.status === 'approved' ? r.quantity - r.ordered : 0;
}

// Unallocated units and placed orders are disjoint. Partial receipts never
// enter this calculation. The amount moves into expenses only at settlement.
export function reservations({ requests, orders }: Purchasing) {
  const totals: Partial<Record<Account, number>> = {};
  function add(account: Account, cents: number) {
    totals[account] = (totals[account] ?? 0) + cents;
  }
  for (const r of requests) {
    if (r.account) add(r.account, toBuy(r) * r.unitCents);
  }
  for (const o of orders) {
    if (o.payment === 'personal') add(o.account, o.totalCents);
    if (o.payment === 'unpaid') add(o.account, o.estimateCents - o.cancelledCents);
  }
  return totals;
}

export const vendorKey = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();

export function buyingGroups(requests: PurchaseRequest[]) {
  const groups = new Map<string, PurchaseRequest[]>();
  for (const r of requests) {
    if (!toBuy(r)) continue;
    const key = JSON.stringify([vendorKey(r.vendor), r.account, r.category, r.seasonId, r.grantId]);
    const group = groups.get(key) ?? [];
    group.push(r);
    groups.set(key, group);
  }
  return [...groups.values()].sort((a, b) => a[0].vendor.localeCompare(b[0].vendor));
}
