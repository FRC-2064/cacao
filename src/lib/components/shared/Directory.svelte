<script lang="ts" generics="T extends { _id: string }">
  import { Card, SegmentedList, SegmentedRow } from '@frc2064/ui';
  import { listItem } from '@frc2064/ui/motion';
  import { fly, scale } from 'svelte/transition';
  import { flip } from 'svelte/animate';
  import type { Snippet } from 'svelte';
  import { phone } from './viewport';

  let { items, label, summary, details }: {
    items: T[];
    label: string;
    summary: Snippet<[T]>;
    details: Snippet<[T]>;
  } = $props();
</script>

{#snippet records()}
  {#each items as item (item._id)}
    <div animate:flip={listItem.flip} in:fly={listItem.in} out:scale={listItem.out} role="listitem" class="min-w-0 [overflow-wrap:anywhere]">
      {#if phone.current}
        <SegmentedRow expandable showChevron>
          {@render summary(item)}
          {#snippet detail()}
            <div class="space-y-3">{@render details(item)}</div>
          {/snippet}
        </SegmentedRow>
      {:else}
        <Card tag="article" padding="md" class="flex h-full flex-col gap-3">
          {@render summary(item)}
          {@render details(item)}
        </Card>
      {/if}
    </div>
  {/each}
{/snippet}

{#if phone.current}
  <SegmentedList ariaLabel={label}>{@render records()}</SegmentedList>
{:else}
  <div role="list" aria-label={label} class="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
    {@render records()}
  </div>
{/if}
