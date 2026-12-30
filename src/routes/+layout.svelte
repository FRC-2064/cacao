<script lang="ts">
  import '../styles/app.css';
  import {
    SiteHeader,
    BottomNav,
    Toast,
    ScrollToTop,
    ThemeToggle,
    StatusPill,
    Avatar,
    LandscapeMark
  } from '@frc2064/ui';
  import { ShieldCheck } from 'lucide-svelte';
  import wordmark from '@frc2064/ui/assets/wordmark.png';
  import UserProfileModal from '$lib/components/layout/UserProfileModal.svelte';
  import { ui } from '$lib/stores/ui.svelte';
  import { page } from '$app/state';
  import { goto } from '$app/navigation';
  import { cacao } from '$lib/stores/cacaoStore.svelte';
  import { theme } from '$lib/theme';
  import { navItems } from '$lib/nav';
  import { fly } from 'svelte/transition';
  import { dur, emphasizedDecel } from '@frc2064/ui/motion';
  import { onMount, type Snippet } from 'svelte';
  import { watchInstall } from '$lib/install.svelte';

  onMount(watchInstall);

  interface Props {
    children: Snippet;
  }

  let { children }: Props = $props();

  const items = $derived(navItems());
  const activePath = $derived(page.url.pathname.startsWith('/money/') ? '/money' : page.url.pathname);
  const mobileItems = $derived(items
    .filter(item => item.href !== '/admin')
    .map(item => item.href === '/dashboard' ? { ...item, label: 'Home' } : item));

  /**
   * The route gate.
   *
   * The server refuses unauthorised reads on its own, so this is not what
   * makes the app safe -- it is what stops a signed-out visitor staring at an
   * empty dashboard wondering why nothing loaded. It waits for `authReady` so
   * a returning member is never bounced to the sign-in screen mid-restore.
   */
  $effect(() => {
    if (!cacao.authReady) return;
    if (cacao.isAuthenticated) return;
    if (page.url.pathname === '/') return;
    goto('/');
  });
</script>

{#if page.url.pathname === '/offline'}
  {@render children()}
{:else}
  <div
    class="app-shell flex min-h-screen flex-col"
    style="background: var(--color-surface); color: var(--color-on-surface)"
  >
    <SiteHeader {items} pathname={activePath}>
      {#snippet brand()}
        <a
          href="/dashboard"
          class="group flex shrink-0 items-center gap-2 sm:gap-2.5"
          aria-label="2064 The Panther Project"
          title="2064 The Panther Project"
        >
          <LandscapeMark variant="cacao" size={32} />
          <img
            src={wordmark}
            alt="2064 Panther Project"
            class="h-8 max-[355px]:h-7 w-auto object-contain transition group-hover:opacity-85 sm:h-9"
            height="36"
          />
        </a>
      {/snippet}
      {#snippet actions()}
        {#if cacao.currentUser.role === 'viewer'}
          <StatusPill tone="neutral-canvas" size="sm" title="Viewer mode: editing is disabled">
            <span>Guest<span class="hidden sm:inline"> (View-Only)</span></span>
          </StatusPill>
        {/if}
        {#if cacao.currentUser.role === 'admin'}
          <a
            href="/admin"
            class="icon-btn md:!hidden"
            aria-current={page.url.pathname === '/admin' ? 'page' : undefined}
            aria-label="Admin"
            title="Admin"
            style:background={page.url.pathname === '/admin' ? 'var(--color-primary-container)' : undefined}
          >
            <ShieldCheck size={20} />
          </a>
        {/if}
        <ThemeToggle {theme} />
        <button
          type="button"
          onclick={() => (ui.isProfileModalOpen = true)}
          class="icon-btn"
          aria-label={`${cacao.currentUser.displayName} — view profile`}
          title={`${cacao.currentUser.displayName} — view profile`}
        >
          <Avatar name={cacao.currentUser.displayName} size="md" tone="primary" />
        </button>
      {/snippet}
    </SiteHeader>

    <!--
      Views rise into place on navigation. Keyed on `pathname` alone, so changing
      a query string does not remount the page.

      There is deliberately no `out:` transition. Svelte runs an outgoing
      transition in the same layout slot as the incoming one, so animating both
      stacks two full page bodies on top of each other for the duration — the
      footer jumps and the scroll position lurches. An in-only transition costs
      nothing visually here because the old view is replaced by a rising one.
    -->
    <main class="mx-auto w-full max-w-7xl flex-1 px-4 pt-3 pb-6 sm:px-6 md:pt-6">
      {#key page.url.pathname}
        <div in:fly={{ y: 10, duration: dur.defaultSpatial, easing: emphasizedDecel }}>
          {@render children()}
        </div>
      {/key}
    </main>

    {#if page.url.pathname !== '/'}
      <BottomNav items={mobileItems} pathname={activePath} />
      <ScrollToTop />
    {/if}

    <UserProfileModal
      open={ui.isProfileModalOpen}
      onclose={() => (ui.isProfileModalOpen = false)}
    />

    <Toast />
  </div>
{/if}
