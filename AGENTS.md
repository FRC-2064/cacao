# Cacao Agent Guidelines (`AGENTS.md`)

> **UI Design System (Mandatory):**
> Before creating or editing any UI in Cacao, read [`node_modules/@frc2064/ui/AGENTS.md`](node_modules/@frc2064/ui/AGENTS.md) and [`node_modules/@frc2064/ui/DESIGN.md`](node_modules/@frc2064/ui/DESIGN.md) completely and follow every rule without exception.

---

## Key Rules Summary (`@frc2064/ui`)

- **Borderless tonal layering:** Zero `1px` borders or `box-shadow` on cards, list rows, headers, or bottom navigation bars. Use tonal surfaces (`Card`, `SegmentedList`, `SegmentedRow`, `DataGrid`, `MetricTile`, `Banner`, `StatusPill`, `Avatar`).
- **One responsive markup block per list:** Use `@frc2064/ui` `DataGrid` or `SegmentedList` — never raw `<table>` elements or duplicated `md:hidden` + `hidden md:block` loops.
- **Typography:** Calm sentence-case **Google Sans Flex** (`.type-display`, `.type-headline`, `.type-title`, `.type-body`, `.type-label`) with `.type-num` on all numbers. Never use Roboto, ALL-CAPS eyebrows, or italic display headings.
- **Both themes:** Always use `var(--color-*)` role tokens so Dark (`#131314`) and Light (`#F3F6FA`) themes stay legible with zero hardcoded colors.
- **Panther Red discipline:** Reserve `#CD2030` strictly for the 2064 crest/wordmark lockup.

---

## Cacao-Specific Architecture Notes

- **Convex wire projections & privacy contract:** Every client interface in `src/lib/types.ts` models an explicit allowlisted wire projection returned by Convex queries (never raw stored documents). `src/lib/types.contract.test.ts` type-checks every projection against `src/lib/types.ts` and the finance modules (`src/lib/finance/ledger.ts`, `src/lib/finance/balances.ts`). Keep `convex/schema.ts`, `convex/validators.ts`, and `src/lib/types.ts` in lockstep.
- **No person IDs on public queries:** Never expose internal user/person IDs or adult contact details on public projections; handle optional `*Name` fields gracefully when unauthenticated or in viewer mode.
- **Viewer-mode gating:** Read access is public for team finances, grants, sponsors, team info, and wishlist, while edits require an approved role (`student` or `admin`). Disable write controls when `cacao.currentUser.role === 'viewer'` and never bypass server-side Convex guards.
- **UI dependency** — Cacao installs `@frc2064/ui` from the GitHub release archive pinned in `package.json` and `package-lock.json`.

---

## Verification Commands

Always run before delivering changes:

```bash
npm run check          # SvelteKit sync + svelte-check (includes types.contract.test.ts)
npm run check:convex   # Typecheck Convex backend functions (when touching convex/)
npm test               # Run Vitest unit & store tests
npm run build          # Production Vite/SvelteKit build
```
