# web: Vite + React static SPA (deployed to DeWEB)

```
pnpm --filter @coin-op/web dev         # local dev server
pnpm --filter @coin-op/web build       # static build -> web/dist (relative base, hash routes)
pnpm --filter @coin-op/web test        # vitest: replay codec, round-trip, DEMO cabinet, die layout, i18n
pnpm --filter @coin-op/web typecheck
pnpm --filter @coin-op/web gen:demo    # regenerate src/cabinets/demo-dot.json (MOCK/DEMO cabinet)
npx tsx web/scripts/verify-live.ts 8   # the Proof page's live mainnet check, from the CLI (read-only)
```

## Layout
- `src/engine/`: framework-free logic. CAB-1 IO (`cab1.ts`), cabinet defs (`cabinet.ts`), the simulator round
  (`machine.ts`), replay codec (`replay.ts`), fixed-timestep loop, input latch, SFX synth, play session, die-shot
  layout and drawing, frame drawing, live mainnet verify (`verify.ts`, lazy-loaded).
- `src/lib/`: i18n dictionary (EN/中文), hash router, DOM helpers, React hooks that bind the engine.
- `src/ui/`: thin pages and components. All CSS is in `src/ui/styles.css`; colours and spacing are tokens on `:root`.
- `src/config/deployments.ts`: real mainnet addresses and txs (listed in docs/DEPLOYMENTS.md).
- `src/cabinets/*.json`: cabinet definitions, bundled at build time.

The simulator is imported from `sim/src` source through the `@coin-op/sim` alias (vite.config.ts, tsconfig.json).

## Adding a real cabinet
Drop `src/cabinets/<id>.json` with:
`{ id, name: {en, zh}, blurb?, netlistHex (or netlist), nIn: 21, nOut: 86, tickHz, maxTicks, palette: {on, off, glow}, controls: {left?, right?, a?, b?: {en, zh}}, onchain?: {processor, circuitId, tx?} }`.
A compiler fixture (`netlist`, `nIn`, `nOut`, ...) merged with that metadata also works. Files that fail CAB-1
validation are listed in the lobby instead of breaking the app. Set `demo: true` only for test circuits: the UI then
labels the cabinet DEMO · MOCK everywhere.
