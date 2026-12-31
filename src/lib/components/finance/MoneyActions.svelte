<script lang="ts">
  import { Download, HandCoins, Receipt, RefreshCw } from 'lucide-svelte';
  import { ActionMenu } from '@frc2064/ui';
  import { cacao } from '$lib/stores/cacaoStore.svelte';

  let { onexport, onreimburse, disabled = false, receipts = false }: {
    onexport: () => void;
    onreimburse?: () => void;
    disabled?: boolean;
    receipts?: boolean;
  } = $props();
</script>

<ActionMenu
  label="More actions"
  items={[
    ...(onreimburse && cacao.currentUser.role !== 'viewer'
      ? [{ label: 'Reimbursement', icon: HandCoins, onclick: onreimburse }]
      : []),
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
