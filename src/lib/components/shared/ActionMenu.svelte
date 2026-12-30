<script lang="ts">
  import { Ellipsis } from 'lucide-svelte';
  import { scale } from 'svelte/transition';
  import { dur, fastSpatial, emphasizedAccel } from '@frc2064/ui/motion';

  type Action = {
    label: string;
    icon: typeof Ellipsis;
  } & ({ href: string } | { disabled?: boolean; onclick: () => void });

  let { label, actions }: { label: string; actions: Action[] } = $props();
  let root: HTMLDivElement;
  let trigger: HTMLButtonElement;
  let open = $state(false);
  let offset = $state(0);

  function closeOutside(event: Event) {
    if (open && event.target instanceof Node && !root.contains(event.target)) open = false;
  }

  function close() {
    open = false;
    trigger.focus();
  }

  function handleKey(event: KeyboardEvent) {
    if (open && event.key === 'Escape') {
      event.preventDefault();
      close();
    }
  }
</script>

<svelte:window onpointerdown={closeOutside} onfocusin={closeOutside} onkeydown={handleKey} />

<div class="relative shrink-0" bind:this={root}>
  <button
    bind:this={trigger}
    type="button"
    class="icon-btn"
    aria-label={label}
    title={label}
    aria-expanded={open}
    onclick={() => {
      // Keep the 12rem sheet inside the viewport when a toolbar wraps.
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
      offset = Math.max(0, 13 * rem - trigger.getBoundingClientRect().right);
      open = !open;
    }}
  >
    <Ellipsis size={20} aria-hidden="true" />
  </button>
  {#if open}
    <div
      role="group"
      aria-label={label}
      class="absolute top-full z-40 mt-1 w-48 origin-top-right p-1.5"
      style:right={`-${offset}px`}
      style="background: var(--color-surface-container-high); border-radius: var(--shape-l); box-shadow: var(--elev-3)"
      in:scale={{ duration: dur.fastSpatial, start: 0.94, easing: fastSpatial }}
      out:scale={{ duration: dur.fastEffects, start: 0.96, easing: emphasizedAccel }}
    >
      {#each actions as action (action.label)}
        {#if 'href' in action}
          <a class="btn btn-text w-full !justify-start" href={action.href} onclick={close}>
            <action.icon size={16} aria-hidden="true" />
            {action.label}
          </a>
        {:else}
          <button
            type="button"
            class="btn btn-text w-full !justify-start"
            disabled={action.disabled}
            onclick={() => {
              close();
              action.onclick();
            }}
          >
            <action.icon size={16} aria-hidden="true" />
            {action.label}
          </button>
        {/if}
      {/each}
    </div>
  {/if}
</div>
