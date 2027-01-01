<script lang="ts">
  import type { Sponsor, SponsorTier, SponsorCategory, SponsorStatus } from '$lib/types';
  import { cacao } from '$lib/stores/cacaoStore.svelte';
  import { M3Modal, M3Input, M3Select, M3Textarea, Card } from '@frc2064/ui';
  import { roundCents } from '$lib/finance/currency';
  import { Plus, Save } from 'lucide-svelte';
  import ContactModal from '$lib/components/contacts/ContactModal.svelte';

  interface Props {
    sponsor: Sponsor | null;
    open: boolean;
    onclose: () => void;
  }

  let { sponsor, open = $bindable(false), onclose }: Props = $props();

  let name = $derived(sponsor?.name ?? '');
  let category = $derived<SponsorCategory>(sponsor?.category ?? 'corporate');
  let tier = $derived<SponsorTier>(sponsor?.tier ?? 'bronze');
  let status = $derived<SponsorStatus>(sponsor?.status ?? 'lead');
  let totalDonated = $derived<number>(sponsor?.totalDonated ?? 0);
  let currentYearPledge = $derived<number>(sponsor ? sponsor.currentYearPledge || 0 : 500);
  let website = $derived(sponsor?.website ?? '');
  let logoUrl = $derived(sponsor?.logoUrl ?? '');
  let address = $derived(sponsor?.address ?? '');
  let notes = $derived(sponsor?.notes ?? '');
  /**
   * The `contacts` row id of this sponsor's point of contact.
   *
   * The two free-text boxes that used to be here wrote `primaryContactName`
   * and `primaryContactEmail` onto the sponsor -- a public row -- while the
   * same adult's details already lived in the gated `contacts` table. Both
   * columns are gone; a sponsor points at a contact instead, and the details
   * are read from `api.contacts.list` by whoever is allowed to see them.
   */
  let primaryContactId = $derived(sponsor?.primaryContactId ?? '');
  let addingContact = $state(false);
  let followUpAssigneeId = $derived(sponsor?.followUpAssigneeId ?? '');
  let nextFollowUpDate = $derived(sponsor?.nextFollowUpDate ?? '');
  let formError = $derived.by(() => {
    void sponsor;
    return '';
  });

  const categoryOptions = [
    { value: 'corporate', label: 'Corporate Sponsor' },
    { value: 'local_business', label: 'Local Business Partner' },
    { value: 'foundation', label: 'Charitable Foundation' },
    { value: 'community_partner', label: 'Community Organization' },
    { value: 'in_kind_supplier', label: 'In-Kind Supplier / Services' }
  ];

  const tierOptions = [
    { value: 'platinum', label: 'Platinum Tier ($5,000+)' },
    { value: 'gold', label: 'Gold Tier ($2,500)' },
    { value: 'silver', label: 'Silver Tier ($1,000)' },
    { value: 'bronze', label: 'Bronze Tier ($500)' },
    { value: 'panther_partner', label: 'Panther Partner ($250)' },
    { value: 'in_kind', label: 'In-Kind Partner' },
    { value: 'none', label: 'Prospective / Unranked' }
  ];

  const contactOptions = $derived([
    { value: '', label: 'No primary contact' },
    ...cacao.contacts.map((c) => ({
      value: c._id,
      label: c.title ? `${c.name} — ${c.title}` : c.name
    }))
  ]);

  const editorUsers = $derived(
    cacao.users
      .filter((u) => u.role === 'student' || u.role === 'admin')
      .sort((a, b) => a.displayName.localeCompare(b.displayName))
  );

  const followUpAssigneeOptions = $derived([
    { value: '', label: 'Unassigned' },
    ...editorUsers.map((u) => ({
      value: u._id,
      label: u.displayName
    }))
  ]);

  function isValidCalendarDay(value: string): boolean {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const date = new Date(`${value}T00:00:00.000Z`);
    return Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === value;
  }

  const statusOptions = [
    { value: 'lead', label: 'Lead / Prospect' },
    { value: 'contacted', label: 'Initial Outreach Sent' },
    { value: 'in_discussion', label: 'Meeting / In Discussion' },
    { value: 'packet_sent', label: 'Sponsorship Packet Delivered' },
    { value: 'pledged', label: 'Pledged / Committed' },
    { value: 'paid_active', label: 'Paid & Active' },
    { value: 'declined', label: 'Declined for this cycle' },
    { value: 'stale_renewal_due', label: 'Stale / annual renewal due' }
  ];

  function handleSubmit() {
    if (!name.trim()) {
      formError = 'An organization name is required.';
      return;
    }

    const trimmedFollowUpDate = nextFollowUpDate.trim();
    if (trimmedFollowUpDate && !isValidCalendarDay(trimmedFollowUpDate)) {
      formError = 'Enter a valid follow-up date (YYYY-MM-DD).';
      return;
    }

    if (
      followUpAssigneeId &&
      cacao.users.length > 0 &&
      !editorUsers.some((u) => u._id === followUpAssigneeId)
    ) {
      formError = 'Follow-up owner must be an approved editor or unassigned.';
      return;
    }

    formError = '';

    if (sponsor) {
      cacao.updateSponsor({
        ...sponsor,
        name: name.trim(),
        category,
        tier,
        status,
        totalDonated: roundCents(Number(totalDonated) || 0),
        currentYearPledge: roundCents(Number(currentYearPledge) || 0),
        nextFollowUpDate: trimmedFollowUpDate || undefined,
        website: website.trim() || undefined,
        logoUrl: logoUrl.trim() || undefined,
        address: address.trim() || undefined,
        notes: notes.trim() || undefined,
        primaryContactId: primaryContactId || undefined,
        followUpAssigneeId: followUpAssigneeId || undefined
      });
    } else {
      cacao.addSponsor({
        name: name.trim(),
        category,
        tier,
        status,
        totalDonated: roundCents(Number(totalDonated) || 0),
        currentYearPledge: roundCents(Number(currentYearPledge) || 0),
        nextFollowUpDate: trimmedFollowUpDate || undefined,
        website: website.trim() || undefined,
        logoUrl: logoUrl.trim() || undefined,
        address: address.trim() || undefined,
        notes: notes.trim() || undefined,
        primaryContactId: primaryContactId || undefined,
        followUpAssigneeId: followUpAssigneeId || undefined,
        // Outreach lives in its own table and is written through
        // `sponsors.logOutreach`, never through `sponsors.create`. Seeding a
        // record here only ever produced a phantom row in the optimistic copy
        // that vanished on the next snapshot, and it asserted a touchpoint
        // that had not happened. "Log touchpoint" records a real one.
        annualHistory: []
      });
    }

    onclose();
  }

  function handleDelete() {
    if (!sponsor) return;
    if (confirm(`Are you sure you want to delete "${sponsor.name}"?`)) {
      cacao.deleteSponsor(sponsor._id);
      onclose();
    }
  }
</script>

{#if cacao.currentUser.role !== 'viewer'}
<M3Modal
  bind:open
  {onclose}
  title={sponsor ? sponsor.name : 'Add sponsor'}
  description="Partnership tier, outreach status, and contact liaison"
  hideDescriptionOnMobile
>
  <form onsubmit={(e) => { e.preventDefault(); handleSubmit(); }} class="space-y-4">
    <M3Input
      label="Organization name"
      placeholder="e.g. BAE Systems or Local Hardware Store"
      bind:value={name}
      required
    />

    <div class="grid gap-3 sm:grid-cols-2">
      <M3Select label="Category" bind:value={category} options={categoryOptions} />
      <M3Select label="Sponsorship tier" bind:value={tier} options={tierOptions} />
    </div>

    <div class="grid gap-3 sm:grid-cols-2">
      <M3Select label="Outreach status" bind:value={status} options={statusOptions} />
      <M3Input
        label="Pledge this season ($)"
        type="number"
        min="0"
        step="0.01"
        inputClass="type-num"
        bind:value={currentYearPledge}
      />
    </div>

    <Card variant="recessed" padding="md" class="space-y-2">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <span class="type-label" style="color: var(--color-on-surface-variant)">
          Primary contact
        </span>
        <button type="button" class="btn btn-text btn-sm" onclick={() => (addingContact = true)}>
          <Plus size={15} />
          <span>New contact</span>
        </button>
      </div>
      <M3Select
        label="Point of contact"
        bind:value={primaryContactId}
        options={contactOptions}
      />
    </Card>

    <Card variant="recessed" padding="md" class="space-y-3">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <span class="type-label" style="color: var(--color-on-surface-variant)">
          Follow-up ownership
        </span>
        {#if followUpAssigneeId || nextFollowUpDate}
          <div class="flex flex-wrap items-center gap-1">
            {#if nextFollowUpDate}
              <button
                type="button"
                class="btn btn-text btn-sm"
                onclick={() => (nextFollowUpDate = '')}
              >
                Clear date
              </button>
            {/if}
            {#if followUpAssigneeId && nextFollowUpDate}
              <button
                type="button"
                class="btn btn-text btn-sm"
                onclick={() => {
                  followUpAssigneeId = '';
                  nextFollowUpDate = '';
                }}
              >
                Clear follow-up
              </button>
            {:else if followUpAssigneeId}
              <button
                type="button"
                class="btn btn-text btn-sm"
                onclick={() => (followUpAssigneeId = '')}
              >
                Unassign
              </button>
            {/if}
          </div>
        {/if}
      </div>

      <div class="grid gap-3 sm:grid-cols-2">
        <M3Select
          label="Follow-up owner"
          bind:value={followUpAssigneeId}
          options={followUpAssigneeOptions}
        />
        <M3Input
          label="Next follow-up date"
          type="date"
          inputClass="type-num"
          bind:value={nextFollowUpDate}
        />
      </div>

      <p class="type-body-sm" style="color: var(--color-on-surface-variant)">
        Assign an approved editor and date to schedule follow-up tasks. Leave blank to clear.
      </p>
    </Card>

    <!-- Media & Links -->
    <div class="grid gap-3 sm:grid-cols-2">
      <M3Input
        label="Website"
        type="url"
        placeholder="https://…"
        bind:value={website}
      />
      <M3Input
        label="Logo path"
        placeholder="/SponsorLogos/Boeing.png"
        bind:value={logoUrl}
      />
    </div>

    <M3Textarea
      id="sponsor_notes_text"
      label="Notes & outreach strategy"
      bind:value={notes}
      rows={3}
      placeholder="Past sponsorship details, employee connections, preferred meeting times…"
    />

    {#if formError}
      <p class="field-error" role="alert">{formError}</p>
    {/if}

    <div class="form-actions pt-2">
      {#if sponsor}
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
        <button type="submit" class="btn btn-filled">
          <Save size={18} />
          <span>{sponsor ? 'Save changes' : 'Add sponsor'}</span>
        </button>
      </div>
    </div>
  </form>
</M3Modal>
{#if open && addingContact}
  <ContactModal
    contact={null}
    open={true}
    initialSponsorId={sponsor?._id}
    onclose={() => (addingContact = false)}
    onsaved={(id) => (primaryContactId = id)}
  />
{/if}
{/if}
