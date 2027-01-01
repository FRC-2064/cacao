<script lang="ts">
  import { onMount } from 'svelte';
  import { Banner, Card, Checkbox } from '@frc2064/ui';
  import { ShieldCheck, Undo2, ZoomIn, ZoomOut } from 'lucide-svelte';
  import { resolveReceiptMimeType, type ParsedReceiptFile } from '$lib/receipts/client';
  import type { JpegPdfPage } from '$lib/receipts/compress';
  import {
    automaticMasks, flattenPage, receiptPages, reviewedReceipt, visibleText,
    type Box, type TextLine
  } from '$lib/receipts/redaction';
  import type { startScanner } from '$lib/receipts/scan';

  let { source, upload = false, team = false, oncancel, onready }: {
    source: File;
    upload?: boolean;
    team?: boolean;
    oncancel: () => void;
    onready: (file: File, parsed: ParsedReceiptFile) => void;
  } = $props();

  let preview: HTMLCanvasElement;
  let original: HTMLCanvasElement;
  let pages: ReturnType<typeof receiptPages>;
  let scanner: Awaited<ReturnType<typeof startScanner>> | undefined;
  let stopped = false;
  let shipping = false;
  let confirmed = $state(false);
  let lines: TextLine[] = [];
  const approved: JpegPdfPage[] = [];
  const text: string[] = [];
  let count = $state(0);
  let number = $state(1);
  let masks = $state<Box[]>([]);
  let busy = $state(true);
  let error = $state('');
  let zoom = $state(false);
  let manual = $state(false);
  let start = $state<{ x: number; y: number; id: number }>();
  let draft = $state<Box>();
  let noScan = $state(false);
  const needsCheck = $derived(team || noScan || !masks.length);

  onMount(() => {
    const mime = resolveReceiptMimeType(source);
    if (!mime) {
      error = 'Choose a PDF, photo or saved email.';
      return;
    }
    pages = receiptPages(source, mime);
    void loadPage();
    return () => {
      stopped = true;
      void pages.return(undefined);
      void scanner?.close();
    };
  });

  async function scan() {
    const { startScanner } = await import('$lib/receipts/scan');
    if (stopped) return [];
    const active = scanner ?? await startScanner();
    if (stopped) {
      void active.close();
      return [];
    }
    scanner = active;
    return active.lines(original);
  }

  async function loadPage() {
    busy = true;
    zoom = manual = confirmed = false;
    try {
      const next = await pages.next();
      if (stopped || next.done) throw new Error();
      original = next.value.canvas;
      count = next.value.count;
      shipping ||= !!next.value.shipping;
      number = approved.length + 1;
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        lines = next.value.lines ?? await Promise.race([
          scan(),
          new Promise<never>((_, reject) => { timer = setTimeout(reject, 45000); })
        ]);
      } catch {
        lines = [];
        void scanner?.close();
        scanner = undefined;
      } finally {
        clearTimeout(timer);
      }
      if (stopped) return;
      noScan = !lines.length;
      masks = automaticMasks(lines);
      preview.width = original.width;
      preview.height = original.height;
      paint();
      preview.parentElement?.scrollTo(0, 0);
    } catch (e) {
      error = e instanceof Error && /^(Choose|Split|No readable)/.test(e.message)
        ? e.message : 'Could not prepare this file. Try a screenshot or a smaller file.';
    } finally {
      busy = false;
    }
  }

  function paint() {
    const ctx = preview.getContext('2d')!;
    ctx.drawImage(original, 0, 0);
    ctx.fillStyle = 'black';
    for (const box of draft ? [...masks, draft] : masks) {
      ctx.fillRect(box.x0, box.y0, box.x1 - box.x0, box.y1 - box.y0);
    }
  }

  function point(e: PointerEvent) {
    const rect = preview.getBoundingClientRect();
    return {
      x: Math.round((e.clientX - rect.left) * preview.width / rect.width),
      y: Math.round((e.clientY - rect.top) * preview.height / rect.height)
    };
  }

  function begin(e: PointerEvent) {
    if (!manual || start || e.button !== 0) return;
    confirmed = false;
    preview.setPointerCapture(e.pointerId);
    start = { ...point(e), id: e.pointerId };
  }

  function move(e: PointerEvent) {
    if (!start || start.id !== e.pointerId) return;
    const { x, y } = point(e);
    draft = { x0: Math.min(x, start.x), y0: Math.min(y, start.y), x1: Math.max(x, start.x), y1: Math.max(y, start.y) };
    paint();
  }

  function finish(e: PointerEvent) {
    if (start?.id !== e.pointerId) return;
    move(e);
    if (draft && draft.x1 > draft.x0 && draft.y1 > draft.y0) masks.push(draft);
    start = draft = undefined;
    paint();
  }

  async function approve() {
    if (busy || start || (needsCheck && !confirmed)) return;
    busy = true;
    try {
      const page = await flattenPage(original, masks);
      if (stopped) return;
      approved.push(page);
      text.push(visibleText(lines, masks));
      if (number < count) return await loadPage();
      const copy = reviewedReceipt(approved, text.join('\n'), resolveReceiptMimeType(source)?.startsWith('image/') ?? false);
      onready(copy.file, { ...copy.parsed, shipping: shipping || copy.parsed.shipping });
    } catch (e) {
      error = e instanceof Error ? e.message : 'Could not create a safe copy.';
    }
  }
</script>

<Card class="space-y-3">
  <div class="flex flex-wrap items-center justify-between gap-2">
    <h3 class="type-title type-num">Privacy review{count > 1 ? ` · Page ${number} of ${count}` : ''}</h3>
    <button type="button" class="btn btn-text btn-sm" onclick={oncancel}>Cancel review</button>
  </div>
  {#if error}
    <Banner tone="error" title={error} />
  {:else if busy}
    <p class="type-body" role="status">Checking for personal details on this device…</p>
  {:else}
    {#if noScan}
      <Banner tone="warning" title="No readable text detected">Cover sensitive details manually before continuing.</Banner>
    {/if}
    <p class="type-body-sm type-num" aria-live="polite">
      {masks.length} {masks.length === 1 ? 'area hidden' : 'areas hidden'}. Check for names, addresses, payment details and barcodes. The scan can miss them.
    </p>
    {#if resolveReceiptMimeType(source) === 'message/rfc822'}
      <p class="type-body-sm">Only the email body is included. Upload attachments separately.</p>
    {/if}
    <div class="flex flex-wrap gap-1">
      <button type="button" class="btn btn-tonal btn-sm" aria-pressed={manual} onclick={() => manual = !manual}>
        {manual ? 'Finish drawing' : 'Hide an area'}
      </button>
      <button type="button" class="btn btn-text btn-sm" disabled={!masks.length || !!start} onclick={() => { confirmed = false; masks.pop(); paint(); }}>
        <Undo2 size={15} /> Undo
      </button>
      <button type="button" class="btn btn-text btn-sm" onclick={() => zoom = !zoom}>
        {#if zoom}<ZoomOut size={15} /> Fit{:else}<ZoomIn size={15} /> Zoom in{/if}
      </button>
    </div>
    {#if manual}<p class="type-body-sm">Drag across the receipt to cover an area. Finish drawing to scroll.</p>{/if}
  {/if}
  <div class="max-h-[48dvh] overflow-auto rounded-xl" hidden={busy || !!error}>
    <canvas
      bind:this={preview}
      class="block"
      style:width={zoom ? 'max(200%, 800px)' : '100%'}
      style:max-width="none"
      style:touch-action={manual ? 'none' : 'auto'}
      style:cursor={manual ? 'crosshair' : 'auto'}
      onpointerdown={begin}
      onpointermove={move}
      onpointerup={finish}
      onpointercancel={() => { start = draft = undefined; paint(); }}
      aria-label="Receipt with covered areas"
    ></canvas>
  </div>
  {#if !busy && !error}
    <p class="type-body-sm" style="color: var(--color-on-surface-variant)">
      {#if team}
        Approved students and mentors can save this copy. Keep merchant details, items, date, total and proof of payment visible. Cover personal details, card digits and transaction codes.
      {:else}
        Only mentors can open this upload. Keep personal details out of public expense fields.
      {/if}
    </p>
    {#if needsCheck}
      <Checkbox label="I checked this page manually for personal details" bind:checked={confirmed} />
    {/if}
    <button type="button" class="btn btn-tonal w-full" disabled={!!start || (needsCheck && !confirmed)} onclick={approve}>
      <ShieldCheck size={17} />
      {number < count ? 'Approve page and continue' : team ? 'Continue to sharing' : upload ? 'Upload reviewed copy' : 'Use reviewed copy'}
    </button>
  {/if}
</Card>
