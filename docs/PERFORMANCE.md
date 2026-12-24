# ProjectSheet — Performance Benchmarks (P4.07)

> Status: Automated Node/engine/SQLite benchmarks recorded; live Chrome DevTools browser profiling pending manual check.
> Fixture: `"Performance Test — 500 Rows"` — **500 rows** (85 parents, 415 leaves), **12 columns**, **600 FS dependencies** (incl. lags/leads, zero cycles, zero warnings), **4 hierarchy levels** (depths 0–3), 2 enabled conditional rules, 2 saved filters.
> Related: [ARCHITECTURE §10.2 & §17](./ARCHITECTURE.md#17-performance--responsive-strategy) · [PRD G5, NFR-1, NFR-3, AC-NFR-02](./PRD.md#6-non-functional-requirements) · [SCHEDULING_ENGINE §12 (`I-02`)](./SCHEDULING_ENGINE.md#12-required-vitest-test-matrix)

---

## 1. Environment & Methodology

| Field | Value |
|---|---|
| Measured at | `2026-12-24T10:37:55.642Z` |
| OS / Platform | `win32 10.0.26300 (x64)` |
| CPU | `13th Gen Intel(R) Core(TM) i5-13420H` (12 logical cores) |
| Memory | `15.7 GB` |
| Runtime | Node.js `v22.15.0` · npm `10.9.2` |
| Seed reference date | `2026-12-24` |
| Timing method | `performance.now()` after warm-up iterations (pure functions: 25–40 measured runs, 5 warm-ups; SQLite `:memory:`: 10–20 measured runs, 2–3 warm-ups) |

### Commands Executed

```bash
# 1. Seed / idempotently replace the 500-row sheet in ./data/smartsheet.db
npm run db:seed:large

# 2. Engine I-02 benchmark + unit/integration suite
npm run test

# 3. Full benchmark pass (scratch script run via tsx)
npx tsx --conditions=react-server <artifact-scratch>/bench-p407.ts
```

---

## 2. Measured Results vs. `ARCHITECTURE §17` Budgets

### 2.1 Engine, Pure Domain Core & SQLite (Actual Measurements)

| Metric | Iterations (warm-up) | Min (ms) | Median (ms) | p95 (ms) | Max (ms) | Budget | Status |
|---|---:|---:|---:|---:|---:|---|---|
| Engine `recalculate` (`I-02`, 500 rows / 600 deps) | 40 (5) | 3.68 | **6.71** | 11.38 | 12.29 | < 50 ms local (< 250 ms CI) | Pass |
| `applyOpsAndRecalculate` — single non-schedule cell edit | 30 (5) | 4.56 | **7.21** | 9.36 | 10.61 | < 50 ms (client optimistic path) | Pass |
| `applyOpsAndRecalculate` — cascading start-date edit (`2026-12-16 → 2026-12-08`) | 25 (5) | 2.71 | **5.47** | 7.23 | 7.45 | < 50 ms (client optimistic path) | Pass |
| `computeSheetCriticalPath` (500 rows / 600 deps) | 40 (5) | 0.91 | **2.29** | 4.36 | 4.44 | On-demand memoized | — |
| `getVisibleRows` — default (unfiltered, unsorted) | 40 (5) | 0.25 | **0.57** | 1.00 | 1.13 | — | — |
| `getVisibleRows` — filtered (2 conditions) | 40 (5) | 0.37 | **1.28** | 1.83 | 2.37 | — | — |
| `getVisibleRows` — sorted (`End Date ASC`) | 40 (5) | 0.62 | **1.11** | 1.99 | 2.01 | — | — |
| `computeSheetFormatting` (2 enabled rules, 500 rows) | 40 (5) | 0.15 | **0.23** | 0.60 | 0.62 | — | — |
| `computeRowAlertsByRowId` (500 rows) | 40 (5) | 0.37 | **0.65** | 1.28 | 1.55 | — | — |
| `computeVisibleDependencyArrows` (35-row slice → **78** of 600 arrows) | 40 (5) | 0.30 | **0.73** | 1.85 | 2.08 | `O(V + E)` culled | — |
| SQLite (`:memory:`) `seedLargeSheet` (replace 500 rows / 600 deps) | 10 (2) | 109.95 | **125.53** | 149.80 | 149.80 | — | — |
| SQLite (`:memory:`) `loadBundle` (500 rows / 12 cols / 600 deps) | 20 (3) | 5.64 | **8.24** | 11.14 | 11.14 | — | — |
| SQLite (`:memory:`) `applySheetOps` — single-cell edit tx | 15 (3) | 9.91 | **14.60** | 17.02 | 17.02 | — | — |

### 2.2 On-Disk CLI Seeding (`npm run db:seed:large` → `./data/smartsheet.db`)

| Run | Action | Sheet ID | Rows / Cols / Deps | Elapsed (ms) |
|---|---|---|---|---:|
| Run 1 | Seeded (created) | `b3515f01-ca0b-4c9b-a47a-74e8dbed0b9b` | 500 / 12 / 600 | **103.2** |
| Run 2 | Replaced (idempotent) | `0e85b9d2-bc8b-47a2-8f77-63af8a7c2780` | 500 / 12 / 600 | **146.4** |

### 2.3 Browser-Only Metrics (Pending Manual Verification)

These metrics require a live production build profiled in Chrome DevTools. Leave blank until measured directly — do not estimate.

| Metric | Budget (`ARCHITECTURE §17`) | Measured | Notes |
|---|---|---|---|
| Scrolling Grid + Gantt (500 rows, max main-thread task) | No main-thread task > **50 ms** | _pending_ | Record in Chrome DevTools → Performance |
| Sheet initial load (production build, `"Performance Test — 500 Rows"`) | < **1.5 s** | _pending_ | Record in Chrome DevTools → Network / Performance |
| Visual row alignment (`AC-GANTT-01`) across Day/Week/Month/Quarter zoom | 0 px drift | _pending_ | Scroll top ↔ bottom in all 4 zoom levels |

---

## 3. Hot Spots Fixed in P4.07

1. **Engine `I-02` benchmark coverage** (`src/engine/recalculate.test.ts`): Added deterministic 500-row / 4-level / 600-dependency benchmark test with `< 50 ms` local / `< 250 ms` CI assertion and idempotence verification.
2. **`GridRow` `React.memo` stability** (`src/lib/sheet/formatting.ts`, `src/components/grid/grid-row.tsx`, `src/components/grid/grid-view.tsx`):
   - Shared `EMPTY_CELL_STYLES` map when a row has no cell-level formatting overrides.
   - Added structural `areResolvedRowFormattingsEqual` comparator in `GridRow`'s `memo(...)` so unrelated cell edits do not re-render unaffected formatted rows.
   - Stabilized `<SortableContext items={visibleRowIds}>` via a primitive `\0`-joined key memo so row ID array identity survives cell edits (React 19 hook-rule safe).
3. **Scroll & resize isolation** (`src/components/sheet/sheet-split-body.tsx`, `src/components/sheet/sheet-view.tsx`, `src/components/grid/grid-header.tsx`, `src/components/gantt/gantt-timescale.tsx`, `src/components/gantt/gantt-view.tsx`):
   - Moved `BodyScroller`, `useVirtualizer`, `ResizeObserver`, and `splitterPreview` state into `SheetSplitBody` so vertical scrolling never re-renders `SheetToolbar`, `ActiveFilterBar`, `BulkActionBar`, dialogs, or `RowDetailDrawer`.
   - Wrapped `GridHeader`, `GanttTimescale`, and `GanttBackground` (weekend bands + vertical gridlines) in `React.memo`.
4. **Unused TanStack Table row model** (`src/components/grid/grid-view.tsx`): Passed constant `EMPTY_VISIBLE_ROWS` to `useReactTable` because only `table.getHeaderGroups()` is used.
5. **Narrow store subscriptions & memo deps** (`src/components/sheet/sheet-view.tsx`, `src/lib/sheet/tree-ops.ts`):
   - Subscribed to `activeCell?.rowId ?? null` instead of full `activeCell` so horizontal arrow navigation avoids `SheetView`/`GanttView` re-renders.
   - Replaced two `useEffect`-based `setState` calls in `SheetView` with `useSyncExternalStore` (for local `today`) and `key={bundle.sheet.id}` on `SheetViewInner`.
   - Passed a single memoized `TreeIndex` into `canIndentRows`/`canOutdentRows`, and narrowed `visibleRows` / `rowFormattingByRowId` / `rowAlertsByRowId` memo deps so view-only `viewConfig` toggles skip recomputation.
6. **Dependency indexing & unfiltered traversal fast paths** (`src/lib/sheet/conditions.ts`, `src/lib/sheet/visible-rows.ts`, `src/lib/sheet/formatting.ts`):
   - Added `includeDependencies` option to `createConditionEvalContext` so non-`PREDECESSOR` filters/rules skip indexing 600 dependencies.
   - Added an unfiltered/unsorted fast path in `getVisibleRows` bypassing eval context and select-option maps.
7. **Linear-time batch helpers** (`src/lib/sheet/apply-ops.ts`, `src/lib/db/persist-bundle.ts`):
   - Built `TreeIndex` once in `rows.move`, updating `tree.parent` incrementally so sequential multi-move cycles are still caught with `CYCLE_HIERARCHY` in `O(N + K)`.
   - Converted `orderRowsParentsFirst` from an `O(N²)` `splice` loop to an `O(N)` BFS queue while preserving external-parent rows and throwing on cycles.

*(Already optimal and left unchanged: `computeVisibleDependencyArrows` in `gantt-dependency-geometry.ts` is `O(V + E)` with vertical-span culling; `computeRowAlertsByRowId` in `alerts.ts` is `O(N)` returning primitive `RowAlert` values; `applyOps`/`recalculateDocument` preserve structural sharing on untouched rows.)*

---

## 4. Manual Chrome DevTools Profiling Checklist

1. Ensure the 500-row sheet is seeded: `npm run db:seed:large`
2. Build and start in production mode: `npm run build && npm run start`
3. Open `http://127.0.0.1:3000` in Chrome and select **`Performance Test — 500 Rows`**.
4. **Initial Load (< 1.5 s):**
   - Open DevTools → **Performance** (and **Network** with cache disabled).
   - Hard-reload the sheet URL; record **LCP / load complete** time into §2.3 above.
5. **Scrolling Profile (no main-thread task > 50 ms):**
   - Open DevTools → **Performance** → click **Record**.
   - Scroll rapidly from row 1 to row 500 and back inside the Grid and Gantt split view (repeat with **Critical Path** ON).
   - Stop recording and verify no single main-thread task exceeds **50 ms**; record the max task duration in §2.3 above.
6. **Row Alignment (`AC-GANTT-01`) & Editing:**
   - Switch Gantt zoom through **Day / Week / Month / Quarter** and scroll to row 250 and row 500; confirm Grid and Gantt rows remain pixel-aligned.
   - Edit a leaf row's **Assigned To** cell and a Phase 1 leaf's **Start Date** cell; verify instant optimistic paint and clean `Saved` status.
7. Stop `npm run start` (`Ctrl+C`) when finished.
