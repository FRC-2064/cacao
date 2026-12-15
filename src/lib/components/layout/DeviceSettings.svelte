<script lang="ts">
  import { onMount } from 'svelte';
  import { Banner, Card, Switch } from '@frc2064/ui';
  import { Download } from 'lucide-svelte';
  import { install, installApp } from '$lib/install.svelte';
  import { notificationsEnabled, setNotifications, supportsPush } from '$lib/notifications';
  import { cacao } from '$lib/stores/cacaoStore.svelte';

  const writer = $derived(cacao.isSignedIn && cacao.currentUser.role !== 'viewer');
  const description = $derived(cacao.currentUser.role === 'admin'
    ? 'New purchase requests, updates to your expenses and upcoming grant deadlines.'
    : 'Updates to your purchase requests and deadlines for grants assigned to you.');
  let supported = $state(false);
  let blocked = $state(false);
  let checked = $state(false);
  let busy = $state(true);
  let error = $state('');

  onMount(() => {
    supported = supportsPush();
    if (!supported) return;
    blocked = Notification.permission === 'denied';
  });

  $effect(() => {
    if (!writer || !supported || blocked) return;
    let active = true;
    error = '';
    busy = true;
    notificationsEnabled().then((value) => {
      if (active) {
        checked = value;
        busy = false;
      }
    }).catch(() => {
      if (active) error = 'Couldn’t check notifications. Reopen your profile to try again.';
    });
    return () => { active = false; };
  });

  async function toggle(enabled: boolean) {
    busy = true;
    error = '';
    try {
      checked = await setNotifications(enabled);
      blocked = Notification.permission === 'denied';
      if (enabled && !checked && !blocked) error = 'Allow notifications to turn on alerts.';
    } catch {
      checked = !enabled;
      error = 'Couldn’t update notifications. Check your connection and try again.';
    } finally {
      busy = false;
    }
  }
</script>

{#if !install.installed || writer}
  <Card variant="recessed" padding="md" class="space-y-4">
    <h3 class="type-title">This device</h3>
    {#if !install.installed}
      {#if install.prompt}
        <button type="button" class="btn btn-tonal" onclick={installApp}>
          <Download size={16} aria-hidden="true" />
          Install Cacao
        </button>
      {:else}
        <p class="type-body" style="color: var(--color-on-surface-variant)">
          {#if install.ios}
            In Safari, choose Share → Add to Home Screen. Open Cacao from that icon to use notifications.
          {:else}
            To install Cacao, choose Install app or Add to Home screen in your browser menu.
          {/if}
        </p>
      {/if}
    {/if}

    {#if writer}
      {#if blocked}
        <p class="type-body" style="color: var(--color-on-surface-variant)">
          Notifications are blocked. Allow them in browser or device settings, then reopen your profile.
        </p>
      {:else if supported}
        <Switch
          class="w-full"
          label="Push notifications"
          {description}
          bind:checked
          disabled={busy}
          onchange={toggle}
        />
        {#if error}
          <Banner tone="warning" title={error} />
        {/if}
      {:else if !install.ios || install.installed}
        <p class="type-body" style="color: var(--color-on-surface-variant)">
          Push notifications are unavailable in this browser.
        </p>
      {/if}
    {/if}
  </Card>
{/if}
