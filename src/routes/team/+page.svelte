<script lang="ts">
  import TeamInfoView from '$lib/components/team/TeamInfoView.svelte';
  import WishlistView from '$lib/components/team/WishlistView.svelte';
  import { SegmentedToggle } from '@frc2064/ui';
  import { currentTab, openTab } from '$lib/tabs';
  import { Info, Sparkles } from 'lucide-svelte';

  const view = $derived(currentTab(['info', 'wishlist']));

  const viewOptions = [
    { value: 'info', label: 'Info', icon: Info },
    { value: 'wishlist', label: 'Wishlist', icon: Sparkles }
  ];
</script>

<SegmentedToggle
  options={viewOptions}
  value={view}
  onchange={(v) => openTab(v, 'info')}
  responsive
  class="mb-3 md:mb-4"
  ariaLabel="Team view"
/>

{#if view === 'info'}
  <TeamInfoView />
{:else}
  <WishlistView />
{/if}
