<script lang="ts">
  import { phone } from '$lib/components/shared/viewport';
  import { cacao } from '$lib/stores/cacaoStore.svelte';
  import { type Grant } from '$lib/types';
  import { formatUSD } from '$lib/finance/currency';
  import { Avatar, StatusPill } from '@frc2064/ui';
  import { Calendar, FileText, ExternalLink, Check } from 'lucide-svelte';

  interface Props {
    grant: Grant;
    onclick: () => void;
  }

  let { grant, onclick }: Props = $props();

  const isViewer = $derived(cacao.currentUser.role === 'viewer');
  const completedReqs = $derived(grant.requirements.filter((r) => r.done).length);
  const totalReqs = $derived(grant.requirements.length);
  const progressPct = $derived(totalReqs > 0 ? Math.round((completedReqs / totalReqs) * 100) : 100);
  const allDone = $derived(totalReqs > 0 && completedReqs === totalReqs);

  const deadlineInfo = $derived.by(() => {
    if (grant.deadlineType === 'rolling') return { label: 'Rolling', urgent: false };
    if (grant.deadlineType === 'tbd') return { label: 'Date TBD', urgent: false };
    if (!grant.deadline) return { label: 'No deadline', urgent: false };

    const diffDays = Math.ceil((new Date(grant.deadline).getTime() - Date.now()) / 86400000);
    if (diffDays < 0) return { label: `${Math.abs(diffDays)}d overdue`, urgent: true };
    if (diffDays <= 7) return { label: `Due in ${diffDays}d`, urgent: true };
    return { label: grant.deadline, urgent: false };
  });

  function handleDragStart(e: DragEvent) {
    if (isViewer) return;
    if (e.dataTransfer) {
      e.dataTransfer.setData('text/plain', grant._id);
      e.dataTransfer.effectAllowed = 'move';
    }
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
<div
  draggable={!isViewer && !phone.current}
  ondragstart={handleDragStart}
  tabindex={isViewer ? undefined : 0}
  role={isViewer ? undefined : 'button'}
  onclick={() => {
    if (!isViewer) onclick();
  }}
  onkeydown={(e) => {
    if (!isViewer && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      onclick();
    }
  }}
  class={`card p-3 md:p-4 text-left select-none ${isViewer ? '' : 'card-interactive'}`}
>
  <div class="mb-1">
    <span class="type-label-sm block truncate" style="color: var(--color-on-surface-variant)">
      {grant.funder}
    </span>
  </div>

  <h3 class="type-title mb-2 break-words md:line-clamp-2">{grant.title}</h3>

  <p class="type-title-lg type-num mb-3">{formatUSD(grant.amount)}</p>

  {#if totalReqs > 0}
    <div class="mb-3">
      <div class="type-label-sm mb-1.5 flex items-center justify-between">
        <span style="color: var(--color-on-surface-variant)">Requirements</span>
        <span class="type-num" style="color: var(--color-on-surface-variant)">
          {completedReqs}/{totalReqs}
        </span>
      </div>
      <div
        class="progress-track"
        role="progressbar"
        aria-valuenow={progressPct}
        aria-valuemin="0"
        aria-valuemax="100"
        aria-label="Requirements complete"
      >
        <span
          class="progress-bar"
          style={`width: ${progressPct}%; background: ${allDone ? 'var(--color-success)' : 'var(--color-primary)'}`}
        ></span>
      </div>
    </div>
  {/if}

  <div class="flex flex-wrap items-center justify-between gap-2">
    <StatusPill
      tone={deadlineInfo.urgent ? 'error' : allDone ? 'success' : 'neutral'}
      size="sm"
      icon={allDone && !deadlineInfo.urgent ? Check : Calendar}
      class="type-num"
    >
      {deadlineInfo.label}
    </StatusPill>

    <div class="flex shrink-0 items-center gap-0.5">
      {#if grant.docUrl}
        <a
          href={grant.docUrl}
          target="_blank"
          rel="noopener noreferrer"
          onclick={(e) => e.stopPropagation()}
          aria-label={`Open draft doc for ${grant.title}`}
          title="Open draft doc"
          class="icon-btn icon-btn-sm"
        >
          <FileText size={16} />
        </a>
      {/if}

      {#if grant.portalUrl}
        <a
          href={grant.portalUrl}
          target="_blank"
          rel="noopener noreferrer"
          onclick={(e) => e.stopPropagation()}
          aria-label={`Open submission portal for ${grant.title}`}
          title="Open submission portal"
          class="icon-btn icon-btn-sm"
        >
          <ExternalLink size={16} />
        </a>
      {/if}

      {#if grant.assigneeName}
        <Avatar
          name={grant.assigneeName}
          size="sm"
          tone="primary"
          class="ml-1"
        />
      {/if}
    </div>
  </div>
</div>
