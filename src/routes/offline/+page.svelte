<script lang="ts">
  import { Card } from '@frc2064/ui';
  import { RefreshCw } from 'lucide-svelte';
</script>

<svelte:head>
  <!-- The worker may serve this document at a nested URL such as /money/receipts. -->
  <base href="/" />
  <title>Offline · Cacao</title>
</svelte:head>

<main class="mx-auto grid min-h-dvh max-w-md place-items-center px-4 py-6">
  <Card padding="lg" class="w-full space-y-4 text-center">
    <img class="mx-auto rounded-full" src="/icon-192.png" width="72" height="72" alt="Cacao" />
    <h1 class="type-headline">You’re offline</h1>
    <p class="type-body" style="color: var(--color-on-surface-variant)">
      Reconnect to load the latest team finances and grants.
    </p>
    <form method="get">
      <button class="btn btn-filled max-md:w-full" type="submit">
        <RefreshCw size={18} aria-hidden="true" />
        Try again
      </button>
    </form>
  </Card>
</main>
