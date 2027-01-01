// lucide-svelte 0.475 still emits legacy class components, so these are
// ComponentType rather than Svelte 5's Component.
import type { ComponentType } from 'svelte';
import {
  LayoutDashboard,
  LayoutGrid,
  Wallet,
  Handshake,
  Users,
  ShieldCheck
} from 'lucide-svelte';
import type { NavItem } from '@frc2064/ui';
import { deriveMentorQueue } from '$lib/dashboard/tasks';
import { cacao } from '$lib/stores/cacaoStore.svelte';

interface NavSource {
  href: string;
  label: string;
  mobileLabel?: string;
  hideOnMobile?: boolean;
  icon: ComponentType;
  /** Which pending count, if any, rides as a badge on this item. */
  badge?: 'expenses';
  adminOnly?: boolean;
}

export const NAV_ITEMS: NavSource[] = [
  { href: '/dashboard', label: 'Dashboard', mobileLabel: 'Home', icon: LayoutDashboard },
  { href: '/grants', label: 'Grants', icon: LayoutGrid },
  { href: '/money', label: 'Money', icon: Wallet, badge: 'expenses' },
  { href: '/sponsors', label: 'Sponsors', icon: Handshake },
  { href: '/team', label: 'Team', icon: Users },
  { href: '/admin', label: 'Admin', hideOnMobile: true, icon: ShieldCheck, adminOnly: true }
];

/** Money waiting for a mentor to decide. Nobody else can act on it, so nobody else sees a count. */
function moneyToReview(): number | undefined {
  if (cacao.currentUser.role !== 'admin') return undefined;
  const payerChanges = cacao.purchasing.orders.filter(
    (o) => o.payment !== 'void' && o.payerChange && !o.payerChange.mine
  ).length;
  return deriveMentorQueue({
    user: cacao.currentUser,
    grants: [],
    purchasing: cacao.purchasing,
    expenses: cacao.expenses,
    accessRequests: [],
    pendingReceipts: cacao.pendingReceipts
  }).reduce((n, row) => n + row.count, payerChanges);
}

export function visibleNavItems(isAdmin: boolean): NavSource[] {
  return NAV_ITEMS.filter((item) => !item.adminOnly || isAdmin);
}

/**
 * The finished list the shell renders: admin-only entries filtered out for
 * everyone else, and each badge resolved from a key to a live count.
 *
 * The library's NavItem carries a number because what a badge counts is this
 * app's business, not the design system's.
 */
export function navItems(): NavItem[] {
  return NAV_ITEMS.filter((item) => !item.adminOnly || cacao.currentUser.role === 'admin').map(
    ({ href, label, mobileLabel, hideOnMobile, icon, badge }) => ({
      href,
      label,
      mobileLabel,
      hideOnMobile,
      icon,
      badge: badge === 'expenses' ? moneyToReview() : undefined
    })
  );
}
