<script lang="ts">
  import type { Grant, RequirementItem } from '$lib/types';
  import { cacao, type GrantEdit } from '$lib/stores/cacaoStore.svelte';
  import { M3Drawer, M3Input, M3Select, M3Textarea, Card, Checkbox } from '@frc2064/ui';
  import { seasonIdOptions } from '$lib/components/finance/seasons';
  import { roundCents } from '$lib/finance/currency';
  import { Plus, Trash2, Save, Flag } from 'lucide-svelte';

  interface Props {
    grant: Grant | null;
    open: boolean;
    onclose: () => void;
    /** Raised so the layout can open the finish dialog over the drawer. */
    onfinish?: (grant: Grant) => void;
  }

  let { grant, open = $bindable(false), onclose, onfinish }: Props = $props();

  const emptyGrant: GrantEdit = {
    _id: '',
    title: '',
    funder: '',
    amount: 0,
    currency: 'USD',
    status: 'drafting',
    deadlineType: 'fixed',
    priority: 'medium',
    seasonId: '',
    season: '',
    deadline: '',
    deadlineNote: '',
    assigneeId: '',
    docUrl: '',
    portalUrl: '',
    notes: '',
    requirements: [],
    order: 0,
    updatedAt: 0
  };

  let draft = $state<GrantEdit>({ ...emptyGrant });
  let newRequirementInput = $state('');

  $effect(() => {
    if (!grant) return;
    const copy: Grant = JSON.parse(JSON.stringify(grant));
    draft = {
      ...copy,
      deadline: copy.deadline ?? '',
      deadlineNote: copy.deadlineNote ?? '',
      assigneeId: copy.assigneeId ?? '',
      docUrl: copy.docUrl ?? '',
      portalUrl: copy.portalUrl ?? '',
      notes: copy.notes ?? ''
    };
  });

  function blankToUndefined(value?: string) {
    const trimmed = value?.trim();
    return trimmed ? trimmed : undefined;
  }

  const statusOptions = [
    { value: 'backlog', label: 'Backlog' },
    { value: 'drafting', label: 'Drafting' },
    { value: 'awaiting_approval', label: 'Awaiting mentor review' },
    { value: 'submitted', label: 'Submitted' }
  ];

  const deadlineTypeOptions = [
    { value: 'fixed', label: 'Specific target date' },
    { value: 'rolling', label: 'Rolling (all year long)' },
    { value: 'tbd', label: 'TBD after season ends' }
  ];

  const assigneeOptions = $derived([
    { value: '', label: 'Unassigned' },
    ...cacao.users.map((u) => ({ value: u._id, label: u.displayName }))
  ]);

  const seasonOptions = $derived(seasonIdOptions(cacao.seasons));

  const doneCount = $derived(draft.requirements.filter((r) => r.done).length);

  function handleSave() {
    if (!draft._id) return;
    cacao.updateGrant({
      ...draft,
      amount: roundCents(Number(draft.amount) || 0),
      deadline: draft.deadlineType === 'fixed' ? blankToUndefined(draft.deadline) : undefined,
      deadlineNote: draft.deadlineType === 'fixed' ? undefined : blankToUndefined(draft.deadlineNote),
      assigneeId: blankToUndefined(draft.assigneeId),
      assigneeName: cacao.users.find((u) => u._id === draft.assigneeId)?.displayName,
      season: cacao.seasons.find((s) => s._id === draft.seasonId)?.label ?? draft.season,
      docUrl: blankToUndefined(draft.docUrl),
      portalUrl: blankToUndefined(draft.portalUrl),
      notes: blankToUndefined(draft.notes)
    });
    onclose();
  }

  function handleDelete() {
    if (!draft._id) return;
    if (confirm(`Delete "${draft.title}"? This cannot be undone.`)) {
      cacao.deleteGrant(draft._id);
      onclose();
    }
  }

  function handleAddRequirement() {
    if (!newRequirementInput.trim()) return;
    const newReq: RequirementItem = {
      id: `req_${Date.now()}_${Math.random().toString(36).substring(2, 5)}`,
      title: newRequirementInput.trim(),
      done: false
    };
    draft.requirements = [...draft.requirements, newReq];
    newRequirementInput = '';
  }

  function handleToggleReq(id: string) {
    draft.requirements = draft.requirements.map((r) =>
      r.id === id ? { ...r, done: !r.done } : r
    );
  }

  function handleRemoveReq(id: string) {
    draft.requirements = draft.requirements.filter((r) => r.id !== id);
  }
</script>

{#if grant && draft._id && cacao.currentUser.role !== 'viewer'}
  <M3Drawer
    bind:open
    {onclose}
    mobileBottom
    title={draft.title || 'Grant details'}
    description={`${draft.funder} · Season ${draft.season}`}
  >
    {#snippet children()}
      <Card padding="md">
        <M3Select label="Status" bind:value={draft.status} options={statusOptions} />
      </Card>

      <div class="space-y-3">
        <M3Input
          label="Name"
          placeholder="e.g. Thomaston Savings Bank Foundation Grant"
          bind:value={draft.title}
          required
        />
        <div class="grid gap-3 sm:grid-cols-2">
          <M3Input
            label="Funding organization"
            placeholder="e.g. Thomaston Savings Bank"
            bind:value={draft.funder}
            required
          />
          <M3Input label="Grant value ($)" type="number" min="0" step="0.01" inputClass="type-num" bind:value={draft.amount} required />
        </div>
      </div>

      <Card padding="md" class="space-y-3">
        <h3 class="type-label" style="color: var(--color-on-surface-variant)">
          Deadline schedule
        </h3>
        <div class="grid gap-3 sm:grid-cols-2">
          <M3Select
            label="Schedule type"
            bind:value={draft.deadlineType}
            options={deadlineTypeOptions}
          />
          {#if draft.deadlineType === 'fixed'}
            <M3Input label="Target date" type="date" bind:value={draft.deadline} />
          {:else}
            <M3Input
              label="Schedule note"
              placeholder="e.g. All year long"
              bind:value={draft.deadlineNote}
            />
          {/if}
        </div>
      </Card>

      <div class="grid gap-3 sm:grid-cols-2">
        <M3Select label="Assignee" bind:value={draft.assigneeId} options={assigneeOptions} />
        <M3Select label="Season" bind:value={draft.seasonId} options={seasonOptions} />
      </div>

      <Card padding="md" class="space-y-3">
        <h3 class="type-label" style="color: var(--color-on-surface-variant)">
          External links
        </h3>
        <div class="space-y-3">
          <M3Input
            label="Draft doc URL"
            type="url"
            placeholder="https://docs.google.com/…"
            bind:value={draft.docUrl}
          />
          <M3Input
            label="Application portal"
            type="url"
            placeholder="https://…"
            bind:value={draft.portalUrl}
          />
        </div>
      </Card>

      <Card padding="md" class="space-y-3">
        <div class="flex items-baseline justify-between">
          <h3 class="type-label" style="color: var(--color-on-surface-variant)">Requirements</h3>
          <span class="type-label-sm type-num" style="color: var(--color-on-surface-variant)">
            {doneCount}/{draft.requirements.length} done
          </span>
        </div>

        <div class="space-y-1">
          {#each draft.requirements as req (req.id)}
            <div class="group flex items-center gap-2 rounded-xl px-2 py-1.5 transition-colors hover:bg-[var(--color-surface-container-high)]">
              <Checkbox
                checked={req.done}
                onchange={() => handleToggleReq(req.id)}
                label={req.title}
                class={req.done ? 'flex-1 line-through opacity-60' : 'flex-1'}
              />

              <button
                type="button"
                onclick={() => handleRemoveReq(req.id)}
                class="icon-btn icon-btn-sm shrink-0 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100"
                aria-label={`Remove requirement ${req.title}`}
                title="Remove requirement"
              >
                <Trash2 size={16} />
              </button>
            </div>
          {/each}

          <form
            onsubmit={(e) => {
              e.preventDefault();
              handleAddRequirement();
            }}
            class="flex gap-2 pt-2"
          >
            <input
              type="text"
              placeholder="Add a requirement…"
              bind:value={newRequirementInput}
              aria-label="New requirement"
              class="text-input flex-1"
            />
            <button
              type="submit"
              class="btn btn-tonal shrink-0"
              disabled={!newRequirementInput.trim()}
            >
              <Plus size={18} />
              <span>Add</span>
            </button>
          </form>
        </div>
      </Card>

      <M3Textarea
        id="drawer_notes_text"
        label="Team notes"
        bind:value={draft.notes}
        rows={3}
        placeholder="Key tips for the application…"
      />
    {/snippet}

    {#snippet footer()}
      <button type="button" onclick={handleDelete} class="btn btn-text mr-auto max-md:!px-3" title="Delete grant" aria-label="Delete grant" style="color: var(--color-error)">
        <Trash2 size={18} class="md:hidden" /><span class="hidden md:inline">Delete</span>
      </button>
      <button type="button" class="btn btn-text max-md:!hidden" onclick={onclose}>Cancel</button>
      <button type="button" class="btn btn-tonal max-md:!px-3" onclick={() => onfinish?.(grant)}>
        <Flag size={18} />
        <span>Finish grant</span>
      </button>

      <button type="button" class="btn btn-filled max-md:!px-3" onclick={handleSave}>
        <Save size={18} />
        <span>Save</span>
      </button>
    {/snippet}
  </M3Drawer>
{/if}
