<script lang="ts">
  import { cacao } from '$lib/stores/cacaoStore.svelte';
  import { goto } from '$app/navigation';
  import { signIn, isAuthEnabled } from '$lib/auth/google.svelte';
  import { Card, StatusPill, Avatar, LandscapeBand } from '@frc2064/ui';
  import { ArrowRight, LogOut, LogIn, Eye } from 'lucide-svelte';

  const signedIn = $derived(cacao.isSignedIn);

  const roleLabel: Record<string, string> = {
    admin: 'Mentor',
    student: 'Student',
    viewer: 'Viewer'
  };
</script>

<svelte:head>
  <title>Sign in · 2064 Panther Project</title>
</svelte:head>

<div class="mx-auto flex min-h-[65dvh] md:min-h-[75vh] max-w-md flex-col justify-center py-6">
  <Card padding="lg" class="overflow-hidden max-md:!p-5 sm:p-8">
    <LandscapeBand
      variant="cacao"
      title="Cacao"
      description="Team finances and grants"
      class="-mx-5 -mt-5 mb-5 rounded-b-none md:-mx-8 md:-mt-8"
    />

    {#if !cacao.authReady}
      <p class="type-body py-8 text-center" style="color: var(--color-on-surface-variant)">
        Checking your session…
      </p>
    {:else if signedIn}
      <div class="space-y-5">
        <Card variant="recessed" padding="md" class="flex flex-col items-center text-center">
          <Avatar name={cacao.currentUser.displayName} size="lg" tone="primary" class="mb-2.5" />
          <p class="type-label-sm" style="color: var(--color-on-surface-variant)">
            Currently signed in as
          </p>
          <p class="type-title-lg mt-1 break-words">{cacao.currentUser.displayName}</p>
          <StatusPill tone="primary" size="sm" class="mt-2">
            {roleLabel[cacao.currentUser.role] ?? cacao.currentUser.role}
          </StatusPill>
        </Card>

        <div class="grid gap-2.5 sm:grid-cols-2">
          <button
            type="button"
            class="btn btn-filled w-full"
            onclick={() => goto('/dashboard')}
          >
            <span>Open workspace</span>
            <ArrowRight size={16} />
          </button>
          <button
            type="button"
            class="btn btn-tonal w-full"
            onclick={() => cacao.logout()}
          >
            <LogOut size={16} />
            <span>Sign out</span>
          </button>
        </div>
      </div>
    {:else if isAuthEnabled}
      <div class="space-y-3 text-center">
        <p class="type-body mb-1" style="color: var(--color-on-surface-variant)">
          Sign in with your Google account to request or edit team records.
        </p>
        <button
          type="button"
          class="btn btn-filled btn-lg w-full"
          onclick={() => signIn()}
        >
          <LogIn size={18} />
          <span>Sign in</span>
        </button>
        <!-- The team's finances are public to read, so there is nothing to
             unlock here -- signing in is only how you get to edit them. -->
        <button
          type="button"
          class="btn btn-tonal w-full"
          onclick={() => goto('/dashboard')}
        >
          <Eye size={16} />
          <span>Browse as guest</span>
        </button>
      </div>
    {:else}
      <p class="type-body py-8 text-center" style="color: var(--color-on-surface-variant)">
        Sign-in is not configured for this deployment.
      </p>
    {/if}
  </Card>
</div>
