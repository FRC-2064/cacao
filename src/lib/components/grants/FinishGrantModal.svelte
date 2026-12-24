<script lang="ts">
  import { cacao } from '$lib/stores/cacaoStore.svelte';
  import {
    GRANT_OUTCOMES,
    GRANT_OUTCOME_META,
    toneToStatusTone,
    type Grant,
    type GrantOutcome
  } from '$lib/types';
  import {
    M3Modal,
    M3Input,
    M3Select,
    Card,
    SegmentedList,
    SegmentedRow,
    StatusPill
  } from '@frc2064/ui';
  import { ACCOUNT_META } from '$lib/finance/categories';
  import { formatUSD, roundCents } from '$lib/finance/currency';
  import { todayISO } from '$lib/finance/dates';
  import { Check } from 'lucide-svelte';

  interface Props {
    grant: Grant | null;
    open: boolean;
    onclose: () => void;
  }

  let { grant, open, onclose }: Props = $props();

  let outcome = $state<GrantOutcome | null>(null);
  let amount = $state<string | number>('');
  let date = $state('');
  let depositAccount = $state<'school_account' | 'first_dashboard'>('school_account');
  let saving = $state(false);

  const awardAccountOptions = [
    { value: 'school_account', label: ACCOUNT_META.school_account.label },
    { value: 'first_dashboard', label: ACCOUNT_META.first_dashboard.label }
  ];

  // Reset whenever a different grant is opened, so last time's answer can
  // never be submitted against this one.
  $effect(() => {
    if (open && grant) {
      outcome = null;
      amount = grant.amount ? grant.amount.toFixed(2) : '';
      date = todayISO();
      depositAccount = 'school_account';
    }
  });

  const parsedAmount = $derived(Number(amount));
  const awardIsValid = $derived(Number.isFinite(parsedAmount) && parsedAmount > 0 && date !== '');
  const canSubmit = $derived(
    outcome !== null && (outcome !== 'awarded' || awardIsValid) && !saving
  );

  async function submit() {
    if (!grant || !outcome || !canSubmit) return;
    saving = true;
    try {
      await cacao.finishGrant(
        grant._id,
        outcome,
        outcome === 'awarded' ? { amount: roundCents(parsedAmount), date, depositAccount } : undefined
      );
      onclose();
    } finally {
      saving = false;
    }
  }
</script>

<M3Modal
  {open}
  title={grant ? `Finish “${grant.title}”` : 'Finish grant'}
  description="Records the outcome and takes it off the board. You can still find it in the archive."
  maxWidth="md"
  {onclose}
>
  <form
    class="space-y-5"
    onsubmit={(e) => {
      e.preventDefault();
      submit();
    }}
  >
    <SegmentedList ariaLabel="Grant outcome">
      {#each GRANT_OUTCOMES as id (id)}
        {@const meta = GRANT_OUTCOME_META[id]}
        {@const selected = outcome === id}
        <SegmentedRow
          interactive
          {selected}
          class={selected ? '' : '!bg-[var(--color-surface)]'}
          onclick={() => (outcome = id)}
        >
          <div class="flex items-start gap-3">
            <div class="min-w-0 flex-1">
              <StatusPill tone={toneToStatusTone(meta.tone)} size="sm">
                {meta.label}
              </StatusPill>
              <p
                class="type-body-sm mt-1.5"
                style={selected ? 'color: inherit; opacity: 0.85' : 'color: var(--color-on-surface-variant)'}
              >
                {meta.note}
              </p>
            </div>
            {#if selected}
              <Check size={18} class="mt-0.5 shrink-0" aria-hidden="true" />
            {/if}
          </div>
        </SegmentedRow>
      {/each}
    </SegmentedList>

    {#if outcome === 'awarded'}
      <!-- Awards rarely match the ask, and a cheque logged weeks late belongs
           in the month it arrived -- both drive the deposit this creates. -->
      <Card variant="recessed" padding="md" class="space-y-4">
        <p class="type-body-sm" style="color: var(--color-on-surface-variant)">
          This records a deposit into {ACCOUNT_META[depositAccount].label}.
        </p>
        <div class="grid gap-4 sm:grid-cols-2">
          <M3Input
            label="Amount awarded"
            type="number"
            min="0.01"
            step="0.01"
            inputClass="type-num"
            bind:value={amount}
            required
            helper={grant && grant.amount ? `Asked for ${formatUSD(grant.amount)}` : undefined}
          />
          <M3Input label="Date received" type="date" bind:value={date} required />
        </div>
        <M3Select
          label="Deposit into"
          bind:value={depositAccount as any}
          options={awardAccountOptions}
        />
      </Card>
    {/if}

    <div class="flex justify-end gap-2">
      <button type="button" class="btn btn-text" onclick={onclose}>Cancel</button>
      <button type="submit" class="btn btn-filled" disabled={!canSubmit}>
        {saving ? 'Saving…' : 'Finish grant'}
      </button>
    </div>
  </form>
</M3Modal>
