<script lang="ts">
  import { SegmentedRow, StatusPill } from '@frc2064/ui';
  import {
    AlertCircle,
    Award,
    Calendar,
    ChevronRight,
    Handshake,
    PackageCheck,
    Receipt,
    ShoppingCart
  } from 'lucide-svelte';
  import type { PersonalTask } from '$lib/dashboard/tasks';

  interface Props {
    task: PersonalTask;
    onopen?: (task: PersonalTask) => void;
  }

  let { task, onopen }: Props = $props();

  const href = $derived(task.target.type === 'link' ? task.target.href : undefined);

  const iconWellStyle = $derived.by(() => {
    if (task.bucket === 'waiting') {
      return 'background: var(--color-surface); color: var(--color-on-surface-variant);';
    }
    if (task.domain === 'grant') {
      return 'background: var(--color-violet-well); color: var(--color-violet);';
    }
    if (task.domain === 'sponsor') {
      return 'background: var(--color-teal-well); color: var(--color-teal);';
    }
    return 'background: var(--color-primary-container); color: var(--color-on-primary-container);';
  });

  const Icon = $derived.by(() => {
    if (task.domain === 'grant') return Award;
    if (task.domain === 'sponsor') return Handshake;
    if (task.kind === 'purchase_order_buyer') return Receipt;
    if (task.kind === 'purchase_order_delivery') return PackageCheck;
    return ShoppingCart;
  });

  const DueIcon = $derived(task.dueUrgency === 'overdue' ? AlertCircle : Calendar);
</script>

<SegmentedRow
  {href}
  interactive={!href}
  onclick={href ? undefined : () => onopen?.(task)}
>
  {#snippet leading()}
    <div
      class="grid h-8 w-8 md:h-10 md:w-10 place-items-center rounded-full"
      style={iconWellStyle}
      aria-hidden="true"
    >
      <Icon size={18} />
    </div>
  {/snippet}

  <div class="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
    <div class="min-w-0 flex-1 [overflow-wrap:anywhere]">
      <p class="type-body-sm type-num break-words md:truncate" style="color: var(--color-on-surface-variant)">
        {task.meta}
      </p>
      <p class="type-title text-pretty" style="color: var(--color-on-surface)">
        {task.title}
      </p>
      <p class="type-body-sm type-num mt-0.5 text-pretty" style="color: var(--color-on-surface-variant)">
        {task.subtitle}
      </p>
    </div>

    <div class="flex flex-wrap items-center gap-1.5 sm:shrink-0 sm:justify-end">
      <StatusPill tone={task.statusTone} size="sm">
        {task.statusLabel}
      </StatusPill>
      {#if task.secondaryBadge}
        <StatusPill tone={task.secondaryBadge.tone} size="sm">
          {task.secondaryBadge.label}
        </StatusPill>
      {/if}
      {#if task.dueLabel}
        <StatusPill tone={task.dueTone} size="sm" icon={DueIcon} class="type-num">
          {task.dueLabel}
        </StatusPill>
      {/if}
    </div>
  </div>

  {#snippet trailing()}
    <ChevronRight
      size={18}
      aria-hidden="true"
      class="hidden shrink-0 md:block"
      style="color: var(--color-on-surface-subtle)"
    />
  {/snippet}
</SegmentedRow>
