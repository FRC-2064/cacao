<script lang="ts">
  import { Download, Receipt, RefreshCw } from 'lucide-svelte';
  import { ActionMenu } from '@frc2064/ui';
  import { cacao } from '$lib/stores/cacaoStore.svelte';

  let { onexport, disabled = false, receipts = false }: {
    onexport: () => void;
    disabled?: boolean;
    receipts?: boolean;
  } = $props();
</script>

<ActionMenu
  label="More actions"
  items={[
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
