<script lang="ts">
  import { layoutSankey, type SankeyCategory } from '$lib/finance/sankey';
  import { Card, EmptyState, inView } from '@frc2064/ui';
  import { ArrowLeftRight } from 'lucide-svelte';

  interface Props {
    incoming: SankeyCategory[];
    outgoing: SankeyCategory[];
    seasonLabel: string;
  }

  let { incoming, outgoing, seasonLabel }: Props = $props();

  const WIDTH = 900;
  /** The height asked for. The drawn canvas may be taller -- see `contentHeight`. */
  const HEIGHT = 420;
  /** Room for the labels that sit outside the node bars. */
  const PAD_X = 150;
  const INNER_W = WIDTH - PAD_X * 2;
  /** Vertical offset of a label's second (amount) tspan line, mirrored below. */
  const SECOND_LINE_DY = 14;

  const uid = $props.id();
  const clipInId = `sankey-in-${uid}`;
  const clipOutId = `sankey-out-${uid}`;

  let revealed = $state(false);
  let lastSeason = '';

  $effect(() => {
    // Replay the flow sweep cleanly whenever the user switches seasons.
    if (seasonLabel !== lastSeason) {
      lastSeason = seasonLabel;
      revealed = false;
    }
  });

  const layout = $derived(
    layoutSankey({ incoming, outgoing, width: INNER_W, height: HEIGHT })
  );

  const inLinks = $derived(layout.links.filter((l) => l.from.startsWith('in:')));
  const outLinks = $derived(layout.links.filter((l) => !l.from.startsWith('in:')));

  const totalNode = $derived(layout.nodes.find((n) => n.column === 'total'));
  const splitX = $derived(totalNode ? totalNode.x + totalNode.width / 2 : INNER_W / 2);

  const money = (n: number) =>
    n.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });

  // Percentages are taken against the larger of the two totals — the same
  // denominator on both sides once a Retained/Drawn-from-reserves node has
  // brought them into balance — so a column's shares (real categories plus
  // the synthetic node, if any) always add up to 100%.
  const grandTotal = $derived(Math.max(layout.totalIn, layout.totalOut));
  const pct = (value: number) => (grandTotal > 0 ? `${Math.round((value / grandTotal) * 100)}%` : '0%');

  const isEmpty = $derived(layout.nodes.length === 0);
</script>

{#if isEmpty}
  <EmptyState
    icon={ArrowLeftRight}
    title={`No money recorded for ${seasonLabel}`}
    description="Log a deposit or an expense and the flow will appear here."
  />
{:else}
  <!-- Below sm the diagram is unreadable, so the breakdown below the chart
       serves as both the mobile view and the accessible text equivalent. -->
  <Card padding="md" class="hidden sm:block">
    {#key seasonLabel}
      <div
        class="sankey-stage"
        class:is-shown={revealed}
        use:inView={{ onEnter: () => (revealed = true) }}
      >
        <svg
          viewBox={`0 0 ${WIDTH} ${layout.contentHeight}`}
          class="h-auto w-full"
          role="img"
          aria-labelledby="sankey-title sankey-desc"
        >
          <title id="sankey-title">Money in and out for {seasonLabel}</title>
          <desc id="sankey-desc">
            {money(layout.totalIn)} in from {incoming.length} sources,
            {money(layout.totalOut)} out across {outgoing.length} categories.
            The same figures are listed in the breakdown below this chart.
          </desc>

          <defs>
            <clipPath id={clipInId}>
              <rect
                class="sankey-clip sankey-clip-in"
                x="0"
                y="0"
                width={splitX}
                height={layout.contentHeight}
              />
            </clipPath>
            <clipPath id={clipOutId}>
              <rect
                class="sankey-clip sankey-clip-out"
                x={splitX}
                y="0"
                width={INNER_W - splitX}
                height={layout.contentHeight}
              />
            </clipPath>
          </defs>

          <g transform={`translate(${PAD_X}, 0)`} aria-hidden="true">
            <g clip-path={`url(#${clipInId})`}>
              {#each inLinks as link (link.id)}
                <path
                  class="sankey-ribbon"
                  d={link.path}
                  fill="none"
                  stroke={link.color}
                  stroke-width={link.width}
                />
              {/each}
            </g>

            <g clip-path={`url(#${clipOutId})`}>
              {#each outLinks as link (link.id)}
                <path
                  class="sankey-ribbon"
                  d={link.path}
                  fill="none"
                  stroke={link.color}
                  stroke-width={link.width}
                />
              {/each}
            </g>

            {#each layout.nodes as node (node.id)}
              <rect
                class={`sankey-node sankey-node-${node.column}`}
                x={node.x}
                y={node.y}
                width={node.width}
                height={node.height}
                fill={node.color}
                rx="3"
                stroke-dasharray={node.synthetic ? '3 2' : undefined}
                stroke={node.synthetic ? 'var(--color-on-surface-variant)' : undefined}
                stroke-width={node.synthetic ? 1 : undefined}
              />
            {/each}
          </g>

          <g aria-hidden="true" style="font-size: 12px; font-family: var(--font-sans)">
            <g class="sankey-labels sankey-labels-in">
              {#each layout.nodes.filter((n) => n.column === 'in') as node (node.id)}
                {#if Math.abs(node.labelY - node.centerY) > 0.5}
                  <line
                    x1={PAD_X - 2}
                    y1={node.centerY}
                    x2={PAD_X - 10}
                    y2={node.labelY}
                    stroke="var(--color-outline-variant)"
                    stroke-width="1"
                  />
                {/if}
                <text
                  x={PAD_X - 10}
                  y={node.labelY}
                  text-anchor="end"
                  dominant-baseline="middle"
                  fill="var(--color-on-surface)"
                >
                  <tspan font-weight="500" font-style={node.synthetic ? 'italic' : undefined}>{node.label}</tspan>
                  <tspan x={PAD_X - 10} dy={SECOND_LINE_DY} fill="var(--color-on-surface-variant)">
                    {money(node.value)} ({pct(node.value)})
                  </tspan>
                </text>
              {/each}
            </g>

            <g class="sankey-labels sankey-labels-out">
              {#each layout.nodes.filter((n) => n.column === 'out') as node (node.id)}
                {#if Math.abs(node.labelY - node.centerY) > 0.5}
                  <line
                    x1={WIDTH - PAD_X + 2}
                    y1={node.centerY}
                    x2={WIDTH - PAD_X + 10}
                    y2={node.labelY}
                    stroke="var(--color-outline-variant)"
                    stroke-width="1"
                  />
                {/if}
                <text x={WIDTH - PAD_X + 10} y={node.labelY} dominant-baseline="middle" fill="var(--color-on-surface)">
                  <tspan font-weight="500" font-style={node.synthetic ? 'italic' : undefined}>{node.label}</tspan>
                  <tspan x={WIDTH - PAD_X + 10} dy={SECOND_LINE_DY} fill="var(--color-on-surface-variant)">
                    {money(node.value)} ({pct(node.value)})
                  </tspan>
                </text>
              {/each}
            </g>
          </g>
        </svg>
      </div>
    {/key}
  </Card>
{/if}

<style>
  .sankey-ribbon {
    opacity: 0.38;
    transition: opacity var(--dur-fast-effects) var(--ease-fast-effects);
  }
  .sankey-ribbon:hover {
    opacity: 0.56;
  }

  /* Left-to-right flow sweep via SVG clipPath rects */
  .sankey-clip {
    transform-box: fill-box;
    transform-origin: left center;
    transform: scaleX(0);
    transition: transform var(--dur-viz-enter) var(--ease-viz-enter);
  }
  .sankey-clip-in {
    transition-delay: 80ms;
  }
  .sankey-clip-out {
    transition-delay: 280ms;
  }
  .sankey-stage.is-shown .sankey-clip {
    transform: scaleX(1);
  }

  /* Staged pillar bar rise */
  .sankey-node {
    transform-box: fill-box;
    transform-origin: center;
    transform: scaleY(0.15);
    opacity: 0;
    transition:
      transform var(--dur-viz-bar) var(--ease-viz-enter),
      opacity var(--dur-default-effects) var(--ease-default-effects);
  }
  .sankey-node-in {
    transition-delay: 0ms;
  }
  .sankey-node-total {
    transition-delay: 210ms;
  }
  .sankey-node-out {
    transition-delay: 400ms;
  }
  .sankey-stage.is-shown .sankey-node {
    transform: scaleY(1);
    opacity: 1;
  }

  /* Labels settle calmly alongside their columns */
  .sankey-labels {
    opacity: 0;
    transition: opacity var(--dur-default-effects) var(--ease-default-effects);
  }
  .sankey-labels-in {
    transition-delay: 40ms;
  }
  .sankey-labels-out {
    transition-delay: 440ms;
  }
  .sankey-stage.is-shown .sankey-labels {
    opacity: 1;
  }

  @media (prefers-reduced-motion: reduce) {
    .sankey-clip,
    .sankey-node,
    .sankey-labels {
      transition: none !important;
      transform: none !important;
      opacity: 1 !important;
    }
  }
</style>
