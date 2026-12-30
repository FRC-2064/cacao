<script lang="ts">
  import { RingGauge } from '@frc2064/ui';
  import { ArrowDownLeft, ArrowUpRight, Scale, Receipt, ShoppingCart, Landmark } from 'lucide-svelte';
  import { formatUSD } from '$lib/finance/currency';

  let { income, spending }: { income: number; spending: number } = $props();
  let width = $state(144);
  const spent = $derived(income > 0 ? spending / income * 100 : null);
  const net = $derived(income - spending);
  const metrics = $derived([
    { label: 'Income', value: income, icon: ArrowDownLeft, tone: 'teal' },
    { label: 'Spending', value: spending, icon: ArrowUpRight, tone: 'violet' },
    { label: 'Net', value: net, icon: Scale, tone: net < 0 ? 'warning' : 'success' }
  ]);
</script>

<div class="grid grid-cols-[minmax(0,0.95fr)_minmax(0,1.05fr)] items-center gap-2 type-num">
  <div class="grid place-items-center" bind:clientWidth={width}>
    <RingGauge
      value={spent ?? 0}
      size={Math.min(width, 192)}
      strokeWidth={Math.min(width * 0.12, 22)}
      tone={net < 0 ? 'warning' : 'primary'}
      label="Spent"
      displayValue={spent === null ? '—' : spent > 100 ? '>100%' : Math.round(spent) + '%'}
      sublabel={spent === null ? 'No income' : 'of income'}
    />
  </div>
  <div class="grid gap-2">
    {#each metrics as metric (metric.label)}
      <div class={['metric flex items-center gap-2.5 px-3 py-2', metric.tone]}>
        <span class="metric-icon grid h-8 w-8 shrink-0 place-items-center rounded-full max-[355px]:hidden" aria-hidden="true">
          <metric.icon size={18} />
        </span>
        <div class="min-w-0">
          <p class="type-label">{metric.label}</p>
          <p class="type-title [overflow-wrap:anywhere] min-[380px]:!text-[17px]">{formatUSD(metric.value)}</p>
        </div>
      </div>
    {/each}
  </div>
</div>

<nav class="grid grid-cols-3 gap-2" aria-label="Money shortcuts">
  <a class="btn btn-tonal" href="/money"><Receipt size={16} /> Expenses</a>
  <a class="btn btn-tonal" href="/money?view=purchasing"><ShoppingCart size={16} /> Purchasing</a>
  <a class="btn btn-tonal" href="/money?view=deposits"><Landmark size={16} /> Deposits</a>
</nav>

<style>
  .metric { border-radius: var(--shape-card); }
  .metric-icon { background: color-mix(in srgb, currentColor 14%, transparent); }
  .teal { background: var(--color-teal-track); color: var(--color-teal); }
  .violet { background: var(--color-violet-track); color: var(--color-violet); }
  .success { background: var(--color-success-container); color: var(--color-on-success-container); }
  .warning { background: var(--color-warning-container); color: var(--color-on-warning-container); }
  nav .btn { padding-inline: 4px; gap: 5px; font-size: 13px; }
  @media (width < 360px) {
    nav :global(svg) { display: none; }
    .metric { padding-inline: 8px; }
  }
</style>
