<script lang="ts">
  import { EPOCH_DATE, type AccountBalance } from '$lib/finance/balances';
  import { ACCOUNT_META } from '$lib/finance/categories';
  import { formatDay, localDay, todayISO } from '$lib/finance/dates';
  import { phone } from '@frc2064/ui/viewport';
  import { SegmentedList, SegmentedRow, StatusPill, StatusText, MetricTile, SectionHeader, type MetricStatusTone } from '@frc2064/ui';

  interface Props {
    balances: AccountBalance[];
  }

  let { balances }: Props = $props();

  const money = (n: number) =>
    n.toLocaleString('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2 });

  const signedMoney = (n: number) => `${n < 0 ? '−' : '+'}${money(Math.abs(n))}`;

  // An unreachable account contributes nothing to the total rather than zero:
  // its balance is unknown, and folding an unknown in as 0 would understate
  // what the team has without saying so.
  const onHandTotal = $derived(
    balances.reduce((sum, b) => (b.source === 'unavailable' ? sum : sum + b.balance), 0)
  );
  const totalPendingIn = $derived(
    balances.reduce((sum, b) => (b.source === 'unavailable' ? sum : sum + b.pendingIn), 0)
  );
  const totalPendingOut = $derived(
    balances.reduce((sum, b) => (b.source === 'unavailable' ? sum : sum + b.pendingOut), 0)
  );
  const pendingNet = $derived(totalPendingIn - totalPendingOut);
  const hasPending = $derived(totalPendingIn > 0 || totalPendingOut > 0);
  const availableTotal = $derived(onHandTotal + pendingNet);
  const anyUnavailable = $derived(balances.some((b) => b.source === 'unavailable'));

  function daysUntil(dateStr: string): number {
    return Math.round(
      (localDay(dateStr).getTime() - localDay(todayISO()).getTime()) / 86_400_000
    );
  }

  function statusFor(bal: AccountBalance): { label: string; tone: MetricStatusTone } {
    if (bal.source === 'measured') return { label: 'Live synced', tone: 'success' };
    if (bal.source === 'unavailable') return { label: 'Unavailable', tone: 'warning' };
    if (bal.asOfDate === EPOCH_DATE) return { label: 'Unverified', tone: 'warning' };
    if (bal.expiresOn && bal.balance > 0) {
      const days = daysUntil(bal.expiresOn);
      if (days < 0) return { label: `Expired ${formatDay(bal.expiresOn)}`, tone: 'error' };
      if (days <= 60) return { label: `Expires ${formatDay(bal.expiresOn)}`, tone: 'warning' };
    }
    return { label: `Verified ${formatDay(bal.asOfDate)}`, tone: 'neutral' };
  }

  function noteFor(bal: AccountBalance): string {
    const parts: string[] = [];
    if (bal.source === 'measured') {
      parts.push('Live balance from Hack Club Bank');
    } else if (bal.source === 'unavailable') {
      parts.push('Could not reach Hack Club Bank');
    } else if (bal.asOfDate === EPOCH_DATE) {
      parts.push('No verified balance set');
    } else if (bal.expiresOn && bal.balance > 0) {
      parts.push(`Expires ${formatDay(bal.expiresOn)} — withdraw before deadline`);
    } else {
      parts.push('Includes settled activity since verification');
    }

    if (bal.source !== 'unavailable' && (bal.pendingIn > 0 || bal.pendingOut > 0)) {
      const net = bal.pendingIn - bal.pendingOut;
      parts.push(`Pending ${signedMoney(net)} · Projected ${money(bal.projected)}`);
    }

    return parts.join(' · ');
  }

  const pendingNote = $derived.by(() => {
    const parts: string[] = [];
    if (totalPendingIn > 0) parts.push(`+${money(totalPendingIn)} incoming`);
    if (totalPendingOut > 0) parts.push(`−${money(totalPendingOut)} outgoing`);
    return parts.join(' · ');
  });
</script>

<section class="space-y-3 type-num">
  {#if phone.current}
    <div class="flex flex-wrap items-baseline justify-between gap-x-2">
      <h2 class="type-headline">{hasPending ? 'Projected' : 'On hand'}</h2>
      <span class="type-headline">{money(hasPending ? availableTotal : onHandTotal)}</span>
    </div>
    <p class="type-body-sm" style="color: var(--color-on-surface-variant)">
      All seasons
      {#if anyUnavailable} · Excludes Hack Club Bank{/if}
      {#if hasPending}<br />On hand {money(onHandTotal)} · Pending {signedMoney(pendingNet)}{/if}
    </p>
  {:else}
    <!-- The season dropdown does not apply here, and saying so prevents the
         strip reading as though it were filtered along with the rest. -->
    <SectionHeader
      title="What we have right now"
      subtitle="Current balances across all accounts, not filtered by season"
    />

    <div class={`grid gap-3 ${hasPending ? 'sm:grid-cols-2' : ''}`}>
      <MetricTile
        label={hasPending ? 'Available total' : 'Total across accounts'}
        value={money(hasPending ? availableTotal : onHandTotal)}
        note={hasPending
          ? `On hand ${money(onHandTotal)} · Pending ${signedMoney(pendingNet)}`
          : anyUnavailable
            ? 'Hack Club Bank not included'
            : 'Across all 4 accounts'}
        status={anyUnavailable ? 'Partial total' : hasPending ? 'After pending' : 'All accounts'}
        statusTone={anyUnavailable ? 'warning' : 'primary'}
      />

      {#if hasPending}
        <MetricTile
          label="Still processing"
          value={signedMoney(pendingNet)}
          note={pendingNote}
          status="In transit"
          statusTone="warning"
        />
      {/if}
    </div>
  {/if}

  {#snippet accounts()}
    {#each balances as bal (bal.account)}
      {@const meta = ACCOUNT_META[bal.account]}
      {@const pill = statusFor(bal)}
      {@const value = bal.source === 'unavailable' ? null : money(bal.balance)}
      {#if phone.current}
        <SegmentedRow expandable showChevron>
          <div class="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
            <span class="type-title">{meta.label}</span>
            <span class="type-title">{value ?? '—'}</span>
          </div>
          <StatusText label={pill.label} tone={pill.tone} class="mt-0.5" />
          {#snippet detail()}
            <div class="space-y-1.5">
              <StatusPill tone={pill.tone} size="sm">{pill.label}</StatusPill>
              <p class="type-body-sm" style="color: var(--color-on-surface-variant)">{noteFor(bal)}</p>
            </div>
          {/snippet}
        </SegmentedRow>
      {:else}
        <MetricTile label={meta.label} {value} note={noteFor(bal)} status={pill.label} statusTone={pill.tone} />
      {/if}
    {/each}
  {/snippet}
  {#if phone.current}
    <SegmentedList ariaLabel="Current accounts">{@render accounts()}</SegmentedList>
  {:else}
    <div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">{@render accounts()}</div>
  {/if}
</section>
