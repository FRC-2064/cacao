<script lang="ts">
  import type { Contact } from '$lib/types';
  import { cacao } from '$lib/stores/cacaoStore.svelte';
  import { M3Modal, M3Input, M3Select, M3Textarea } from '@frc2064/ui';
  import { Save } from 'lucide-svelte';

  interface Props {
    contact: Contact | null;
    open: boolean;
    onclose: () => void;
    /** The organization a new contact starts linked to. */
    initialSponsorId?: string;
    /** Called with a new contact's id once the server has it. The dialog waits for that. */
    onsaved?: (contactId: string) => void;
  }

  let { contact, open = $bindable(false), onclose, initialSponsorId = '', onsaved }: Props = $props();

  let name = $state('');
  let title = $state('');
  let email = $state('');
  let phone = $state('');
  // The `sponsors` row id. A contact carries `sponsorId`; `sponsorName` was a
  // stored copy of the organisation's name and is gone.
  let sponsorId = $state('');
  let isPrimary = $state(true);
  let preferredMethod = $state<'email' | 'phone' | 'in_person'>('email');
  let notes = $state('');
  let formError = $state('');
  let saving = $state(false);

  $effect(() => {
    if (contact) {
      name = contact.name;
      title = contact.title;
      email = contact.email;
      phone = contact.phone || '';
      sponsorId = contact.sponsorId || '';
      isPrimary = contact.isPrimary;
      preferredMethod = contact.preferredMethod;
      notes = contact.notes || '';
    } else {
      name = '';
      title = '';
      email = '';
      phone = '';
      sponsorId = initialSponsorId;
      isPrimary = true;
      preferredMethod = 'email';
      notes = '';
    }
  });

  const methodOptions = [
    { value: 'email', label: 'Email Communication' },
    { value: 'phone', label: 'Phone Call' },
    { value: 'in_person', label: 'In-Person Visit / Meeting' }
  ];

  async function handleSubmit() {
    if (saving) return;
    if (!name.trim() || !email.trim()) {
      formError = 'Please provide a name and email.';
      return;
    }
    formError = '';

    if (contact) {
      cacao.updateContact({
        ...contact,
        name: name.trim(),
        title: title.trim(),
        email: email.trim(),
        phone: phone.trim() || undefined,
        sponsorId: sponsorId || undefined,
        isPrimary,
        preferredMethod,
        notes: notes.trim() || undefined
      });
    } else {
      const added = cacao.addContact({
        name: name.trim(),
        title: title.trim(),
        email: email.trim(),
        phone: phone.trim() || undefined,
        sponsorId: sponsorId || undefined,
        isPrimary,
        preferredMethod,
        notes: notes.trim() || undefined
      });
      if (onsaved) {
        saving = true;
        const id = await added;
        saving = false;
        if (!id) return;
        onsaved(id);
      }
    }

    onclose();
  }

  function handleDelete() {
    if (!contact) return;
    if (confirm(`Delete contact "${contact.name}"?`)) {
      cacao.deleteContact(contact._id);
      onclose();
    }
  }

  const orgOptions = $derived([
    { value: '', label: 'Independent / no organization' },
    ...cacao.sponsors.map((sp) => ({ value: sp._id, label: sp.name }))
  ]);
</script>

{#if cacao.currentUser.role !== 'viewer'}
<M3Modal
  bind:open
  {onclose}
  title={contact ? contact.name : 'Add contact'}
  description="Sponsor representatives, community liaisons, and grant officers"
  hideDescriptionOnMobile
>
  <form onsubmit={(e) => { e.preventDefault(); handleSubmit(); }} class="space-y-4">
    <div class="grid gap-3 sm:grid-cols-2">
      <M3Input label="Full name" placeholder="e.g. David Miller" bind:value={name} required />
      <M3Input label="Job title" placeholder="e.g. Director of Community Relations" bind:value={title} required />
    </div>

    <div class="grid gap-3 sm:grid-cols-2">
      <M3Input label="Email" type="email" placeholder="david@company.com" bind:value={email} required />
      <M3Input label="Phone" placeholder="(203) 555-0100" bind:value={phone} />
    </div>

    <div class="grid gap-3 sm:grid-cols-2">
      <M3Select label="Linked organization" bind:value={sponsorId} options={orgOptions} />
      <M3Select label="Preferred contact method" bind:value={preferredMethod} options={methodOptions} />
    </div>

    <M3Textarea
      id="contact_notes_text"
      label="Notes & relationship context"
      bind:value={notes}
      rows={3}
      placeholder="Alumni parent, best reached in early fall, prefers weekday calls…"
    />

    {#if formError}
      <p class="field-error" role="alert">{formError}</p>
    {/if}

    <div class="form-actions pt-2">
      {#if contact}
        <button
          type="button"
          onclick={handleDelete}
          class="btn btn-text"
          style="color: var(--color-error)"
        >
          Delete
        </button>
      {:else}
        <span></span>
      {/if}

      <div class="form-actions-end">
        <button type="button" class="btn btn-text form-actions-cancel" onclick={onclose}>Cancel</button>
        <button type="submit" class="btn btn-filled" disabled={saving}>
          <Save size={18} />
          <span>{contact ? 'Save changes' : saving ? 'Adding…' : 'Add contact'}</span>
        </button>
      </div>
    </div>
  </form>
</M3Modal>
{/if}
