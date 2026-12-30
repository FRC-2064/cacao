<script lang="ts">
  import { Download, Receipt, RefreshCw } from 'lucide-svelte';
  import { cacao } from '$lib/stores/cacaoStore.svelte';
  import ActionMenu from '$lib/components/shared/ActionMenu.svelte';

  let { onexport, disabled = false, receipts = false }: {
    onexport: () => void;
    disabled?: boolean;
    receipts?: boolean;
  } = $props();
</script>

<ActionMenu
  label="More actions"
  actions={[
    ...(receipts && cacao.currentUser.role === 'admin'
      ? [{ label: 'Receipts', icon: Receipt, href: '/money/receipts' }]
      : []),
    {
      label: 'Sync bank',
      icon: RefreshCw,
      disabled: cacao.isHcbSyncing,
      onclick: () => cacao.syncHackClubBank(true)
    },
    { label: 'Export CSV', icon: Download, disabled, onclick: onexport }
  ]}
/>
