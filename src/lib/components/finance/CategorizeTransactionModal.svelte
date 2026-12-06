<script lang="ts">
  import { cacao } from '$lib/stores/cacaoStore.svelte';
  import { M3Modal, Card, SegmentedList, SegmentedRow } from '@frc2064/ui';
  import {
    HCB_INCOME_CATEGORIES,
    HCB_EXPENSE_CATEGORIES,
    INCOME_CATEGORY_META,
    EXPENSE_CATEGORY_META,
    type ExpenseCategory,
    type IncomeCategory
  } from '$lib/finance/categories';
  import type { LedgerEntry } from '$lib/finance/ledger';
  import { Check, Landmark, Wand2 } from 'lucide-svelte';

  /**
   * Files one Hack Club Bank transaction under a category. Bank transactions
   * are not records anyone typed in, so there is no expense or deposit form to
   * edit -- this modal is the only place a human decision about them is made.
   */
  interface Props {
    entry: LedgerEntry | null;
    open: boolean;
    onclose: () => void;
  }

  let { entry, open = $bindable(false), onclose }: Props = $props();

  const direction = $derived(entry?.direction ?? 'out');

  const options = $derived(
    direction === 'in'
      ? HCB_INCOME_CATEGORIES.map((id) => ({ id: id as string, ...INCOME_CATEGORY_META[id] }))
      : HCB_EXPENSE_CATEGORIES.map((id) => ({ id: id as string, ...EXPENSE_CATEGORY_META[id] }))
  );

  /**
   * Whether the team has actually filed this one, as opposed to the memo rules
   * having classified it. Only a filing can be cleared, so the "classify
   * automatically" choice is only offered when there is something to clear.
   */
  const isFiled = $derived(entry ? entry.id in cacao.hcbCategoryOverrides : false);

  let selected = $state<string>('');
  let lastEntryId = $state<string | null>(null);

  $effect(() => {
    if (!entry) {
      lastEntryId = null;
      return;
    }
    if (entry.id !== lastEntryId) {
      lastEntryId = entry.id;
      selected = isFiled ? entry.category : '';
    }
  });

  const amountLabel = $derived(
    entry ? `${direction === 'in' ? '+' : '−'}$${entry.amount.toFixed(2)}` : ''
  );

  function save() {
    if (!entry) return;
    if (selected === '') {
      cacao.clearHcbCategory(entry.id);
    } else {
      cacao.setHcbCategory(entry.id, direction, selected as IncomeCategory | ExpenseCategory);
    }
    onclose();
  }
</script>

{#if entry}
  <M3Modal
    {open}
    maxWidth="sm"
    title="Categorize transaction"
    description="This came off the bank feed and was never logged here, so pick where it belongs."
    {onclose}
  >
    <div class="space-y-4">
      <!-- What is actually being filed. Without the memo and the amount in
           front of you, the category list is a guess. -->
      <Card variant="recessed" padding="sm">
        <p class="type-title truncate">{entry.title}</p>
        <p
          class="type-body-sm mt-1 flex items-center gap-2"
          style="color: var(--color-on-surface-variant)"
        >
          <Landmark size={13} aria-hidden="true" />
          <span class="type-num">{amountLabel}</span>
          <span>·</span>
          <span class="type-num">{entry.date}</span>
        </p>
      </Card>

      <SegmentedList ariaLabel="Transaction category">
        {#each options as opt (opt.id)}
          {@const isSelected = selected === opt.id}
          <SegmentedRow
            interactive
            selected={isSelected}
            class={isSelected ? '' : '!bg-[var(--color-surface)]'}
            onclick={() => (selected = opt.id)}
          >
            {#snippet leading()}
              <span
                class="block h-7 w-2 shrink-0 rounded-full"
                style={`background: ${opt.flow}`}
                aria-hidden="true"
              ></span>
            {/snippet}

            <div class="min-w-0">
              <p class="type-label truncate">{opt.label}</p>
              <p
                class="type-body-sm truncate"
                style={isSelected ? 'color: inherit; opacity: 0.85' : 'color: var(--color-on-surface-variant)'}
              >
                {opt.note}
              </p>
            </div>

            {#snippet trailing()}
              {#if isSelected}
                <Check size={16} aria-hidden="true" />
              {/if}
            {/snippet}
          </SegmentedRow>
        {/each}

        {#if isFiled}
          {@const isAuto = selected === ''}
          <SegmentedRow
            interactive
            selected={isAuto}
            class={isAuto ? '' : '!bg-[var(--color-surface)]'}
            onclick={() => (selected = '')}
          >
            {#snippet leading()}
              <span
                class="block h-7 w-2 shrink-0 rounded-full"
                style="background: var(--color-flow-muted)"
                aria-hidden="true"
              ></span>
            {/snippet}

            <div class="min-w-0">
              <p class="type-label flex items-center gap-1.5">
                <Wand2 size={13} aria-hidden="true" />
                <span>Classify automatically</span>
              </p>
              <p
                class="type-body-sm truncate"
                style={isAuto ? 'color: inherit; opacity: 0.85' : 'color: var(--color-on-surface-variant)'}
              >
                Go back to guessing from the memo
              </p>
            </div>

            {#snippet trailing()}
              {#if isAuto}
                <Check size={16} aria-hidden="true" />
              {/if}
            {/snippet}
          </SegmentedRow>
        {/if}
      </SegmentedList>

      <div class="flex items-center justify-end gap-2 pt-1">
        <button type="button" class="btn btn-text" onclick={onclose}>Cancel</button>
        <button type="button" class="btn btn-filled" disabled={selected === '' && !isFiled} onclick={save}>
          <Check size={15} />
          <span>Save</span>
        </button>
      </div>
    </div>
  </M3Modal>
{/if}
