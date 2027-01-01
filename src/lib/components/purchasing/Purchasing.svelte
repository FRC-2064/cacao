<script lang="ts">
  import { slide } from 'svelte/transition';
  import { dur, emphasizedAccel, emphasizedDecel } from '@frc2064/ui/motion';
  import { phone } from '@frc2064/ui/viewport';
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import {
    ActionMenu,
    Banner,
    Card,
    Checkbox,
    EmptyState,
    FilterBar,
    FilterDrawer,
    FilterPopover,
    M3Select,
    PageHeader,
    SectionHeader,
    SegmentedList,
    SegmentedRow,
    StatusPill,
    StatusText,
    Switch
  } from '@frc2064/ui';
  import {
    History,
    Building2,
    CheckCheck,
    ChevronRight,
    Copy,
    Download,
    ExternalLink,
    FolderPlus,
    PackageCheck,
    PackageX,
    Pencil,
    Plus,
    ShoppingCart,
    Wallet
  } from 'lucide-svelte';
  import { cacao } from '$lib/stores/cacaoStore.svelte';
  import { ACCOUNT_META, EXPENSE_CATEGORY_META } from '$lib/finance/categories';
  import { formatUSD } from '$lib/finance/currency';
  import { formatDay, todayISO } from '$lib/finance/dates';
  import {
    QUICK_ORDER_FORMAT_META,
    VENDOR_ACCOUNT_META,
    VENDOR_TAX_EXEMPT_META,
    buildQuickBuyExport,
    buyingGroups,
    canonicalVendorName,
    findVendorProfile,
    reservations,
    toBuy,
    vendorKey
  } from '$lib/finance/purchasing';
  import type {
    PurchaseLine,
    PurchaseOrder,
    PurchaseProject,
    PurchaseRequest,
    PurchaseVendor
  } from '$lib/types';
  import RequestModal from './RequestModal.svelte';
  import ReviewModal from './ReviewModal.svelte';
  import CheckoutModal from './CheckoutModal.svelte';
  import CancelItemModal from './CancelItemModal.svelte';
  import AccountModal from './AccountModal.svelte';
  import PayerModal from './PayerModal.svelte';
  import VendorModal from './VendorModal.svelte';
  import ProjectModal from './ProjectModal.svelte';
  import { api, ref, save, type Id } from './actions';

  /** Requests filed in Expenses before Purchasing existed, in the filter that shows them. */
  const olderRequestsHref = $derived.by(() => {
    const older = cacao.expenses.filter(
      (e) => !e.purchaseOrderId && e.paymentMethod !== 'personal_reimbursement'
    );
    const status = ['pending_approval', 'approved'].find((s) => older.some((e) => e.status === s));
    return status && '/money?status=' + status;
  });
  const admin = $derived(cacao.currentUser.role === 'admin');
  const viewer = $derived(cacao.currentUser.role === 'viewer');
  const data = $derived(cacao.purchasing);
  const requests = $derived(new Map(data.requests.map((r) => [r._id, r])));
  const projectsById = $derived(new Map(data.projects.map((p) => [p._id, p])));

  const requestOrders = $derived.by(() => {
    const byRequest = new Map<string, PurchaseOrder[]>();
    for (const order of data.orders) {
      for (const line of order.lines) {
        const group = byRequest.get(line.requestId) ?? [];
        group.push(order);
        byRequest.set(line.requestId, group);
      }
    }
    return byRequest;
  });

  const focusedOrder = $derived(page.url.searchParams.get('order'));
  const focusedRequest = $derived(focusedOrder ? null : page.url.searchParams.get('request'));
  const focusedBuy = $derived(focusedOrder || focusedRequest ? null : page.url.searchParams.get('buy'));
  const focus = $derived(focusedOrder || focusedRequest || focusedBuy);

  const tabs = ['requests', 'buy', 'orders', 'vendors'];
  const tab = $derived(
    focusedOrder
      ? 'orders'
      : focusedBuy
        ? 'buy'
        : focusedRequest
          ? 'requests'
          : (tabs.find((t) => t === page.url.searchParams.get('tab')) ?? 'requests')
  );
  const tabHref = (t: string) => '/money?view=purchasing' + (t === 'requests' ? '' : '&tab=' + t);
  const showTab = (t: string) => goto(tabHref(t), { noScroll: true, keepFocus: true });
  let search = $state('');
  let projectFilter = $state('all');
  let mine = $state(false);
  let history = $state(false);
  let missingReceipts = $state(false);

  // Project cards on Requests start folded by default; user toggles are kept
  // in expandedGroups, while search/project filter/deep-link auto-expand
  // matching groups (still collapsible via collapsedInFilter).
  let expandedGroups = $state<Record<string, boolean>>({});
  let collapsedInFilter = $state<Record<string, boolean>>({});

  // Per-vendor-group unchecked project keys (checked by default so everything
  // ready to buy is included until a mentor unchecks a project for this checkout).
  let uncheckedProjects = $state<Record<string, boolean>>({});
  let exportWarning = $state('');

  let edit = $state<{ request?: PurchaseRequest; initialProjectId?: string } | undefined>();
  let review = $state<{ request?: PurchaseRequest; batch?: { title: string; requests: PurchaseRequest[] } }>();
  let checkout = $state<{ items: PurchaseRequest[]; order?: PurchaseOrder }>();
  let payerEdit = $state<PurchaseOrder>();
  let accountEdit = $state<{ request?: PurchaseRequest; order?: PurchaseOrder }>();
  let cancelling = $state<{ request: PurchaseRequest; line: PurchaseLine }>();
  let vendorEdit = $state<{ vendor?: PurchaseVendor; initialName?: string } | undefined>();
  let projectEdit = $state<PurchaseProject | 'new' | undefined>();
  let error = $state('');
  let busy = $state(false);

  const query = $derived(search.toLowerCase().trim());
  const autoExpandGroups = $derived(Boolean(focusedRequest || query || projectFilter !== 'all'));

  $effect(() => {
    void focusedRequest;
    void query;
    void projectFilter;
    collapsedInFilter = {};
  });

  function isGroupExpanded(key: string) {
    return autoExpandGroups ? !collapsedInFilter[key] : Boolean(expandedGroups[key]);
  }

  function toggleGroup(key: string) {
    if (autoExpandGroups) {
      collapsedInFilter = { ...collapsedInFilter, [key]: !collapsedInFilter[key] };
    } else {
      expandedGroups = { ...expandedGroups, [key]: !expandedGroups[key] };
    }
  }
  const selectedSeasonId = $derived(cacao.seasons.find((s) => s.label === cacao.selectedSeason)?._id);
  const seasonRequests = $derived(
    data.requests.filter((r) => !selectedSeasonId || selectedSeasonId === r.seasonId)
  );
  const seasonOrders = $derived(
    data.orders.filter((o) => !selectedSeasonId || selectedSeasonId === o.seasonId)
  );
  const seasonProjects = $derived(
    data.projects.filter((p) => !selectedSeasonId || selectedSeasonId === p.seasonId)
  );

  const reserved = $derived(
    Object.values(reservations({ requests: seasonRequests, orders: seasonOrders })).reduce(
      (sum, n) => sum + n,
      0
    )
  );

  const open = (r: PurchaseRequest) => r.status === 'pending' || toBuy(r) > 0 || r.received < r.ordered;
  const outstanding = (o: PurchaseOrder) => o.lines.reduce((n, l) => n + l.quantity - l.received, 0);
  const needsPayment = (o: PurchaseOrder) => o.payment === 'personal' || o.payment === 'unpaid';
  const missingReceipt = (o: PurchaseOrder) => admin && o.documentation === 'missing';
  const orderOpen = (o: PurchaseOrder) => outstanding(o) > 0 || needsPayment(o) || missingReceipt(o) || !!o.payerChange;

  const activeFilterCount = $derived(
    (projectFilter !== 'all' ? 1 : 0) +
      (mine ? 1 : 0) +
      (tab !== 'buy' && tab !== 'vendors' && history ? 1 : 0) +
      (admin && tab === 'orders' && missingReceipts ? 1 : 0)
  );

  function clearFilters() {
    projectFilter = 'all';
    mine = false;
    history = false;
    missingReceipts = false;
  }

  const matching = $derived(
    seasonRequests
      .filter((r) => {
        if (mine && !r.mine) return false;
        if (projectFilter === 'none' && r.projectId) return false;
        if (projectFilter !== 'all' && projectFilter !== 'none' && r.projectId !== projectFilter) {
          return false;
        }
        if (!query) return true;
        const projName = r.projectId ? (projectsById.get(r.projectId)?.name ?? '') : '';
        const canonVendor = canonicalVendorName(r.vendor, data.vendors);
        return [r.vendor, canonVendor, r.title, r.partNumber, r.subsystem, projName, r.requesterName]
          .join(' ')
          .toLowerCase()
          .includes(query);
      })
      .sort((a, b) => a.neededBy.localeCompare(b.neededBy))
  );

  const shownRequests = $derived(
    focusedRequest
      ? data.requests.filter((r) => r._id === focusedRequest)
      : matching.filter((r) => history || open(r))
  );

  // Group requests by project for a cleaner, scannable layout.
  const requestGroups = $derived.by(() => {
    const map = new Map<
      string,
      { key: string; project?: PurchaseProject; title: string; items: PurchaseRequest[] }
    >();
    for (const r of shownRequests) {
      const proj = r.projectId ? projectsById.get(r.projectId) : undefined;
      const gKey = proj ? proj._id : '__standalone__';
      const entry = map.get(gKey) ?? {
        key: gKey,
        project: proj,
        title: proj ? proj.name : 'Standalone requests',
        items: []
      };
      entry.items.push(r);
      map.set(gKey, entry);
    }
    return [...map.values()].sort((a, b) => {
      if (a.key === '__standalone__') return 1;
      if (b.key === '__standalone__') return -1;
      return a.title.localeCompare(b.title);
    });
  });

  const groups = $derived.by(() => {
    if (focusedBuy) {
      const all = [...data.requests].sort((a, b) => a.neededBy.localeCompare(b.neededBy));
      return buyingGroups(all, data.vendors).filter((g) => g.some((r) => r._id === focusedBuy));
    }
    return buyingGroups(matching, data.vendors);
  });

  const matchingIds = $derived(new Set(matching.map((r) => r._id)));
  const orders = $derived(
    (focusedOrder ? data.orders : seasonOrders).filter((o) =>
      focusedOrder
        ? focusedOrder === o._id
        : (!(admin && missingReceipts) || missingReceipt(o)) &&
          (history || orderOpen(o)) &&
          (o.lines.some((l) => matchingIds.has(l.requestId)) ||
            (!mine && !!query && o.reference?.toLowerCase().includes(query)))
    )
  );

  const filteredVendors = $derived(
    data.vendors.filter(
      (v) =>
        !query ||
        [v.name, ...v.aliases, v.accountEmail, v.taxExemptNotes, v.notes]
          .filter(Boolean)
          .join(' ')
          .toLowerCase()
          .includes(query)
    )
  );

  const unconfiguredVendors = $derived.by(() => {
    const names = new Map<string, { name: string; count: number }>();
    const add = (raw?: string) => {
      if (!raw?.trim()) return;
      if (findVendorProfile(raw, data.vendors)) return;
      const k = vendorKey(raw);
      const entry = names.get(k) ?? { name: raw.trim(), count: 0 };
      entry.count++;
      names.set(k, entry);
    };
    for (const r of data.requests) add(r.vendor);
    for (const o of data.orders) add(o.vendor);
    return [...names.values()]
      .filter((v) => !query || v.name.toLowerCase().includes(query))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  });

  const filters = $derived([
    { value: 'requests', label: 'Requests', count: seasonRequests.filter(open).length },
    { value: 'buy', label: 'To buy', count: seasonRequests.filter((r) => toBuy(r)).length || undefined },
    { value: 'orders', label: 'Orders', count: seasonOrders.filter(orderOpen).length || undefined }
  ]);

  function groupKey(group: PurchaseRequest[]) {
    const first = group[0];
    return `${vendorKey(canonicalVendorName(first.vendor, data.vendors))}|${first.account}|${first.category}|${first.seasonId}|${first.grantId ?? ''}`;
  }

  function projectBucketKey(r: PurchaseRequest) {
    return r.projectId ?? '__standalone__';
  }

  function projectBucketsForGroup(group: PurchaseRequest[]) {
    const map = new Map<string, { key: string; label: string; count: number; cents: number }>();
    for (const r of group) {
      const pKey = projectBucketKey(r);
      const proj = r.projectId ? projectsById.get(r.projectId) : undefined;
      const entry = map.get(pKey) ?? {
        key: pKey,
        label: proj ? proj.name : 'Standalone',
        count: 0,
        cents: 0
      };
      entry.count++;
      entry.cents += toBuy(r) * r.unitCents;
      map.set(pKey, entry);
    }
    return [...map.values()].sort((a, b) => {
      if (a.key === '__standalone__') return 1;
      if (b.key === '__standalone__') return -1;
      return a.label.localeCompare(b.label);
    });
  }

  function isProjectChecked(gKey: string, pKey: string) {
    return !uncheckedProjects[`${gKey}::${pKey}`];
  }

  function toggleGroupProject(gKey: string, pKey: string, checked: boolean) {
    const compound = `${gKey}::${pKey}`;
    const next = { ...uncheckedProjects };
    if (checked) delete next[compound];
    else next[compound] = true;
    uncheckedProjects = next;
  }

  function checkedItemsInGroup(group: PurchaseRequest[], gKey: string) {
    return group.filter((r) => isProjectChecked(gKey, projectBucketKey(r)));
  }

  function requestStatusPill(r: PurchaseRequest): {
    tone: 'warning' | 'error' | 'neutral' | 'primary' | 'success' | 'info';
    label: string;
  } {
    if (r.status === 'pending') return { tone: 'warning', label: 'Needs review' };
    if (r.status === 'declined') return { tone: 'error', label: 'Declined' };
    if (r.status === 'cancelled') {
      return { tone: 'neutral', label: r.ordered ? 'Remainder cancelled' : 'Cancelled' };
    }
    if (toBuy(r)) return { tone: 'primary', label: `${toBuy(r)} to buy` };
    if (r.received === r.quantity) return { tone: 'success', label: 'Received' };
    return { tone: 'info', label: 'Ordered' };
  }

  function requestGroupStatus(
    items: PurchaseRequest[],
    pendingCount: number,
    overdueCount: number
  ): { tone: 'warning' | 'error' | 'primary' | 'info' | 'success' | 'neutral'; label: string } | null {
    if (pendingCount > 0) {
      return {
        tone: 'warning',
        label: pendingCount === items.length ? 'Needs review' : `${pendingCount} need review`
      };
    }
    if (overdueCount > 0) {
      return {
        tone: 'error',
        label: overdueCount === items.length ? 'Overdue' : `${overdueCount} overdue`
      };
    }
    const toBuyCount = items.filter((r) => toBuy(r) > 0).length;
    if (toBuyCount > 0) {
      return {
        tone: 'primary',
        label: toBuyCount === items.length ? 'Ready to buy' : `${toBuyCount} to buy`
      };
    }
    const orderedCount = items.filter((r) => r.status === 'approved' && r.received < r.quantity).length;
    if (orderedCount > 0) {
      return {
        tone: 'info',
        label: orderedCount === items.length ? 'Ordered' : `${orderedCount} ordered`
      };
    }
    if (items.every((r) => r.status === 'approved' && r.received === r.quantity)) {
      return { tone: 'success', label: 'Received' };
    }
    return null;
  }

  function triggerDownload(filename: string, content: string, mime = 'text/csv;charset=utf-8') {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function runQuickBuyExport(
    selectedItems: PurchaseRequest[],
    vendorName: string,
    profile?: PurchaseVendor,
    overrideFormat?: PurchaseVendor['quickOrderFormat']
  ) {
    exportWarning = '';
    const format = overrideFormat ?? profile?.quickOrderFormat ?? 'generic_csv';
    const result = buildQuickBuyExport(selectedItems, {
      vendorName,
      format,
      projects: data.projects
    });
    if (result.rowCount === 0) {
      exportWarning = `None of the selected ${vendorName} items have a part number for ${QUICK_ORDER_FORMAT_META[format].shortLabel}. Add part numbers or export Detailed CSV.`;
      return;
    }
    if (result.missingPartItems.length > 0) {
      exportWarning = `${result.missingPartItems.length} selected ${vendorName} ${result.missingPartItems.length === 1 ? 'item has' : 'items have'} no part number and ${result.missingPartItems.length === 1 ? 'was' : 'were'} omitted from SKU export.`;
    }
    if (result.mode === 'paste') {
      try {
        await navigator.clipboard.writeText(result.content);
        cacao.showToast(`Copied ${result.rowCount} SKUs (${result.totalUnits} units) for ${vendorName}`);
      } catch {
        triggerDownload(result.filename, result.content, 'text/plain;charset=utf-8');
        cacao.showToast(`Downloaded ${result.filename}`);
      }
      return;
    }
    triggerDownload(result.filename, result.content);
    cacao.showToast(`Exported ${result.rowCount} lines (${result.totalUnits} units) to ${result.filename}`);
  }

  async function confirmArrival(line: PurchaseLine, arrived: boolean) {
    if (busy) return;
    busy = true;
    error = await save(
      (c) =>
        c.mutation(api.purchasing.receive, {
          id: line._id as Id<'purchaseLines'>,
          previous: line.received,
          received: arrived ? line.quantity : 0
        }),
      arrived ? 'Marked as arrived' : 'Marked as not arrived'
    );
    busy = false;
  }

  async function claim(r: PurchaseRequest) {
    if (busy) return;
    if (
      r.claimed &&
      !r.claimedByMe &&
      !confirm('Release this buyer’s claim? Check with them first to prevent duplicate orders.')
    ) {
      return;
    }
    busy = true;
    error = await save(
      (c) => c.mutation(api.purchasing.claim, { ...ref(r), release: r.claimed }),
      r.claimed ? 'Claim released' : 'Assigned to you'
    );
    busy = false;
  }

  async function claimMany(items: PurchaseRequest[]) {
    if (busy || !items.length) return;
    busy = true;
    error = await save(
      (c) => c.mutation(api.purchasing.claimBatch, { items: items.map(ref), release: false }),
      `Claimed ${items.length} ${items.length === 1 ? 'item' : 'items'}`
    );
    busy = false;
  }
</script>

<PageHeader
  title={tab === 'vendors' ? 'Vendors' : 'Purchasing'}
  stat={tab === 'vendors' ? undefined : formatUSD(reserved / 100) + ' reserved · ' + (selectedSeasonId ? cacao.selectedSeason : 'All seasons')}
  compactMobile
>
  {#snippet actions()}
    {#if !phone.current && tab !== 'vendors'}
      {#if olderRequestsHref}<a class="btn btn-text" href={olderRequestsHref}>Older requests</a>{/if}
      <a class="btn btn-text" href={tabHref('vendors')}>Vendors</a>
    {/if}
    {#if !focus}
      {#if tab === 'vendors' && admin}
        <button type="button" class="btn btn-filled max-md:!px-3" onclick={() => (vendorEdit = {})}>
          <Plus size={18} class="max-[360px]:hidden" />
          <span>Add vendor</span>
        </button>
      {:else}
        <button
          type="button"
          class="btn btn-filled max-md:!px-3"
          disabled={viewer}
          onclick={() => (edit = {})}
        >
          <Plus size={18} class="max-[360px]:hidden" />
          <span>New request</span>
        </button>
      {/if}
    {/if}
    {#if phone.current && tab !== 'vendors'}
      <ActionMenu
        label="More purchasing actions"
        items={[
          ...(!viewer ? [{ label: 'New project', icon: FolderPlus, onclick: () => projectEdit = 'new' }] : []),
          { label: 'Vendors', icon: Building2, href: tabHref('vendors') },
          ...(olderRequestsHref ? [{ label: 'Older requests', icon: History, href: olderRequestsHref }] : [])
        ]}
      />
    {/if}
  {/snippet}
</PageHeader>

<div class="space-y-3 type-num md:space-y-5">
  {#if focus || tab === 'vendors'}
    <a class="btn btn-tonal" href="/money?view=purchasing">All purchases</a>
  {/if}
  {#if !focus}
    <FilterBar
      class="money-search"
      mobileOptions="scroll"
      options={tab === 'vendors' ? [] : phone.current ? filters.map(({ value, label }) => ({ value, label })) : filters}
      value={tab}
      onchange={showTab}
      showSearch
      bind:search
      searchPlaceholder={phone.current
        ? (tab === 'vendors' ? 'Find vendors' : 'Search purchases')
        : (tab === 'vendors' ? 'Find vendor or email' : 'Find part, project, or vendor')}
    >
      {#snippet trailing()}
        {#if tab !== 'vendors'}
          {#snippet filterControls()}
            <div class="space-y-3">
              <M3Select
                label="Season"
                compact={!phone.current}
                bind:value={cacao.selectedSeason}
                options={[
                  { value: 'all', label: 'All seasons' },
                  ...cacao.seasons.map((s) => ({ value: s.label, label: s.label }))
                ]}
              />
              <M3Select
                label="Project"
                compact={!phone.current}
                bind:value={projectFilter}
                options={[
                  { value: 'all', label: 'All projects' },
                  { value: 'none', label: 'Standalone only' },
                  ...seasonProjects.map((p) => ({
                    value: p._id,
                    label: p.archived ? `${p.name} (archived)` : p.name
                  }))
                ]}
              />
              {#if !viewer}
                <Switch label="My requests only" bind:checked={mine} size="sm" />
              {/if}
              {#if tab !== 'buy'}
                <Switch label="Include closed" bind:checked={history} size="sm" />
              {/if}
              {#if admin && tab === 'orders'}
                <Switch label="Missing receipts only" bind:checked={missingReceipts} size="sm" />
              {/if}
              {#if !viewer && !phone.current}
                <button
                  type="button"
                  class="btn btn-tonal btn-sm w-full"
                  onclick={() => (projectEdit = 'new')}
                >
                  <FolderPlus size={15} />
                  <span>New project</span>
                </button>
              {/if}
            </div>
          {/snippet}

          {#if phone.current}
            <FilterDrawer
              activeCount={activeFilterCount}
              count={tab === 'requests' ? shownRequests.length : tab === 'buy' ? groups.reduce((n, g) => n + g.length, 0) : orders.length}
              onclear={clearFilters}
            >
              {@render filterControls()}
            </FilterDrawer>
          {:else}
            <FilterPopover activeCount={activeFilterCount} onclear={clearFilters}>
              {@render filterControls()}
            </FilterPopover>
          {/if}
        {/if}
      {/snippet}
    </FilterBar>
  {/if}

  {#if error}<Banner tone="error" dismissible ondismiss={() => (error = '')}>{error}</Banner>{/if}
  {#if exportWarning}
    <Banner tone="warning" dismissible ondismiss={() => (exportWarning = '')}>{exportWarning}</Banner>
  {/if}

  {#if tab === 'requests'}
    {#if requestGroups.length > 0}
      <div class="space-y-3">
        {#each requestGroups as group (group.key)}
          {@const pendingInGroup = group.items.filter((r) => r.status === 'pending')}
          {@const overdueInGroup = group.items.filter((r) => open(r) && r.neededBy < todayISO())}
          {@const groupTotal = group.items.reduce((sum, r) => sum + r.quantity * r.unitCents, 0)}
          {@const groupStatus = requestGroupStatus(group.items, pendingInGroup.length, overdueInGroup.length)}
          {@const expanded = isGroupExpanded(group.key)}
          {@const hasHeaderActions = (admin && pendingInGroup.length > 1) || (!viewer && Boolean(group.project))}
          {@const panelId = `purchasing-group-${group.key}`}
          <section class="project-card" class:is-expanded={expanded}>
            <div class="project-card-header">
              <button
                type="button"
                class="project-card-toggle"
                class:has-actions={hasHeaderActions}
                aria-expanded={expanded}
                aria-controls={panelId}
                onclick={() => toggleGroup(group.key)}
              >
                <ChevronRight
                  size={18}
                  aria-hidden="true"
                  class={`project-card-chevron mt-0.5 shrink-0 ${expanded ? 'is-rotated' : ''}`}
                />
                <div class="min-w-0 flex-1">
                  <div class="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                    <h2 class="type-title-lg break-words">{group.title}</h2>
                    {#if group.project?.archived}
                      <StatusText tone="neutral" label="Archived" />
                    {/if}
                  </div>
                  <p class="type-body-sm mt-0.5" style="color: var(--color-on-surface-variant)">
                    {group.items.length} {group.items.length === 1 ? 'item' : 'items'}
                    {#if group.project?.neededBy} · Target {formatDay(group.project.neededBy)}{/if}
                  </p>
                  {#if phone.current && groupStatus}
                    <div class="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5">
                      <StatusText tone={groupStatus.tone} label={groupStatus.label} />
                      {#if overdueInGroup.length > 0 && groupStatus.tone !== 'error'}
                        <StatusText tone="error" label={`${overdueInGroup.length} overdue`} />
                      {/if}
                    </div>
                  {/if}
                </div>
                <div class="shrink-0 text-right">
                  <p class="type-title-lg type-num">{formatUSD(groupTotal / 100)}</p>
                  {#if !phone.current && groupStatus}
                    <div class="mt-0.5 flex flex-wrap items-center justify-end gap-x-2.5 gap-y-0.5">
                      <StatusText tone={groupStatus.tone} label={groupStatus.label} />
                      {#if overdueInGroup.length > 0 && groupStatus.tone !== 'error'}
                        <StatusText tone="error" label={`${overdueInGroup.length} overdue`} />
                      {/if}
                    </div>
                  {/if}
                </div>
              </button>

              {#if hasHeaderActions}
                <div class="project-card-actions">
                  {#if admin && pendingInGroup.length > 1}
                    <button
                      type="button"
                      class="btn btn-tonal btn-sm"
                      onclick={() => (review = { batch: { title: group.title, requests: pendingInGroup } })}
                    >
                      <CheckCheck size={15} class="max-[360px]:hidden" />
                      <span>Approve all ({pendingInGroup.length})</span>
                    </button>
                  {/if}
                  {#if !viewer && group.project}
                    <button
                      type="button"
                      class="btn btn-text btn-sm max-md:!px-2"
                      onclick={() => (edit = { initialProjectId: group.project?._id })}
                    >
                      <Plus size={15} />
                      <span>Add item</span>
                    </button>
                    <ActionMenu
                      label={`More actions for ${group.title}`}
                      items={[{ label: 'Edit project', icon: Pencil, onclick: () => projectEdit = group.project }]}
                    />
                  {/if}
                </div>
              {/if}
            </div>

            {#if expanded}
              <div
                id={panelId}
                class="project-card-body"
                in:slide={{ duration: dur.fastSpatial, easing: emphasizedDecel }}
                out:slide={{ duration: dur.fastEffects, easing: emphasizedAccel }}
              >
                <SegmentedList ariaLabel={group.title}>
                  {#each group.items as r (r._id)}
                    {@const pill = requestStatusPill(r)}
                    {@const overdue = open(r) && r.neededBy < todayISO()}
                    {@const canonVendor = canonicalVendorName(r.vendor, data.vendors)}
                    <SegmentedRow
                      class="purchase-item"
                      expandable
                      expanded={focusedRequest === r._id}
                      title={`${r.quantity} × ${r.title}`}
                      subtitle={[
                        canonVendor,
                        overdue || r.neededBy !== group.project?.neededBy
                          ? `Due ${formatDay(r.neededBy)}${overdue ? ' (overdue)' : ''}`
                          : ''
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    >
                      {#snippet trailing()}
                        <div class="text-right">
                          <p class="type-title">{formatUSD((r.quantity * r.unitCents) / 100)}</p>
                          <StatusText tone={pill.tone} label={pill.label} />
                        </div>
                      {/snippet}

                      {#snippet detail()}
                        <div class="space-y-3">
                          <p class="type-title break-words md:hidden">{r.title}</p>
                          <div class="flex flex-wrap items-center gap-1.5">
                            <StatusPill tone={pill.tone} size="sm">{pill.label}</StatusPill>
                            {#if overdue}
                              <StatusPill tone="error" size="sm">Overdue</StatusPill>
                            {/if}
                          </div>
                          <div class="flex flex-wrap items-center gap-x-4 gap-y-1 type-body-sm" style="color: var(--color-on-surface-variant)">
                            {#if r.partNumber}<span>Part # {r.partNumber}</span>{/if}
                            <span>{EXPENSE_CATEGORY_META[r.category].label}</span>
                            {#if r.subsystem}<span>{r.subsystem}</span>{/if}
                            {#if r.requesterName}<span>Requested by {r.requesterName}</span>{/if}
                            {#if r.ordered}
                              <span>{r.received} of {r.ordered} ordered units received</span>
                            {/if}
                          </div>
                          {#if r.purpose}
                            <p class="type-body">{r.purpose}</p>
                          {/if}
                          {#if r.reason}
                            <p class="type-body-sm" style="color: var(--color-on-surface-variant)">Note: {r.reason}</p>
                          {/if}
                          <div class="flex flex-wrap items-center gap-2">
                            {#if admin && r.status === 'pending'}
                              <button type="button" class="btn btn-tonal btn-sm" onclick={() => (review = { request: r })}>
                                Review
                              </button>
                            {:else if admin && toBuy(r)}
                              <button type="button" class="btn btn-text btn-sm" onclick={() => (review = { request: r })}>
                                Cancel remaining
                              </button>
                            {/if}
                            {#if r.mine && r.status === 'pending' && !viewer}
                              <button type="button" class="btn btn-secondary btn-sm" onclick={() => (edit = { request: r })}>
                                Edit item
                              </button>
                              {#if !admin}
                                <button type="button" class="btn btn-text btn-sm" onclick={() => (review = { request: r })}>
                                  Withdraw
                                </button>
                              {/if}
                            {/if}
                            {#if focusedRequest && toBuy(r)}
                              <a class="btn btn-tonal btn-sm" href={'/money?view=purchasing&buy=' + r._id}>To buy</a>
                            {/if}
                            {#each requestOrders.get(r._id) ?? [] as order, i (order._id)}
                              <a class="btn btn-tonal btn-sm" href={'/money?view=purchasing&order=' + order._id}>
                                {order.reference || 'View order' + (i ? ' ' + (i + 1) : '')}
                              </a>
                            {/each}
                            {#if r.itemLink}
                              <a
                                class="btn btn-text btn-sm"
                                href={r.itemLink}
                                target="_blank"
                                rel="noopener noreferrer"
                              >
                                <ExternalLink size={14} />
                                <span>Product</span>
                              </a>
                            {/if}
                          </div>
                        </div>
                      {/snippet}
                    </SegmentedRow>
                  {/each}
                </SegmentedList>
              </div>
            {/if}
          </section>
        {/each}
      </div>
    {:else}
      <EmptyState
        icon={ShoppingCart}
        title={focusedRequest ? 'Request not found' : 'No matching requests'}
        description={focusedRequest
          ? 'This purchase request may have been removed or is no longer available.'
          : 'Submit a single part or batch a whole project together.'}
      />
    {/if}
  {:else if tab === 'buy'}
    {#each groups as group (group[0]._id)}
      {@const first = group[0]}
      {@const gKey = groupKey(group)}
      {@const displayVendor = canonicalVendorName(first.vendor, data.vendors)}
      {@const profile = findVendorProfile(first.vendor, data.vendors)}
      {@const buckets = projectBucketsForGroup(group)}
      {@const selectedItems = checkedItemsInGroup(group, gKey)}
      {@const claimedSelected = selectedItems.filter((r) => r.claimedByMe)}
      {@const unclaimedSelected = selectedItems.filter((r) => !r.claimed)}
      {@const selectedTotal = selectedItems.reduce((n, r) => n + toBuy(r) * r.unitCents, 0)}
      {@const exportMeta = QUICK_ORDER_FORMAT_META[profile?.quickOrderFormat ?? 'generic_csv']}

      <section class="space-y-3">
        <div class="flex flex-wrap items-start justify-between gap-2">
          <div class="min-w-0">
            <h2 class={phone.current ? 'type-title-lg' : 'type-headline'}>{displayVendor}</h2>
            <p class="type-body-sm" style="color: var(--color-on-surface-variant)">
              {[
                ACCOUNT_META[first.account!].label,
                EXPENSE_CATEGORY_META[first.category].label,
                cacao.grants.find((g) => g._id === first.grantId)?.title,
                cacao.seasons.find((s) => s._id === first.seasonId)?.label,
                formatUSD(selectedTotal / 100)
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>
          </div>
          <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
            {#if profile}
              {@const taxMeta = VENDOR_TAX_EXEMPT_META[profile.taxExemptStatus]}
              <StatusText
                tone={taxMeta.tone}
                label={taxMeta.label}
                fallback={profile.accountStatus === 'active'
                  ? `${taxMeta.label} · ${profile.accountEmail || 'Team account'}`
                  : taxMeta.label}
              />
              {#if profile.quickOrderUrl}
                <a
                  class="btn btn-text btn-sm"
                  href={profile.quickOrderUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <ExternalLink size={14} />
                  <span>Quick Order</span>
                </a>
              {/if}
              {#if admin}
                <button
                  type="button"
                  class="btn btn-text btn-sm"
                  onclick={() => (vendorEdit = { vendor: profile })}
                >
                  Vendor info
                </button>
              {/if}
            {:else}
              <StatusText tone="warning" label="Tax setup needed" />
              {#if admin}
                <button
                  type="button"
                  class="btn btn-text btn-sm"
                  onclick={() => (vendorEdit = { initialName: displayVendor })}
                >
                  Set up vendor
                </button>
              {/if}
            {/if}
          </div>
        </div>

        <Card variant="recessed" padding="md" class="space-y-3">
          {#if buckets.length > 1 || buckets[0]?.key !== '__standalone__'}
            <div class="flex flex-wrap items-center gap-x-4 gap-y-2">
              <span class="type-label" style="color: var(--color-on-surface-variant)">
                Projects in this order
              </span>
              {#each buckets as b (b.key)}
                <Checkbox
                  label={`${b.label} (${b.count})`}
                  checked={isProjectChecked(gKey, b.key)}
                  onchange={(checked) => toggleGroupProject(gKey, b.key, checked)}
                />
              {/each}
            </div>
          {/if}

          <div class="flex flex-wrap items-center gap-2">
            <button
              type="button"
              class="btn btn-tonal btn-sm"
              disabled={selectedItems.length === 0}
              onclick={() => runQuickBuyExport(selectedItems, displayVendor, profile)}
            >
              {#if exportMeta.mode === 'paste'}
                <Copy size={15} />
                <span>Copy {exportMeta.shortLabel}</span>
              {:else}
                <Download size={15} />
                <span>Export {exportMeta.shortLabel}</span>
              {/if}
            </button>
            {#if (profile?.quickOrderFormat ?? 'generic_csv') !== 'generic_csv'}
              <button
                type="button"
                class="btn btn-text btn-sm"
                disabled={selectedItems.length === 0}
                onclick={() => runQuickBuyExport(selectedItems, displayVendor, profile, 'generic_csv')}
              >
                Detailed CSV
              </button>
            {/if}
            {#if admin && unclaimedSelected.length > 0}
              <button
                type="button"
                class="btn btn-secondary btn-sm"
                disabled={busy}
                onclick={() => claimMany(unclaimedSelected)}
              >
                Claim checked ({unclaimedSelected.length})
              </button>
            {/if}
          </div>
        </Card>

        {#if selectedItems.length > 0}
          <SegmentedList ariaLabel={displayVendor}>
            {#each selectedItems as r (r._id)}
              {@const projName = r.projectId ? projectsById.get(r.projectId)?.name : undefined}
              <SegmentedRow
                class="purchase-item"
                title={`${toBuy(r)} × ${r.title}`}
                subtitle={[
                  r.partNumber,
                  projName ?? r.subsystem,
                  r.requesterName,
                  `Due ${r.neededBy}`,
                  r.claimed ? `Buyer: ${r.claimedByMe ? 'You' : (r.buyerName ?? 'Assigned')}` : ''
                ]
                  .filter(Boolean)
                  .join(' · ')}
              >
                {#snippet trailing()}
                  <div class="flex flex-wrap items-center justify-end gap-2">
                    <span class="type-title">{formatUSD((toBuy(r) * r.unitCents) / 100)}</span>
                    {#if admin && phone.current}
                      <ActionMenu
                        size="sm"
                        label={`More actions for ${r.title}`}
                        items={[
                          { label: 'Change account', icon: Wallet, onclick: () => (accountEdit = { request: r }) },
                          ...(r.itemLink
                            ? [
                                {
                                  label: 'Product page',
                                  icon: ExternalLink,
                                  href: r.itemLink,
                                  target: '_blank',
                                  rel: 'noopener noreferrer'
                                }
                              ]
                            : [])
                        ]}
                      />
                    {:else if r.itemLink}
                      <a
                        href={r.itemLink}
                        class="icon-btn icon-btn-sm"
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label={`Open product link for ${r.title}`}
                        title="Product page"
                      >
                        <ExternalLink size={15} />
                      </a>
                    {/if}
                    {#if admin}
                      {#if !phone.current}
                        <button
                          type="button"
                          class="btn btn-text btn-sm"
                          onclick={() => (accountEdit = { request: r })}
                        >
                          Change account
                        </button>
                      {/if}
                      <button
                        type="button"
                        class="btn btn-secondary btn-sm"
                        disabled={busy}
                        onclick={() => claim(r)}
                      >
                        {r.claimed ? (r.claimedByMe ? 'Release' : 'Release buyer') : 'Claim'}
                      </button>
                    {/if}
                  </div>
                {/snippet}
              </SegmentedRow>
            {/each}
            {#snippet footerAction()}
              {#if admin && claimedSelected.length}
                <button
                  type="button"
                  class="btn btn-surface w-full"
                  onclick={() => (checkout = { items: claimedSelected })}
                >
                  <ShoppingCart size={16} />
                  <span>Record order for my claims ({claimedSelected.length})</span>
                </button>
              {/if}
            {/snippet}
          </SegmentedList>
        {:else}
          <p class="type-body-sm" style="color: var(--color-on-surface-variant)">
            Check at least one project above to include items in this {displayVendor} order.
          </p>
        {/if}
      </section>
    {:else}
      <EmptyState
        icon={ShoppingCart}
        title={focusedBuy ? 'Nothing left to buy for this request' : 'Nothing to buy'}
        description={focusedBuy
          ? 'This item may already be ordered, cancelled, or awaiting review.'
          : 'Approved requests appear here, grouped by vendor and funding.'}
      />
    {/each}
  {:else if tab === 'orders'}
    {#each orders as o (o._id)}
      <section class="space-y-3">
        <div class="flex flex-wrap items-start justify-between gap-2">
          <div class="min-w-0">
            <h2 class={phone.current ? 'type-title-lg' : 'type-headline'}>
              {[o.vendor, o.reference, formatUSD(o.totalCents / 100)].filter(Boolean).join(' · ')}
            </h2>
            <p class="type-body-sm" style="color: var(--color-on-surface-variant)">
              {[o.buyerName, o.expected && 'Expected ' + o.expected, ACCOUNT_META[o.account].label]
                .filter(Boolean)
                .join(' · ')}
            </p>
          </div>
          <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
            <StatusText
              tone={outstanding(o) ? 'info' : 'success'}
              label={outstanding(o)
                ? `${outstanding(o)} outstanding`
                : o.cancelledCents
                  ? 'Closed with cancellations'
                  : 'Received'}
            />
            <StatusText
              tone={o.payment === 'paid' ? 'success' : o.payment === 'void' ? 'neutral' : 'warning'}
              label={o.payment === 'paid'
                ? 'Paid'
                : o.payment === 'personal'
                  ? 'Owed'
                  : o.payment === 'void'
                    ? 'Voided'
                    : 'Unpaid'}
            />
            {#if o.payerChange}
              <StatusText tone="warning" label="Payer change needs approval" />
            {/if}
            {#if admin && o.documentation === 'missing'}
              <StatusText tone="warning" label="Missing receipt" />
            {:else if admin && o.documentation === 'reconciled'}
              <StatusText tone="success" label="Reconciled" />
            {:else if admin && o.documentation === 'linked'}
              <StatusText tone="info" label="Receipt linked" />
            {/if}
          </div>
        </div>

        <div class="flex flex-wrap items-center gap-2">
          {#if admin && o.payerChange}
            <button type="button" class="btn btn-tonal btn-sm" onclick={() => (payerEdit = o)}>
              {o.payerChange.mine ? 'View payer change' : 'Review payer change'}
            </button>
          {:else if admin && o.payment !== 'void'}
            <button
              type="button"
              class={o.payment === 'paid' ? 'btn btn-secondary btn-sm' : 'btn btn-tonal btn-sm'}
              onclick={() =>
                (checkout = { order: o, items: o.lines.map((l) => requests.get(l.requestId)!) })}
            >
              {o.payment === 'paid'
                ? 'Correct payment'
                : o.payment === 'personal'
                  ? 'Mark paid back'
                  : 'Record payment'}
            </button>
          {/if}
          {#if admin && o.payment === 'personal' && !o.payerChange}
            <button type="button" class="btn btn-text btn-sm" onclick={() => (payerEdit = o)}>
              Change who paid
            </button>
          {/if}
          {#if admin && needsPayment(o)}
            <button type="button" class="btn btn-text btn-sm" onclick={() => (accountEdit = { order: o })}>
              Change account
            </button>
          {/if}
          {#if admin && o.documentation === 'missing'}
            <a class="btn btn-tonal btn-sm" href={'/money/receipts?forOrder=' + o._id}>Add receipt</a>
          {:else if admin && (o.documentation === 'linked' || o.documentation === 'reconciled')}
            <a
              class="btn btn-text btn-sm"
              href={o.payment === 'paid' && o.expenseId
                ? '/money/receipts?expense=' + o.expenseId
                : '/money/receipts?order=' + o._id}
            >
              Receipts
            </a>
          {/if}
          {#if o.expenseId}
            <a class="btn btn-text btn-sm" href={'/money?expense=' + o.expenseId}>Expense</a>
          {/if}
        </div>

        <SegmentedList ariaLabel={'Items from ' + o.vendor}>
          {#each o.lines as l (l._id)}
            {@const r = requests.get(l.requestId)!}
            {@const projName = r.projectId ? projectsById.get(r.projectId)?.name : undefined}
            <SegmentedRow
              class="purchase-item"
              title={[l.quantity && `${l.quantity} × ${r.title}`, !l.quantity && r.title, l.cancelled && `${l.cancelled} cancelled`]
                .filter(Boolean)
                .join(' · ')}
              subtitle={[
                // Partial counts can no longer be entered, but older ones are still true.
                l.received > 0 && l.received < l.quantity && `${l.received} already arrived`,
                r.partNumber, projName ?? r.subsystem, r.requesterName, 'Due ' + r.neededBy]
                .filter(Boolean)
                .join(' · ')}
            >
              {#snippet trailing()}
                {#if l.quantity && l.received === l.quantity}
                  <span class="flex items-center gap-2">
                    <StatusText tone="success" label="Arrived" />
                    {#if admin}
                      <button
                        type="button"
                        class="btn btn-text btn-sm"
                        disabled={busy}
                        aria-label={`Undo arrival of ${r.title}`}
                        onclick={() => confirmArrival(l, false)}>Undo</button
                      >
                    {/if}
                  </span>
                {:else if !viewer && l.quantity}
                  <span class="flex items-center gap-1">
                    <button
                      type="button"
                      class="btn btn-tonal btn-sm"
                      disabled={busy}
                      aria-label={`Got it: ${r.title}`}
                      onclick={() => confirmArrival(l, true)}
                    >
                      <PackageCheck size={15} />
                      <span>Got it</span>
                    </button>
                    {#if admin}
                      <ActionMenu
                        label={`More actions for ${r.title}`}
                        items={[
                          {
                            label: 'Vendor cancelled it',
                            icon: PackageX,
                            onclick: () => (cancelling = { request: r, line: l })
                          }
                        ]}
                      />
                    {/if}
                  </span>
                {/if}
              {/snippet}
            </SegmentedRow>
          {/each}
        </SegmentedList>
      </section>
    {:else}
      <EmptyState
        icon={PackageCheck}
        title={focusedOrder
          ? 'Order not found'
          : admin && missingReceipts
            ? 'No orders missing receipts'
            : 'No matching orders'}
        description={focusedOrder
          ? 'This purchase order may have been removed or is no longer available.'
          : admin && missingReceipts
            ? 'Every matching order in this view has a linked receipt or confirmation.'
            : 'Include closed orders to find completed deliveries.'}
      />
    {/each}
  {:else}
    <Banner tone="info" title="Team accounts & tax exemption">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <p class="type-body-sm">
          Keep vendor tax-exempt status, team login emails, and Quick-Buy formats here so mentors can check out tax-free. Team EIN and tax-exempt certificate facts live in Team Info.
        </p>
        <a class="btn btn-tonal btn-sm shrink-0" href="/team">Team info</a>
      </div>
    </Banner>

    {#if filteredVendors.length > 0}
      <section class="space-y-2.5">
        <SectionHeader
          title="Configured vendors"
          subtitle={`${filteredVendors.length} ${filteredVendors.length === 1 ? 'vendor' : 'vendors'}`}
        />
        <SegmentedList ariaLabel="Configured vendors">
          {#each filteredVendors as v (v._id)}
            {@const taxMeta = VENDOR_TAX_EXEMPT_META[v.taxExemptStatus]}
            {@const acctMeta = VENDOR_ACCOUNT_META[v.accountStatus]}
            <SegmentedRow
              expandable
              title={v.name}
              subtitle={[
                v.aliases.length ? `Aliases: ${v.aliases.join(', ')}` : '',
                QUICK_ORDER_FORMAT_META[v.quickOrderFormat].shortLabel,
                v.taxExemptExpires ? `Renews ${v.taxExemptExpires}` : ''
              ]
                .filter(Boolean)
                .join(' · ')}
            >
              {#snippet trailing()}
                <StatusText
                  tone={taxMeta.tone}
                  label={taxMeta.label}
                  fallback={v.taxExemptExpires ? `Renews ${v.taxExemptExpires}` : `${taxMeta.label} · ${acctMeta.label}`}
                />
              {/snippet}

              {#snippet detail()}
                <div class="space-y-3">
                  <div class="flex flex-wrap items-center gap-1.5">
                    <StatusPill tone={taxMeta.tone} size="sm">{taxMeta.label}</StatusPill>
                    <StatusPill tone={acctMeta.tone} size="sm">{acctMeta.label}</StatusPill>
                  </div>
                  <div class="grid gap-3 sm:grid-cols-2">
                    <div class="space-y-1">
                      <p class="type-label" style="color: var(--color-on-surface-variant)">Account</p>
                      <p class="type-body-sm">
                        {v.accountEmail || (viewer ? 'Sign in to view team account details' : 'No team email recorded')}
                        {#if v.accountNumber} · Account #{v.accountNumber}{/if}
                      </p>
                    </div>
                    <div class="space-y-1">
                      <p class="type-label" style="color: var(--color-on-surface-variant)">Quick-Buy format</p>
                      <p class="type-body-sm">{QUICK_ORDER_FORMAT_META[v.quickOrderFormat].label}</p>
                    </div>
                  </div>
                  {#if v.taxExemptNotes}
                    <div class="space-y-1">
                      <p class="type-label" style="color: var(--color-on-surface-variant)">
                        Tax-exempt instructions
                      </p>
                      <p class="type-body-sm whitespace-pre-wrap">{v.taxExemptNotes}</p>
                    </div>
                  {/if}
                  {#if v.notes}
                    <div class="space-y-1">
                      <p class="type-label" style="color: var(--color-on-surface-variant)">Notes</p>
                      <p class="type-body-sm whitespace-pre-wrap">{v.notes}</p>
                    </div>
                  {/if}
                  <div class="flex flex-wrap items-center gap-2">
                    {#if admin}
                      <button
                        type="button"
                        class="btn btn-tonal btn-sm"
                        onclick={() => (vendorEdit = { vendor: v })}
                      >
                        <Pencil size={14} />
                        <span>Edit vendor</span>
                      </button>
                    {/if}
                    {#if v.quickOrderUrl}
                      <a
                        class="btn btn-text btn-sm"
                        href={v.quickOrderUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        <ExternalLink size={14} />
                        <span>Quick Order</span>
                      </a>
                    {/if}
                    {#if v.website}
                      <a
                        class="btn btn-text btn-sm"
                        href={v.website}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        <ExternalLink size={14} />
                        <span>Website</span>
                      </a>
                    {/if}
                  </div>
                </div>
              {/snippet}
            </SegmentedRow>
          {/each}
        </SegmentedList>
      </section>
    {:else if unconfiguredVendors.length === 0}
      <EmptyState
        icon={Building2}
        title="No vendors set up yet"
        description="Add vendors like West Coast Products, McMaster-Carr, REV, or Zoro to track team accounts, tax exemption, and Quick-Buy CSV exports."
      >
        {#snippet action()}
          {#if admin}
            <button type="button" class="btn btn-filled" onclick={() => (vendorEdit = {})}>
              <Plus size={16} />
              <span>Add vendor</span>
            </button>
          {/if}
        {/snippet}
      </EmptyState>
    {/if}

    {#if unconfiguredVendors.length > 0}
      <section class="space-y-2.5">
        <SectionHeader
          title="Used in requests (not set up yet)"
          subtitle="Set up team accounts and tax exemption before ordering"
        />
        <SegmentedList ariaLabel="Unconfigured vendors">
          {#each unconfiguredVendors as uv (uv.name)}
            <SegmentedRow
              title={uv.name}
              subtitle={`${uv.count} ${uv.count === 1 ? 'request or order' : 'requests & orders'}`}
            >
              {#snippet trailing()}
                <div class="flex items-center gap-2.5">
                  <StatusText tone="warning" label="Not set up" />
                  {#if admin}
                    <button
                      type="button"
                      class="btn btn-tonal btn-sm"
                      onclick={() => (vendorEdit = { initialName: uv.name })}
                    >
                      Set up
                    </button>
                  {/if}
                </div>
              {/snippet}
            </SegmentedRow>
          {/each}
        </SegmentedList>
      </section>
    {/if}
  {/if}
</div>

{#if edit && !viewer}
  <RequestModal
    request={edit.request}
    initialProjectId={edit.initialProjectId}
    onclose={() => (edit = undefined)}
    onsaved={() => {
      const targetKey = edit?.initialProjectId ?? edit?.request?.projectId;
      if (targetKey) {
        expandedGroups = { ...expandedGroups, [targetKey]: true };
      }
      edit = undefined;
      search = '';
      if (!focus) void showTab('requests');
    }}
  />
{/if}
{#if review && !viewer}
  <ReviewModal
    request={review.request}
    batch={review.batch}
    onclose={() => (review = undefined)}
  />
{/if}
{#if checkout && admin}
  <CheckoutModal
    {...checkout}
    onclose={() => (checkout = undefined)}
    onpersonal={(order) => {
      checkout = undefined;
      payerEdit = order;
    }}
    onsaved={(orderId) => {
      checkout = undefined;
      if (focusedOrder) return;
      if (focusedBuy && orderId) {
        void goto('/money?view=purchasing&order=' + orderId, {
          replaceState: true,
          noScroll: true
        });
        return;
      }
      void showTab('orders');
      search = '';
      mine = false;
      missingReceipts = false;
      history = true;
    }}
  />
{/if}
{#if payerEdit && admin}
  <PayerModal order={payerEdit} onclose={() => (payerEdit = undefined)} />
{/if}
{#if accountEdit && admin}
  <AccountModal {...accountEdit} onclose={() => (accountEdit = undefined)} />
{/if}
{#if cancelling && admin}
  <CancelItemModal {...cancelling} onclose={() => (cancelling = undefined)} />
{/if}
{#if vendorEdit && admin}
  <VendorModal
    vendor={vendorEdit.vendor}
    initialName={vendorEdit.initialName}
    onclose={() => (vendorEdit = undefined)}
  />
{/if}
{#if projectEdit && !viewer}
  <ProjectModal
    project={projectEdit === 'new' ? undefined : projectEdit}
    onclose={() => (projectEdit = undefined)}
  />
{/if}

<style>
  .project-card-header {
    border-radius: var(--shape-card);
    background: var(--color-surface-container);
    color: var(--color-on-surface);
    transition:
      background-color var(--dur-fast-effects) var(--ease-fast-effects),
      border-radius var(--dur-fast-spatial) var(--ease-fast-spatial);
  }

  .project-card.is-expanded .project-card-header {
    background: var(--color-surface-container-high);
    border-bottom-left-radius: var(--seg-inner);
    border-bottom-right-radius: var(--seg-inner);
  }

  .project-card-toggle {
    position: relative;
    isolation: isolate;
    overflow: hidden;
    display: flex;
    align-items: flex-start;
    gap: 10px;
    width: 100%;
    padding: 14px 16px;
    border: 0;
    border-radius: var(--shape-card);
    background: transparent;
    color: inherit;
    text-align: left;
    touch-action: manipulation;
    cursor: pointer;
    transition: border-radius var(--dur-fast-spatial) var(--ease-fast-spatial);
  }

  .project-card-toggle.has-actions {
    padding-bottom: 10px;
    border-bottom-left-radius: var(--shape-s);
    border-bottom-right-radius: var(--shape-s);
  }

  .project-card.is-expanded .project-card-toggle:not(.has-actions) {
    border-bottom-left-radius: var(--seg-inner);
    border-bottom-right-radius: var(--seg-inner);
  }

  .project-card-toggle::after {
    content: '';
    position: absolute;
    inset: 0;
    background: currentColor;
    opacity: 0;
    pointer-events: none;
    transition: opacity var(--dur-fast-effects) var(--ease-fast-effects);
  }

  .project-card-toggle:hover::after {
    opacity: 0.06;
  }

  .project-card-toggle:active::after {
    opacity: 0.1;
  }

  .project-card-toggle:focus-visible {
    outline: 2px solid var(--color-primary);
    outline-offset: -2px;
  }

  :global(.project-card-chevron) {
    color: var(--color-on-surface-variant);
    transition: transform var(--dur-fast-spatial) var(--ease-fast-spatial);
  }

  :global(.project-card-chevron.is-rotated) {
    transform: rotate(90deg);
  }

  .project-card-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    padding: 0 16px 12px;
  }

  .project-card-body {
    margin-top: var(--seg-gap);
  }

  .project-card-body :global(.seg-list > .seg-row:first-child:not(.is-expanded):not(:active)),
  .project-card-body :global(.seg-list > :first-child > .seg-row:not(.is-expanded):not(:active)) {
    border-top-left-radius: var(--seg-inner);
    border-top-right-radius: var(--seg-inner);
  }

  @media (width >= 640px) {
    .project-card-toggle {
      gap: 12px;
      padding: 16px 20px;
    }

    .project-card-toggle.has-actions {
      padding-bottom: 12px;
    }

    .project-card-actions {
      padding: 0 20px 14px;
    }
  }

  @media (width < 768px) {
    :global(.purchase-item p.type-title.truncate) {
      display: -webkit-box;
      -webkit-box-orient: vertical;
      -webkit-line-clamp: 2;
      line-clamp: 2;
      white-space: normal;
      overflow-wrap: anywhere;
    }
  }
</style>
