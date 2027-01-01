<script lang="ts">
  import SponsorsList from '$lib/components/sponsors/SponsorsList.svelte';
  import DonorsList from '$lib/components/donors/DonorsList.svelte';
  import ContactsView from '$lib/components/contacts/ContactsView.svelte';
  import { SegmentedToggle } from '@frc2064/ui';
  import { Handshake, HeartHandshake, Contact } from 'lucide-svelte';
  import { currentTab, openTab } from '$lib/tabs';
  import { cacao } from '$lib/stores/cacaoStore.svelte';

  // The server only sends contacts to signed-in members.
  const viewOptions = $derived([
    { value: 'sponsors', label: 'Sponsors', icon: Handshake },
    { value: 'donors', label: 'Donors', icon: HeartHandshake },
    ...(cacao.isSignedIn ? [{ value: 'contacts', label: 'Contacts', icon: Contact }] : [])
  ]);
  const view = $derived(currentTab(viewOptions.map((o) => o.value)));
</script>

<SegmentedToggle
  options={viewOptions}
  value={view}
  onchange={(v) => openTab(v, 'sponsors')}
  responsive
  class="mb-3 md:mb-4"
  ariaLabel="Sponsors view"
/>

{#if view === 'donors'}
  <DonorsList />
{:else if view === 'contacts'}
  <ContactsView />
{:else}
  <SponsorsList />
{/if}
