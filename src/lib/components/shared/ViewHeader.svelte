<script lang="ts">
  import type { Snippet } from 'svelte';
  import { PageHeader } from '@frc2064/ui';
  import { phone } from './viewport';

  let { title, stat, description, actions }: {
    title: string;
    stat?: string;
    description?: string;
    actions?: Snippet;
  } = $props();
</script>

{#if phone.current}
  <div class="mb-3">
    <div class="flex flex-wrap items-center justify-between gap-1">
      <h1 class="type-headline">{title}</h1>
      {#if actions}
        <div class="flex min-w-0 flex-wrap items-center gap-1">{@render actions()}</div>
      {/if}
    </div>
    {#if stat}
      <p class="type-body-sm type-num" style="color: var(--color-on-surface-variant)">{stat}</p>
    {/if}
  </div>
{:else}
  <PageHeader {title} {stat} {description} {actions} />
{/if}
