<script lang="ts">
  import { EPOCH_DATE, type AccountBalance } from '$lib/finance/balances';
  import { ACCOUNT_META } from '$lib/finance/categories';
  import { MetricTile, SectionHeader } from '@frc2064/ui';

  interface Props {
    balances: AccountBalance[];
  }

  let { balances }: Props = $props();

  const money = (n: number) =>
    n.toLocaleString('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2 });

  // An unreachable account contributes nothing to the total rather than zero:
  // its balance is unknown, and folding an unknown in as 0 would understate
  // what the team has without saying so.
  const total = $derived(
    balances.reduce((sum, b) => (b.source === 'unavailable' ? sum : sum + b.balance), 0)
  );
  const anyUnavailable = $derived(balances.some((b) => b.source === 'unavailable'));

  function statusFor(bal: AccountBalance): { label: string; tone: 'success' | 'warning' | 'neutral' } {
    if (bal.source === 'measured') return { label: 'Live synced', tone: 'success' };
    if (bal.source === 'unavailable') return { label: 'Unavailable', tone: 'warning' };
    if (bal.asOfDate === EPOCH_DATE) return { label: 'Unverified', tone: 'warning' };
    return { label: `Verified ${bal.asOfDate}`, tone: 'neutral' };
  }

  function noteFor(bal: AccountBalance): string {
    if (bal.source === 'measured') return 'Live balance from Hack Club Bank';
    if (bal.source === 'unavailable') return 'Could not reach Hack Club Bank';
    if (bal.asOfDate === EPOCH_DATE) return 'No verified balance set';
    return 'Includes activity since verification';
  }
</script>

<section class="space-y-3">
  <!-- The season dropdown does not apply here, and saying so prevents the
       strip reading as though it were filtered along with the rest. -->
  <SectionHeader
    title="What we have right now"
    subtitle="Current balances across all accounts, not filtered by season"
  />

  <div class="grid gap-3 sm:grid-cols-3">
    {#each balances as bal (bal.account)}
      {@const meta = ACCOUNT_META[bal.account]}
      {@const pill = statusFor(bal)}
      <MetricTile
        label={meta.label}
        value={bal.source === 'unavailable' ? null : money(bal.balance)}
        note={noteFor(bal)}
        status={pill.label}
        statusTone={pill.tone}
      />
    {/each}

    <!-- The total rides in the grid rather than the header: with the cash box
         retired there are two accounts in a three-column strip, and a hole
         where the third used to be looked like something had failed to load.
         It also sits beside the figures it sums. -->
    <MetricTile
      label="Total"
      value={money(total)}
      note={anyUnavailable ? 'Hack Club Bank not included' : 'Across both accounts'}
      status={anyUnavailable ? 'Partial total' : 'All accounts'}
      statusTone={anyUnavailable ? 'warning' : 'primary'}
    />
  </div>
</section>
