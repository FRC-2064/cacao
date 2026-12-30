<script lang="ts">
  import { cacao } from '$lib/stores/cacaoStore.svelte';
  import {
    suggestGroupDisplayName,
    type DonorGroupMember,
    type DonorMatchSuggestion,
    type DonorTotals
  } from '$lib/finance/donors';
  import { M3Modal, M3Input, Checkbox, Card, StatusPill } from '@frc2064/ui';
  import { Link2, Search, X } from 'lucide-svelte';

  interface Props {
    open: boolean;
    onclose: () => void;
    initialSuggestion?: DonorMatchSuggestion | null;
    initialDonor?: DonorTotals | null;
  }

  let {
    open = $bindable(false),
    onclose,
    initialSuggestion = null,
    initialDonor = null
  }: Props = $props();

  let displayName = $state('');
  let nameTouched = $state(false);
  let search = $state('');
  let selectedKeys = $state<string[]>([]);
  let formError = $state('');
  let saving = $state(false);

  const editingGroupId = $derived(initialDonor?.groupId ?? null);
  const activeGroup = $derived(
    editingGroupId ? (cacao.donorGroups.find((g) => g._id === editingGroupId) ?? null) : null
  );

  // Build the selectable roster from all-time named donors (plus any linked
  // groups that don't happen to have gifts in the current cache yet).
  interface SelectableDonor {
    key: string;
    displayName: string;
    groupId?: string;
    members: DonorGroupMember[];
    total: number;
    giftCount: number;
  }

  const allTimeNamed = $derived.by<SelectableDonor[]>(() => {
    const { donors } = cacao.donorData('all');
    const byKey = new Map<string, SelectableDonor>();

    for (const d of donors) {
      if (d.isAnonymous) continue;
      const members: DonorGroupMember[] =
        d.groupId && d.linkedMembers && d.linkedMembers.length > 0
          ? d.linkedMembers
          : [{ normalizedKey: d.key, displayName: d.displayName }];
      byKey.set(d.key, {
        key: d.key,
        displayName: d.displayName,
        groupId: d.groupId,
        members,
        total: d.total,
        giftCount: d.gifts.length
      });
    }

    for (const group of cacao.donorGroups) {
      const key = `group:${group._id}`;
      if (!byKey.has(key)) {
        byKey.set(key, {
          key,
          displayName: group.displayName,
          groupId: group._id,
          members: group.members,
          total: 0,
          giftCount: 0
        });
      }
    }

    return [...byKey.values()].sort(
      (a, b) => b.total - a.total || a.displayName.localeCompare(b.displayName)
    );
  });

  // In Manage mode, exclude the group itself from the "add more" picker since
  // its current members are shown directly above.
  const pickerOptions = $derived.by(() => {
    const base = editingGroupId
      ? allTimeNamed.filter((d) => d.groupId !== editingGroupId)
      : allTimeNamed;

    const q = search.trim().toLowerCase();
    const filtered = !q
      ? base
      : base.filter(
          (d) =>
            d.displayName.toLowerCase().includes(q) ||
            d.members.some((m) => m.displayName.toLowerCase().includes(q))
        );

    // Float checked rows to the top when not actively searching so reviewers
    // immediately see who is included in a suggestion.
    if (q) return filtered;
    const selectedSet = new Set(selectedKeys);
    return [...filtered].sort((a, b) => {
      const aSel = selectedSet.has(a.key) ? 0 : 1;
      const bSel = selectedSet.has(b.key) ? 0 : 1;
      if (aSel !== bSel) return aSel - bSel;
      return b.total - a.total || a.displayName.localeCompare(b.displayName);
    });
  });

  const selectedItems = $derived.by(() => {
    const selectedSet = new Set(selectedKeys);
    return allTimeNamed.filter((d) => selectedSet.has(d.key));
  });

  const combinedTotal = $derived.by(() => {
    const activeTotal = editingGroupId
      ? (allTimeNamed.find((d) => d.groupId === editingGroupId)?.total ?? 0)
      : 0;
    return activeTotal + selectedItems.reduce((sum, item) => sum + item.total, 0);
  });

  const resultingMemberCount = $derived.by(() => {
    const keys = new Set<string>();
    if (activeGroup) {
      for (const m of activeGroup.members) keys.add(m.normalizedKey);
    }
    for (const item of selectedItems) {
      for (const m of item.members) keys.add(m.normalizedKey);
    }
    return keys.size;
  });

  // Reset form state whenever the modal opens or its initial target changes.
  $effect(() => {
    if (!open) return;
    formError = '';
    search = '';
    saving = false;

    if (initialSuggestion) {
      selectedKeys = initialSuggestion.candidates.map((c) => c.key);
      displayName = initialSuggestion.suggestedName;
      nameTouched = false;
    } else if (initialDonor?.groupId) {
      selectedKeys = [];
      displayName = initialDonor.displayName;
      nameTouched = true;
    } else if (initialDonor) {
      selectedKeys = [initialDonor.key];
      displayName = initialDonor.displayName;
      nameTouched = false;
    } else {
      selectedKeys = [];
      displayName = '';
      nameTouched = false;
    }
  });

  // Keep the suggested family name fresh while checking boxes, until the user
  // edits the name field manually.
  $effect(() => {
    if (!open || editingGroupId || nameTouched) return;
    if (selectedItems.length >= 2) {
      displayName = suggestGroupDisplayName(selectedItems);
    } else if (selectedItems.length === 1) {
      displayName = selectedItems[0].displayName;
    } else {
      displayName = '';
    }
  });

  // If the user unlinks members in Manage mode until the group dissolves,
  // close the modal instead of leaving a stale editor open.
  $effect(() => {
    if (open && editingGroupId && !activeGroup) {
      onclose();
    }
  });

  function toggleSelection(key: string, checked: boolean) {
    if (checked) {
      if (!selectedKeys.includes(key)) selectedKeys = [...selectedKeys, key];
    } else {
      selectedKeys = selectedKeys.filter((k) => k !== key);
    }
  }

  const money = (n: number) =>
    n.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 });

  const canSubmit = $derived.by(() => {
    if (saving || !displayName.trim()) return false;
    if (editingGroupId && activeGroup) {
      const nameChanged = displayName.trim() !== activeGroup.displayName;
      return nameChanged || selectedItems.length > 0;
    }
    return resultingMemberCount >= 2;
  });

  async function handleSubmit() {
    const trimmedName = displayName.trim().replace(/\s+/g, ' ');
    if (!trimmedName) {
      formError = 'Enter a display name for this family or linked group.';
      return;
    }
    if (!editingGroupId && resultingMemberCount < 2) {
      formError = 'Select at least two donors to link together.';
      return;
    }

    formError = '';
    saving = true;
    try {
      let ok = false;
      if (editingGroupId && activeGroup) {
        if (selectedItems.length > 0) {
          const members = selectedItems.flatMap((item) =>
            item.members.map((m) => ({ displayName: m.displayName }))
          );
          ok = await cacao.linkDonorGroup({
            groupId: editingGroupId,
            displayName: trimmedName,
            members
          });
        } else {
          ok = await cacao.renameDonorGroup(editingGroupId, trimmedName);
        }
      } else {
        const existingGroups = selectedItems.filter((item) => item.groupId);
        const members = selectedItems.flatMap((item) =>
          item.members.map((m) => ({ displayName: m.displayName }))
        );
        ok = await cacao.linkDonorGroup({
          displayName: trimmedName,
          members,
          ...(existingGroups.length === 1 ? { groupId: existingGroups[0].groupId } : {})
        });
      }
      if (ok) onclose();
    } finally {
      saving = false;
    }
  }

  async function handleUnlinkMember(member: DonorGroupMember) {
    if (!editingGroupId || saving) return;
    saving = true;
    try {
      await cacao.unlinkDonorMember(editingGroupId, member.normalizedKey, member.displayName);
    } finally {
      saving = false;
    }
  }

  async function handleUnlinkAll() {
    if (!editingGroupId || !activeGroup || saving) return;
    saving = true;
    try {
      const ok = await cacao.deleteDonorGroup(editingGroupId, activeGroup.displayName);
      if (ok) onclose();
    } finally {
      saving = false;
    }
  }
</script>

{#if cacao.currentUser.role !== 'viewer'}
  <M3Modal
    bind:open
    {onclose}
    title={editingGroupId ? 'Manage family link' : 'Link donors into a family'}
    description="Combine donations across Hack Club Bank, checks, and in-kind gifts under one name. Original names stay preserved and can be unlinked anytime."
    maxWidth="lg"
  >
    <form
      onsubmit={(e) => {
        e.preventDefault();
        void handleSubmit();
      }}
      class="space-y-4"
    >
      <M3Input
        label="Family or display name"
        placeholder="e.g. Ruth & Paul Harrison or Harrison Family"
        bind:value={displayName}
        oninput={() => (nameTouched = true)}
        required
      />

      {#if editingGroupId && activeGroup}
        <Card variant="recessed" padding="md" class="space-y-2.5">
          <div class="flex items-center justify-between gap-2">
            <span class="type-label type-num" style="color: var(--color-on-surface-variant)">
              Linked names ({activeGroup.members.length})
            </span>
            <span class="type-body-sm" style="color: var(--color-on-surface-variant)">
              Unlinking down to one name dissolves the group
            </span>
          </div>
          <div class="flex flex-wrap gap-2">
            {#each activeGroup.members as member (member.normalizedKey)}
              <span
                class="inline-flex items-center gap-1.5 rounded-full px-3 py-1 type-label-sm"
                style="background: var(--color-surface-container-high); color: var(--color-on-surface)"
              >
                <span>{member.displayName}</span>
                <button
                  type="button"
                  class="inline-flex items-center justify-center rounded-full p-0.5 transition-opacity hover:opacity-75"
                  style="color: var(--color-on-surface-variant)"
                  title={`Unlink ${member.displayName}`}
                  aria-label={`Unlink ${member.displayName}`}
                  disabled={saving}
                  onclick={() => void handleUnlinkMember(member)}
                >
                  <X size={13} />
                </button>
              </span>
            {/each}
          </div>
        </Card>
      {/if}

      <div class="space-y-2">
        <div class="flex items-center justify-between gap-2">
          <span class="field-label">
            {editingGroupId ? 'Add another donor to this family' : 'Choose donors to link'}
          </span>
          {#if selectedItems.length > 0}
            <span class="type-body-sm type-num" style="color: var(--color-on-surface-variant)">
              {resultingMemberCount} {resultingMemberCount === 1 ? 'name' : 'names'} · {money(combinedTotal)} all time
            </span>
          {/if}
        </div>

        <div class="relative">
          <Search
            size={16}
            aria-hidden="true"
            class="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2"
            style="color: var(--color-on-surface-subtle)"
          />
          <input
            type="search"
            bind:value={search}
            placeholder="Filter donors by name…"
            aria-label="Filter donors by name"
            class="text-input pl-10"
          />
        </div>

        <Card variant="recessed" padding="sm" class="max-h-64 overflow-y-auto space-y-1">
          {#if pickerOptions.length === 0}
            <p class="type-body-sm px-2 py-4 text-center" style="color: var(--color-on-surface-variant)">
              {search.trim()
                ? `No donors match “${search.trim()}”.`
                : 'No other donors available to link.'}
            </p>
          {:else}
            {#each pickerOptions as option (option.key)}
              {@const isChecked = selectedKeys.includes(option.key)}
              <div
                class="flex items-center justify-between gap-3 rounded-xl px-2.5 py-2 transition-colors"
                style={isChecked ? 'background: var(--color-surface-container-high)' : ''}
              >
                <div class="min-w-0 flex-1">
                  <Checkbox
                    checked={isChecked}
                    label={option.displayName}
                    description={option.groupId
                      ? `Linked: ${option.members.map((m) => m.displayName).join(', ')}`
                      : `${option.giftCount} ${option.giftCount === 1 ? 'gift' : 'gifts'} all time`}
                    onchange={(checked) => toggleSelection(option.key, checked)}
                  />
                </div>
                <div class="flex shrink-0 items-center gap-2">
                  {#if option.groupId}
                    <StatusPill tone="teal" size="sm">Family</StatusPill>
                  {/if}
                  <span class="type-label type-num" style="color: var(--color-on-surface-variant)">
                    {money(option.total)}
                  </span>
                </div>
              </div>
            {/each}
          {/if}
        </Card>
      </div>

      {#if formError}
        <p class="field-error" role="alert">{formError}</p>
      {/if}

      <div class="form-actions flex items-center justify-between gap-2 pt-2">
        {#if editingGroupId}
          <button
            type="button"
            class="btn btn-text"
            style="color: var(--color-error)"
            disabled={saving}
            onclick={() => void handleUnlinkAll()}
          >
            Unlink all
          </button>
        {:else}
          <div></div>
        {/if}

        <div class="flex items-center gap-2">
          <button type="button" class="btn btn-text" onclick={onclose} disabled={saving}>
            Cancel
          </button>
          <button type="submit" class="btn btn-filled" disabled={!canSubmit}>
            <Link2 size={16} />
            <span>{editingGroupId ? 'Save changes' : 'Link family'}</span>
          </button>
        </div>
      </div>
    </form>
  </M3Modal>
{/if}
