<script lang="ts">
  import SponsorsList from '$lib/components/sponsors/SponsorsList.svelte';
  import ContactsView from '$lib/components/contacts/ContactsView.svelte';
  import { SegmentedToggle } from '@frc2064/ui';
  import { Handshake, Contact } from 'lucide-svelte';
  import { currentTab, openTab } from '$lib/tabs';
  import { cacao } from '$lib/stores/cacaoStore.svelte';

  const view = $derived(currentTab(['sponsors', 'contacts']));

  const viewOptions = [
    { value: 'sponsors', label: 'Sponsors', icon: Handshake },
    { value: 'contacts', label: 'Contacts', icon: Contact }
  ];
</script>

<!-- The server only sends contacts to signed-in members. -->
{#if cacao.isSignedIn}
  <SegmentedToggle
    options={viewOptions}
    value={view}
    onchange={(v) => openTab(v, 'sponsors')}
    responsive
    class="mb-3 md:mb-4"
    ariaLabel="Sponsors view"
  />
{/if}

{#if view === 'sponsors' || !cacao.isSignedIn}
  <SponsorsList />
{:else}
  <ContactsView />
{/if}
