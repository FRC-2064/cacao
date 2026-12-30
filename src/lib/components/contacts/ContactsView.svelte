<script lang="ts">
  import ViewHeader from '$lib/components/shared/ViewHeader.svelte';
  import { cacao } from '$lib/stores/cacaoStore.svelte';
  import type { Contact } from '$lib/types';
  import ContactModal from './ContactModal.svelte';
  import { Card, Avatar, EmptyState } from '@frc2064/ui';
  import { Plus, Mail, Phone, Pencil, Contact as ContactIcon } from 'lucide-svelte';
  import Directory from '$lib/components/shared/Directory.svelte';

  let selectedContactForEdit = $state<Contact | null>(null);
  let isAddModalOpen = $state(false);

  const filteredContacts = $derived.by(() => {
    let list = [...cacao.contacts];
    return list.sort((a, b) => a.name.localeCompare(b.name));
  });
  const isViewer = $derived(cacao.currentUser.role === 'viewer');
</script>

<ViewHeader
  title="Contacts"
  stat={`${filteredContacts.length} ${filteredContacts.length === 1 ? 'contact' : 'contacts'} in the directory`}
>
  {#snippet actions()}
    <button
      type="button"
      class="btn btn-filled"
      disabled={isViewer}
      title={isViewer ? 'Viewer mode: editing is disabled' : undefined}
      onclick={() => (isAddModalOpen = true)}
    >
      <Plus size={18} />
      <span>Add contact</span>
    </button>
  {/snippet}
</ViewHeader>

{#if filteredContacts.length === 0}
  <EmptyState
    icon={ContactIcon}
    title="No contacts in the directory"
    description="Add sponsor liaisons, community partners, and grant officers."
  />
{:else}
  <Directory items={filteredContacts} label="Contacts">
    {#snippet summary(contact)}
      <div class="flex items-center gap-3">
        <Avatar name={contact.name} tone="primary" />
        <div class="min-w-0 flex-1">
          <h2 class="type-title md:truncate leading-tight">{contact.name}</h2>
          <p class="type-body-sm md:truncate" style="color: var(--color-on-surface-variant)">
            {contact.title}
          </p>
        </div>
      </div>
    {/snippet}
    {#snippet details(contact)}
      <div class="space-y-0.5">
        <a href={`mailto:${contact.email}`} class="list-row flex min-h-10 items-center gap-2">
          <Mail size={16} class="shrink-0" style="color: var(--color-on-surface-variant)" />
          <span class="min-w-0 break-all">{contact.email}</span>
        </a>

        {#if contact.phone}
          <a href={`tel:${contact.phone}`} class="list-row flex min-h-10 items-center gap-2">
            <Phone size={16} class="shrink-0" style="color: var(--color-on-surface-variant)" />
            <span class="type-num">{contact.phone}</span>
          </a>
        {/if}
      </div>

      {#if contact.notes}
        <Card variant="recessed" padding="sm">
          <p class="type-body-sm" style="color: var(--color-on-surface-variant)">
            {contact.notes}
          </p>
        </Card>
      {/if}

      <div class="mt-auto flex items-center justify-between gap-2 pt-1">
        <span class="type-label-sm" style="color: var(--color-on-surface-variant)">
          Prefers {contact.preferredMethod.replace('_', ' ')}
        </span>

        <button
          type="button"
          class="btn btn-text btn-sm"
          disabled={isViewer}
          title={isViewer ? 'Viewer mode: editing is disabled' : undefined}
          onclick={() => (selectedContactForEdit = contact)}
        >
          <Pencil size={15} />
          <span>Edit</span>
        </button>
      </div>
    {/snippet}
  </Directory>
{/if}

{#if selectedContactForEdit || isAddModalOpen}
  <ContactModal
    contact={selectedContactForEdit}
    open={true}
    onclose={() => {
      selectedContactForEdit = null;
      isAddModalOpen = false;
    }}
  />
{/if}
