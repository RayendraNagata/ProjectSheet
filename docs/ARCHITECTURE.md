# ProjectSheet — Architecture

> Status: **Locked for v1** · Last updated: 2026-12-23
> Related: [PRD](./PRD.md) · [DATA_MODEL](./DATA_MODEL.md) · [SCHEDULING_ENGINE](./SCHEDULING_ENGINE.md) · [ROADMAP](./ROADMAP.md)

---

## 1. Overview & Principles

ProjectSheet is a **single-user, local-first** Next.js application. The browser talks only to its own Next.js server, which owns one SQLite file. There is no auth, no cloud service, and no real-time collaboration layer.

| Principle | Consequence |
|---|---|
| **One shared domain core** | The same pure functions (`applyOps`, engine, conversions) run on client (optimistic) and server (authoritative) |
| **Whole-sheet recalculation** | Every committed batch recomputes the full sheet with the engine (cheap at ≤ 2,000 rows); no incremental dependency bookkeeping |
| **Operations, not CRUD calls** | All sheet edits are expressed as a typed `SheetOp[]` batch sent to one endpoint — enabling optimistic UI, atomic transactions, and undo/redo from the same primitive |
| **Stable IDs, derived numbers** | Rows are referenced by UUID everywhere; display row numbers are computed (§9) |
| **Fixed row height** | Makes virtualization and Grid ↔ Gantt alignment trivial and measurement-free (§10) |

```mermaid
flowchart LR
    subgraph Browser
        UI["React UI: Grid, Gantt, Kanban, Drawer"] --> Store["Zustand sheet store"]
        Store --> Core1["Domain core: applyOps + engine"]
        Store --> Queue["Sync queue (1 batch in flight)"]
    end
    subgraph NextServer["Next.js server (Node runtime)"]
        RH["Route Handlers /api/*"] --> Zod["Zod validation"]
        Zod --> Core2["Domain core: applyOps + engine"]
        Core2 --> Repo["Repositories (Drizzle)"]
        RSC["Server Components (initial load)"] --> Repo
    end
    Queue -->|"POST /api/sheets/:id/ops"| RH
    Repo --> DB[("SQLite ./data/smartsheet.db")]
```

---

## 2. Locked Tech Stack

| Concern | Choice | Notes |
|---|---|---|
| Runtime | Node.js ≥ 20 LTS | Required by Next.js and `better-sqlite3` prebuilt binaries |
| Package manager | npm | Lowest friction for `git clone` users; `package-lock.json` committed |
| Framework | Next.js (App Router, latest stable at Phase 1, ≥ 15) + React (≥ 19) | Route Handlers use `runtime = 'nodejs'` |
| Language | TypeScript (strict) | See `.agent/rules/project-rules.md` for compiler flags |
| Styling / UI | Tailwind CSS v4 + shadcn/ui (Radix) + `lucide-react` + `sonner` (toasts) | shadcn components live in `src/components/ui/` |
| Grid | `@tanstack/react-table` v8 (headless: column model, sizing, visibility, ordering) | Row model fed with pre-computed `visibleRows` (§13) |
| Virtualization | `@tanstack/react-virtual` v3 | One vertical virtualizer shared by Grid and Gantt |
| Drag & drop | `@dnd-kit/core` + `@dnd-kit/sortable` | Rows, column headers, Kanban cards, sidebar items. Gantt uses raw pointer events |
| Gantt | Custom SVG + CSS grid | No Gantt library |
| Client state | `zustand` | Per-sheet document store + UI store |
| Validation | `zod` | All request bodies, uploaded files, and query strings |
| DB | SQLite via `better-sqlite3` + `drizzle-orm` + `drizzle-kit` | `next.config.ts`: `serverExternalPackages: ['better-sqlite3']` |
| Ordering | `fractional-indexing` | [DATA_MODEL §6](./DATA_MODEL.md#6-ordering--fractional-indexing) |
| Import/Export | `papaparse` (CSV), `exceljs` (XLSX, outline levels + indents + widths) | Server-side only |
| Markdown | `react-markdown` (no raw HTML) | Row notes |
| Date formatting (UI only) | `date-fns` | **Never** imported by `src/engine/` |
| Tests | `vitest` + `@vitest/coverage-v8` | Engine tests mandatory |
| Tooling | ESLint (`eslint-config-next` + `typescript-eslint`), Prettier + `prettier-plugin-tailwindcss`, `tsx` for scripts | |

---

## 3. Folder Structure

```
projectsheet/
├── .agent/
│   ├── rules/project-rules.md
│   └── workflows/next-task.md
├── data/                         # SQLite lives here (gitignored except .gitkeep)
├── docs/                         # PRD, ARCHITECTURE, DATA_MODEL, SCHEDULING_ENGINE, ROADMAP
├── drizzle/                      # generated SQL migrations (committed)
├── public/
├── scripts/
│   ├── db-migrate.ts             # npm run db:migrate
│   ├── db-seed.ts                # npm run db:seed (seeds only if empty)
│   ├── db-reset.ts               # npm run db:reset (delete file → migrate → seed)
│   └── seed-large.ts             # npm run db:seed:large (500-row performance sheet)
├── src/
│   ├── app/
│   │   ├── layout.tsx            # AppShell; loads workspace tree (RSC)
│   │   ├── page.tsx              # redirect to first sheet or empty state
│   │   ├── globals.css
│   │   ├── sheets/[sheetId]/page.tsx     # RSC: loads SheetBundle → <SheetView/>
│   │   ├── sheets/[sheetId]/loading.tsx
│   │   └── api/                  # Route Handlers (§7.1)
│   ├── components/
│   │   ├── ui/                   # shadcn/ui generated components
│   │   ├── layout/               # app-shell.tsx, sidebar/ (workspace-tree, new-sheet-dialog, duplicate-sheet-dialog)
│   │   ├── sheet/                # sheet-view.tsx, sheet-toolbar.tsx, view-switcher.tsx,
│   │   │                         # sheet-settings-dialog.tsx, column-mapping-form.tsx, layout-constants.ts
│   │   ├── grid/                 # grid-view.tsx, grid-header.tsx, grid-row.tsx, column-menu.tsx,
│   │   │                         # use-grid-keyboard.ts, cells/<type>-cell.tsx (renderer + editor per type)
│   │   ├── gantt/                # gantt-view.tsx, gantt-timescale.tsx, gantt-bars.tsx,
│   │   │                         # gantt-dependencies.tsx, gantt-today-line.tsx, use-gantt-drag.ts, timeline.ts
│   │   ├── kanban/               # kanban-view.tsx, kanban-lane.tsx, kanban-card.tsx
│   │   ├── drawer/               # row-detail-drawer.tsx, notes-editor.tsx, links-editor.tsx, dependencies-editor.tsx
│   │   ├── filters/              # filter-builder.tsx, saved-filter-menu.tsx
│   │   ├── formatting/           # conditional-rules-dialog.tsx
│   │   └── import-export/        # import-wizard.tsx, export-menu.tsx
│   ├── engine/                   # PURE scheduling & rollup engine (see SCHEDULING_ENGINE.md)
│   ├── lib/
│   │   ├── api/                  # errors.ts (AppError, ErrorCode), http.ts (json/error helpers), client.ts (fetch wrapper)
│   │   ├── db/                   # client.ts (getDb), schema.ts, seed.ts, repositories/*.ts  — server-only
│   │   ├── sheet/                # PURE domain core (no DB / React / Next)
│   │   │   ├── types.ts          # domain types (DATA_MODEL §3)
│   │   │   ├── ops.ts            # SheetOp union + snapshots
│   │   │   ├── apply-ops.ts      # applyOps / applyOpsAndRecalculate
│   │   │   ├── engine-adapter.ts # SheetDocument + ColumnMapping ⇄ engine
│   │   │   ├── inverse-ops.ts    # buildInverse for undo
│   │   │   ├── diff.ts           # diffDocuments / applyPatch
│   │   │   ├── tree-ops.ts       # indent / outdent / insert / drop-target → rows.move ops
│   │   │   ├── cell-values.ts    # parse / format / validate per column type
│   │   │   ├── type-conversion.ts
│   │   │   ├── column-mapping.ts # validation, feature availability, read-only cells
│   │   │   ├── visible-rows.ts   # collapse + filter + search + sibling sort → VisibleRow[]
│   │   │   ├── conditions.ts     # Condition types + evaluation
│   │   │   ├── formatting.ts     # conditional rule resolution
│   │   │   └── alerts.ts         # overdue / due-soon / complete
│   │   ├── templates/            # index.ts, blank.ts, project-plan-gantt.ts, simple-task-tracker.ts,
│   │   │                         # kanban-board.ts, demo-project.ts
│   │   ├── import-export/        # csv.ts, xlsx.ts, import-commit.ts (server-only)
│   │   ├── validation/           # ops-schema.ts, api-schemas.ts (zod)
│   │   ├── fractional-index.ts
│   │   └── utils.ts              # cn()
│   └── store/
│       ├── sheet-store.ts        # confirmed doc + pending batches + derived doc
│       ├── sync-queue.ts         # sequential batch sender, retry, rollback
│       ├── undo-stack.ts
│       └── ui-store.ts           # selection, active cell, editing, drawer, ad-hoc filter
├── drizzle.config.ts
├── next.config.ts
├── vitest.config.ts
├── components.json               # shadcn config
├── docker-compose.yml            # optional (Phase 4)
├── Dockerfile                    # optional (Phase 4)
└── package.json
```

### 3.1 Module Boundaries (enforced by ESLint `no-restricted-imports`)

| Module | May import | Must NOT import |
|---|---|---|
| `src/engine/**` | only `src/engine/**` | anything else (incl. `date-fns`, `zod`) |
| `src/lib/sheet/**` | `src/engine`, `src/lib/fractional-index` | `react`, `next/*`, `src/lib/db`, `drizzle-orm`, `src/store` |
| `src/lib/db/**`, `src/lib/import-export/**` | anything server-side; starts with `import 'server-only'` | `react`, `src/store`, `src/components` |
| `src/components/**`, `src/store/**` | `src/lib/sheet`, `src/engine`, `src/lib/api/client`, `src/components/ui` | `src/lib/db`, `src/lib/import-export` |
| `src/app/api/**` | `src/lib/**` | `src/store`, `src/components` |

### 3.2 npm Scripts (canonical names used across all docs)

| Script | Command / purpose |
|---|---|
| `dev` | `next dev -H 127.0.0.1` |
| `build` / `start` | `next build` / `next start -H 127.0.0.1` |
| `typecheck` | `tsc --noEmit` |
| `lint` | `eslint .` |
| `format` | `prettier --write .` |
| `test` / `test:watch` / `test:coverage` | `vitest run` / `vitest` / `vitest run --coverage` |
| `check` | `npm run typecheck && npm run lint && npm run test` |
| `db:generate` | `drizzle-kit generate` (after editing `schema.ts`) |
| `db:migrate` | `tsx scripts/db-migrate.ts` (also runs automatically on first DB access) |
| `db:seed` | `tsx scripts/db-seed.ts` |
| `db:seed:large` | `tsx scripts/seed-large.ts` |
| `db:reset` | `tsx scripts/db-reset.ts` |
| `db:studio` | `drizzle-kit studio` |

**One-command setup:** `npm install && npm run dev` — migrations and demo seed run automatically on the first request.

---

## 4. Column Mapping Design

Columns are user-defined, so semantic features locate their data through `view_configs` ([DATA_MODEL §7](./DATA_MODEL.md#7-column-mapping-view_configs)). `src/lib/sheet/engine-adapter.ts` and `column-mapping.ts` are the **only** places that read mapping slots to interpret cells.

```mermaid
flowchart LR
    Cols["columns (dynamic)"] --> Map["view_configs: ColumnMapping"]
    Map --> Adapter["engine-adapter.ts"]
    Rows["rows.cells JSON"] --> Adapter
    Adapter -->|"EngineRow[]"| Engine["src/engine recalculate()"]
    Engine -->|"ComputedRow map"| Adapter
    Adapter -->|"derived cells"| Rows
    Map --> Gantt["Gantt: start/end/duration/percent/status color"]
    Map --> Kanban["Kanban: kanbanGroupByColId + doneOptionIds"]
    Map --> Alerts["Alerts: end + percent/status"]
    Map --> Grid["Grid: primary column, read-only parent cells, predecessor text"]
```

### 4.1 Adapter Contract

```ts
toEngineInput(doc: SheetDocument): EngineInput
recalculateDocument(doc: SheetDocument): EngineOutcome<{ doc: SheetDocument; result: EngineResult; warnings: EngineWarning[] }>
getFeatureAvailability(doc: SheetDocument): { gantt: boolean; kanban: boolean; statusRollup: boolean; criticalPath: boolean }
getReadOnlyColumnIds(rowId: Id, doc: SheetDocument, result: EngineResult): ReadonlySet<Id>
```

- **Reading:** `start` = `cells[startDateColId]`, `end` = `cells[endDateColId]`, `duration` = `cells[durationColId]` (or `null` when unmapped — the engine derives it from start/end), `percentComplete` = `cells[percentCompleteColId]` clamped to [0, 100], `statusOptionId` = `cells[statusColId]`. Unmapped slots → `null`.
- **Options:** `calendar = { enabled: sheet.workingDaysEnabled, workingWeekdays: sheet.workingWeekdays }`; `autoSchedule = sheet.autoScheduleEnabled && startDateColId && endDateColId`; `statusRollup` is non-null only if `sheet.autoStatusRollupEnabled` and `statusColId` + three status option IDs are set.
- **Writing:** for each `changedRowIds`, computed values are written to their mapped columns only; `null` deletes the key. Row object identity is preserved for unchanged rows (structural sharing keeps `React.memo` effective).
- **Read-only cells:** for a parent row → start, end, duration, % complete, predecessor (parents cannot be successors) and status when Auto-Status Rollup is active. Enforced in the UI (cells render locked) **and** in `applyOps` (`READ_ONLY_CELL`).
- **Feature gating:** Gantt needs start + end mapped; Kanban needs `kanbanGroupByColId`; the view switcher shows a "Map columns to enable" CTA opening the Column Mapping tab of `sheet-settings-dialog.tsx`.
- **Templates** declare mappings by template column key; keys are resolved to new UUIDs when a sheet is created.

---

## 5. Client State & Optimistic Updates

### 5.1 Stores

| Store | Contents | Persisted? |
|---|---|---|
| `sheet-store.ts` | `confirmed: SheetBundle` (server-acknowledged, incl. `version`), `pending: PendingBatch[]`, derived `doc` + `result: EngineResult`, `saveState: 'idle' \| 'saving' \| 'error'` | via ops only |
| `undo-stack.ts` | `past: Command[]`, `future: Command[]` (cap 100) | no (memory only) |
| `ui-store.ts` | active cell, selection (rows/cells), editing state, open drawer row, ad-hoc filter/search, Gantt horizontal scroll | no |

### 5.2 Rebase Model

```
doc = pending.reduce((d, batch) => applyOpsAndRecalculate(d, batch.ops).doc, confirmed)
```

```mermaid
sequenceDiagram
    participant U as User
    participant S as sheet-store
    participant Q as sync-queue
    participant API as POST /api/sheets/:id/ops
    U->>S: dispatch(Command)
    S->>S: applyOpsAndRecalculate locally (validate)
    alt local validation fails
        S-->>U: toast error, nothing sent
    else ok
        S->>S: push pending batch, push undo, re-derive doc (instant paint)
        S->>Q: enqueue
        Q->>API: { baseVersion, clientBatchId, ops }
        alt 200
            API-->>Q: { version, patch, warnings }
            Q->>S: confirmed = applyPatch(confirmed, patch); drop batch
        else 422 domain error
            Q->>S: drop batch + its undo entry, toast message (rollback)
        else 409 VERSION_CONFLICT
            Q->>S: refetch GET /api/sheets/:id, clear pending + undo, toast
        else network / 5xx
            Q->>Q: retry 1s, 2s, 4s then drop all pending (rollback) + toast
        end
    end
```

- **One batch in flight**; commands dispatched in the same tick are coalesced into one batch. Cell edits are sent on **commit** (Enter / Tab / blur), never per keystroke; column resize on pointer-up; notes on blur.
- Toolbar shows **Saving… / Saved / Couldn't save**; `beforeunload` warns while `pending` is non-empty.
- Because client and server run identical code, the server patch normally equals the optimistic result; the patch is still applied to stay authoritative.
- Ephemeral interactions (Gantt drag preview, column resize preview) use local component state and dispatch a single command on release.

---

## 6. Undo / Redo

- `Command = { id: string; label: string; ops: SheetOp[]; inverse: SheetOp[] }`.
- `inverse` is built by `buildInverse(before, after, ops)` in `src/lib/sheet/inverse-ops.ts` (pure, unit-tested) **at dispatch time** from the local pre-/post-state.
- **Undo** (`Ctrl/Cmd+Z`): pop `past`, dispatch `inverse` (not recorded), push to `future`. **Redo** (`Ctrl/Cmd+Y` or `Ctrl/Cmd+Shift+Z`): pop `future`, dispatch `ops`, push to `past`. A new command clears `future`.
- Inverses restore **user inputs**; derived values (rollups, auto-scheduled dates) are recomputed by the engine, which is deterministic.

| Op | Inverse |
|---|---|
| `cell.set` (non-schedule column) | `cell.set` with previous value |
| `cell.set` on mapped start/end/duration, `row.setSchedule` | `row.setSchedule` with the previous `{start, end, duration}` (lag adjustment is symmetric — [SCHEDULING_ENGINE §6.4](./SCHEDULING_ENGINE.md#64-manual-moves-of-dependency-driven-rows-lag-adjustts)) |
| `rows.insert` | `rows.delete` of inserted IDs |
| `rows.delete` | `rows.insert` with full subtree snapshots (parents first) + every dependency touching them |
| `rows.move` | `rows.move` with previous `parentId` / `position` |
| `row.update` | `row.update` with previous fields |
| `column.insert` | `column.delete` |
| `column.update` | `column.update` with previous fields |
| `column.changeType` | `column.changeType` back, carrying original `values` (and `dependencies` when PREDECESSOR is involved) |
| `column.delete` | `column.insert` with snapshot + `values`, then `viewConfig.update` restoring mapping slots |
| `dependencies.set` | `dependencies.set` with previous predecessors |
| `sheet.updateSettings` | previous settings **plus** `row.setSchedule` for every row whose schedule the change altered (e.g. enabling Auto-Schedule) |
| `viewConfig.update` (mapping fields) | previous mapping values |

**Not undoable** (confirmed via dialogs instead): view-state changes (`activeView`, `ganttZoom`, `showCriticalPath`, `showAlerts`, `gridPaneWidth`, `activeSavedFilterId`, Kanban toggles), folder/sheet create/rename/move/delete, duplicate, import, saved filter and conditional rule CRUD. Conditional rules/filter conditions removed because a column was deleted are not restored by undo (documented limitation).

The stack is cleared on sheet switch, page reload, and `VERSION_CONFLICT`.

---

## 7. API Layer

**Decision:** Next.js **Route Handlers** (not Server Actions) for all mutations. Reasons: explicit JSON contracts validated with Zod, file upload/download for import/export, precise control over the sequential sync queue and HTTP status codes (409/422), and straightforward integration testing. Initial page data is loaded by **Server Components** calling repositories directly (no extra fetch). Every handler declares `export const runtime = 'nodejs'` and `export const dynamic = 'force-dynamic'`.

### 7.1 Routes

| Method | Path | Body / Query | Response |
|---|---|---|---|
| `GET` | `/api/health` | — | `{ ok: true, schemaVersion }` (Docker healthcheck) |
| `POST` | `/api/folders` | `{ name }` | `Folder` |
| `PATCH` | `/api/folders/[folderId]` | `{ name?, position? }` | `Folder` |
| `DELETE` | `/api/folders/[folderId]` | — | `204` (deletes contained sheets) |
| `POST` | `/api/sheets` | `{ name, folderId: Id \| null, templateId: TemplateId }` | `{ sheetId }` |
| `GET` | `/api/sheets/[sheetId]` | — | `SheetBundle` |
| `PATCH` | `/api/sheets/[sheetId]` | `{ name?, folderId?, position? }` | `Sheet` |
| `DELETE` | `/api/sheets/[sheetId]` | — | `204` |
| `POST` | `/api/sheets/[sheetId]/duplicate` | `{ name, folderId, includeRows: boolean, newStartDate: IsoDate \| null }` | `{ sheetId }` |
| `POST` | `/api/sheets/[sheetId]/ops` | `OpsRequest` (§7.2) | `OpsResponse` |
| `GET` | `/api/sheets/[sheetId]/export` | `?format=csv\|xlsx` | file download |
| `GET`/`POST` | `/api/sheets/[sheetId]/filters` | `{ name, definition }` | `SavedFilter[]` / `SavedFilter` |
| `PATCH`/`DELETE` | `/api/sheets/[sheetId]/filters/[filterId]` | `{ name?, definition?, position? }` | `SavedFilter` / `204` |
| `GET`/`POST` | `/api/sheets/[sheetId]/rules` | `{ condition, target, targetColumnId, style, enabled }` | `ConditionalRule[]` / `ConditionalRule` |
| `PATCH`/`DELETE` | `/api/sheets/[sheetId]/rules/[ruleId]` | partial rule incl. `position` | `ConditionalRule` / `204` |
| `POST` | `/api/import/parse` | `multipart/form-data` file (CSV/XLSX ≤ 10 MB) | `ParsedTable` |
| `POST` | `/api/import/commit` | `ImportCommitRequest` | `{ sheetId, warnings }` |

`SheetBundle = SheetDocument & { savedFilters: SavedFilter[]; conditionalRules: ConditionalRule[] }` ([DATA_MODEL §3](./DATA_MODEL.md#3-domain-types-srclibsheettypests), [§9](./DATA_MODEL.md#9-filters--conditional-formatting-types-srclibsheetconditionsts)). After folder/sheet mutations the client calls `router.refresh()` so the RSC sidebar tree re-renders.

### 7.2 Ops Endpoint

```ts
interface OpsRequest { baseVersion: number; clientBatchId: string; ops: SheetOp[] }   // 1–1000 ops, body ≤ 2 MB
interface OpsResponse { version: number; patch: SheetPatch; warnings: ApiWarning[] }

interface EntityChanges<T> { upserted: T[]; deleted: Id[] }
interface SheetPatch {
  sheet?: Sheet;
  viewConfig?: ViewConfig;
  columns?: EntityChanges<Column>;
  rows?: EntityChanges<Row>;
  dependencies?: EntityChanges<Dependency>;
  savedFilters?: EntityChanges<SavedFilter>;
  conditionalRules?: EntityChanges<ConditionalRule>;
}
```

**Server pipeline** (all inside one synchronous `better-sqlite3` transaction):

1. Zod-validate the body (`src/lib/validation/ops-schema.ts`) → `400 VALIDATION_ERROR`.
2. Load `SheetDocument` via `sheet-repo.ts` → `404 NOT_FOUND`.
3. `baseVersion !== sheet.version` → `409 VERSION_CONFLICT`.
4. `applyOpsAndRecalculate(doc, ops)` (pure) → `422` with domain error code on failure.
5. `diffDocuments(before, after)` → `SheetPatch`; apply cleanup side effects (rules/filters referencing deleted columns).
6. Persist patch, `version += 1`, update `updated_at`.
7. Commit and return `OpsResponse`.

### 7.3 `SheetOp` (`src/lib/sheet/ops.ts`)

```ts
type RowSnapshot = Pick<Row, 'id' | 'parentId' | 'position' | 'cells' | 'notes' | 'links' | 'collapsed'>;
type ColumnSnapshot = Pick<Column, 'id' | 'name' | 'type' | 'config' | 'position' | 'width' | 'hidden'>;
type DependencySnapshot = Pick<Dependency, 'id' | 'predecessorRowId' | 'successorRowId' | 'lagDays'>;

export type SheetOp =
  | { type: 'cell.set'; rowId: Id; columnId: Id; value: CellValue | null }
  | { type: 'row.setSchedule'; rowId: Id; start: IsoDate | null; end: IsoDate | null; duration: number | null }
  | { type: 'rows.insert'; rows: RowSnapshot[]; dependencies: DependencySnapshot[] }
  | { type: 'rows.delete'; rowIds: Id[] }
  | { type: 'rows.move'; moves: { rowId: Id; parentId: Id | null; position: string }[] }
  | { type: 'row.update'; rowId: Id; patch: Partial<Pick<Row, 'notes' | 'links' | 'collapsed'>> }
  | { type: 'column.insert'; column: ColumnSnapshot; values?: Record<Id, CellValue> }
  | { type: 'column.update'; columnId: Id; patch: Partial<Pick<ColumnSnapshot, 'name' | 'position' | 'width' | 'hidden' | 'config'>> }
  | { type: 'column.changeType'; columnId: Id; toType: ColumnType; config: ColumnConfig;
      values?: Record<Id, CellValue>; dependencies?: DependencySnapshot[] }
  | { type: 'column.delete'; columnId: Id }
  | { type: 'dependencies.set'; successorRowId: Id; predecessors: { predecessorRowId: Id; lagDays: number }[] }
  | { type: 'sheet.updateSettings'; patch: Partial<SheetSettings> }
  | { type: 'viewConfig.update'; patch: Partial<Omit<ViewConfig, 'sheetId' | 'updatedAt'>> };
```

Op semantics enforced by `applyOps`:

| Op | Semantics / implicit effects |
|---|---|
| `cell.set` | Validates value per column type ([DATA_MODEL §5](./DATA_MODEL.md#5-cell-value-formats-rowscells)); rejects parent read-only cells (`READ_ONLY_CELL`) and the `PREDECESSOR` column (`INVALID_CELL_VALUE` — use `dependencies.set`). On a leaf's mapped start/end/duration it runs `syncScheduleFields`; a start change on a dependency-driven row applies lag adjustment |
| `row.setSchedule` | Gantt drags; triple must satisfy `isScheduleConsistent`; start change applies lag adjustment |
| `rows.insert` | Parents must precede children in the array; IDs client-generated |
| `rows.delete` | Deletes each row's subtree and all touching dependencies |
| `rows.move` | Each move validated with `validateHierarchyMove`; subtree moves with its root |
| `column.insert` | Name uniqueness; only one `PREDECESSOR` column (`PREDECESSOR_COLUMN_EXISTS`) |
| `column.changeType` | Converts values ([DATA_MODEL §10](./DATA_MODEL.md#10-safe-column-type-conversion)) unless `values` supplied; clears incompatible mapping slots (`MAPPING_CLEARED` warning) |
| `column.delete` | Primary column → `PRIMARY_COLUMN_REQUIRED`; deleting the `PREDECESSOR` column **keeps** dependencies (they remain editable in Gantt and Drawer) |
| `dependencies.set` | Replaces the successor's full predecessor set after `validateDependencySet` |
| `viewConfig.update` | Mapping changes validated (`INVALID_COLUMN_MAPPING`) |

### 7.4 Error Envelope

```ts
// HTTP 4xx/5xx body
{ error: { code: ErrorCode; message: string; details?: unknown } }

type ErrorCode =
  | EngineErrorCode                    // SCHEDULING_ENGINE §2 (422)
  | 'VALIDATION_ERROR'                 // 400
  | 'NOT_FOUND'                        // 404
  | 'VERSION_CONFLICT'                 // 409
  | 'PAYLOAD_TOO_LARGE'                // 413
  | 'READ_ONLY_CELL' | 'INVALID_CELL_VALUE' | 'PRIMARY_COLUMN_REQUIRED'
  | 'DUPLICATE_COLUMN_NAME' | 'INVALID_COLUMN_MAPPING' | 'PREDECESSOR_COLUMN_EXISTS'
  | 'IMPORT_PARSE_FAILED'              // 422
  | 'INTERNAL_ERROR';                  // 500 (logged server-side, generic message to client)

interface ApiWarning {
  code: EngineWarningCode | 'MAPPING_CLEARED' | 'STATUS_ROLLUP_DISABLED' | 'VALUES_DROPPED' | 'RULES_REMOVED';
  message: string; rowId?: Id; columnId?: Id; count?: number;
}
```

`AppError` (`src/lib/api/errors.ts`) carries `code` + HTTP status; `http.ts` converts thrown `AppError`/`ZodError` into the envelope. Unknown errors are logged and returned as `INTERNAL_ERROR`.

---

## 8. Hierarchy Operations

All implemented as pure functions in `src/lib/sheet/tree-ops.ts` that return `SheetOp[]` (always `rows.move`, plus `row.update` to expand a collapsed new parent). Disabled while a filter, search, or sort is active.

| Action | Trigger | Rule |
|---|---|---|
| **Indent** | Toolbar, `Ctrl/Cmd+]` | Each top-most selected row becomes the **last child of its previous sibling**. No previous sibling → no-op (button disabled). A collapsed new parent is expanded |
| **Outdent** | Toolbar, `Ctrl/Cmd+[` | Row moves to its grandparent, positioned right after its former parent. Its **following siblings become its children** (appended after its existing children) so the visual order never changes (Smartsheet behavior). Processed bottom-up for multi-select |
| **Insert above / below** | Row menu, `Ctrl/Cmd+Enter` (below) | Same parent as the reference row; "below" means immediately after the reference row's whole subtree |
| **Duplicate row** | Row menu | Copies the row and its subtree as the next sibling; **dependencies are not copied** (avoids surprise rescheduling) |
| **Drag reorder** | Drag handle in row-number gutter | Drop line between rows A (above) and B (below); target depth chosen by pointer X, clamped to `[depth(B), depth(A) + 1]`; parent derived from depth; `validateHierarchyMove` rejects drops into own subtree. Dragging a parent moves its subtree (one row write) |
| **Expand / collapse** | Chevron in primary column; "Expand all / Collapse all" in toolbar | `row.update { collapsed }` (view-only effect, undoable as a cheap op) |

Selecting rows only selects top-most ones for structural actions (descendants move with their ancestor).

---

## 9. Stable `rowId` vs. Display Row Numbers

| Concern | Strategy |
|---|---|
| Storage | `dependencies.predecessor_row_id` / `successor_row_id` reference row UUIDs; FK cascade on delete |
| Display number | `TreeIndex.displayNumber` — 1-based pre-order index over the full tree (ignores collapse/filter/sort), recomputed on every recalculation |
| `PREDECESSOR` cell rendering | `formatPredecessorText(depsOf(successor), displayNumberOf)` → e.g. `"3FS, 5FS+2d"`; renumbering after moves is automatic because text is never stored |
| Editing | User types text → `parsePredecessorText(text, rowIdByDisplayNumber)` against the **current** tree → `dependencies.set` op. Parse errors stay in the editor with an inline message |
| Gantt connectors / Drawer | Produce `dependencies.set` directly from row IDs |
| Export | Text rendered with display numbers at export time; an `Outline Level` column preserves hierarchy |
| Import | Numbers resolved against the **source row order** after all rows are created |

---

## 10. Grid–Gantt Layout, Scroll Sync & Virtualization

### 10.1 Layout

```
┌──────────────────────── SheetToolbar ─────────────────────────┐
│ BodyScroller  (overflow-y: auto — the ONLY vertical scroller)  │
│ ┌─ sticky top ──────────────────┬─┬────────────────────────────┐│
│ │ GridHeader                    │ │ GanttTimescale             ││
│ ├───────────────────────────────┤S├────────────────────────────┤│
│ │ GridPane (overflow-x: hidden) │P│ GanttPane (overflow-x:     ││
│ │  virtual rows, absolutely     │L│  hidden) SVG bars/arrows   ││
│ │  positioned at i*ROW_HEIGHT   │I│  for the same virtual rows ││
│ │                               │T│                            ││
│ ├─ sticky bottom ───────────────┤ ├────────────────────────────┤│
│ │ GridHScrollbar (proxy)        │ │ GanttHScrollbar (proxy)    ││
│ └───────────────────────────────┴─┴────────────────────────────┘│
└────────────────────────────────────────────────────────────────┘
```

- **Vertical sync is structural, not scripted:** both panes live inside one vertical scroll container, so they can never drift. No `onScroll` mirroring.
- **Horizontal scroll per pane:** each pane wrapper is `overflow-x: hidden`; a thin sticky-bottom **proxy scrollbar** (`overflow-x: auto` with a spacer of the pane's content width) sets `paneWrapper.scrollLeft` and the matching header's `scrollLeft`. Horizontal wheel/trackpad (`deltaX`, or `Shift`+wheel) over a pane is forwarded to its proxy.
- **Splitter** between panes resizes `gridPaneWidth` (persisted via `viewConfig.update`, not undoable).
- **Sticky primary column:** row-number/checkbox gutter + primary column use `position: sticky; left: 0` inside the Grid pane. The primary column is always rendered first regardless of its `position`.

### 10.2 Virtualization

- Constants in `src/components/sheet/layout-constants.ts`: `ROW_HEIGHT = 36`, `HEADER_HEIGHT = 40`, `INDENT_PX = 20`, `OVERSCAN = 12`.
- One `useVirtualizer({ count: visibleRows.length, getScrollElement: () => bodyScroller, estimateSize: () => ROW_HEIGHT, overscan: OVERSCAN })`. Both panes render `getVirtualItems()`; the spacer height is `getTotalSize()`.
- **Fixed row height, no text wrapping** in the grid (ellipsis + tooltip; long text edited in the Drawer). No DOM measurement ⇒ pixel-perfect alignment.
- Columns are **not** virtualized (assumption: ≤ ~40 columns per sheet).
- Row components are `React.memo`'d on row object identity; structural sharing in `applyOps` keeps unchanged rows referentially stable.
- The Grid-only view uses the same `BodyScroller` with a full-width Grid pane. Below `lg` the Gantt pane is not rendered (§17).

---

## 11. Gantt Rendering

| Aspect | Design |
|---|---|
| Timeline math | `src/components/gantt/timeline.ts` (pure, tested): `pxPerDay` = DAY 36, WEEK 14, MONTH 4, QUARTER 1.5. Range = [min(dates, today) − padding, max(dates, today) + padding] aligned to the zoom unit. `x(date) = (toDayNum(date) − rangeStart) × pxPerDay` |
| Timescale | Two tiers: DAY → month / day; WEEK → month / week start; MONTH → year / month; QUARTER → year / quarter |
| Background | CSS gradient grid; non-working days shaded in DAY/WEEK zoom when Working Days is ON |
| Layers | One absolutely positioned `<svg>` (width = timeline, height = `getTotalSize()`), `y = index × ROW_HEIGHT` |
| Leaf bar | `rect` from `x(start)` to `x(end) + pxPerDay` (inclusive end), height 20, inner `rect` for `% Complete` fill; color from the status option's `ColorToken` when `statusColId` is mapped, else primary |
| Parent bar | 8 px summary bracket with downward end caps; not draggable |
| Milestone | 14 px diamond centered in its date cell |
| Dependencies | Orthogonal elbow paths from predecessor bar end to successor bar start with arrowhead marker. Rendered only when **both** endpoints are visible rows and the vertical span intersects the rendered range |
| Today | Vertical line at today's date; "Jump to Today" scrolls the Gantt proxy to center it |
| Critical path | `computeCriticalPath` memoized on `(doc, result)` when `showCriticalPath`; critical bars/arrows use the `red` token |
| Interactions | `use-gantt-drag.ts` with pointer capture: `MOVE` (bar body), `RESIZE_START` / `RESIZE_END` (6 px edge handles), `CONNECT` (round handle at bar end → drop on another bar). Snap to whole days (and to working days for `MOVE` when enabled); preview in local state; `Esc` cancels; release dispatches one command: `row.setSchedule` or `dependencies.set` |
| Arrow deletion | Click an arrow to select → `Delete` key or context menu removes it (`dependencies.set`) |

---

## 12. Kanban & Row Detail Drawer

**Kanban** (`src/components/kanban/`):
- Lanes = options of `kanbanGroupByColId` in option order, plus a trailing **"No value"** lane. Cards in display order; no within-lane manual ordering (assumption).
- Card: primary text, breadcrumb of ancestor primary texts (last 2 levels, `… › Parent`), end date with alert color, progress bar (if mapped), multi-select badges.
- Drag (dnd-kit) to another lane dispatches one command: `cell.set(groupCol, optionId)` plus `cell.set(percentCol, 100)` when `kanbanAutoCompleteOnDone`, the option ∈ `doneOptionIds`, `percentCompleteColId` is mapped, and the row is a leaf. Moving out of a done lane does not change % complete.
- `kanbanHideParentRows` (default ON) hides parent rows. When shown, parent cards are locked if their group value is rolled up.
- Same `visibleRows` filter/search pipeline as the Grid (collapse ignored).

**Row Detail Drawer** (`src/components/drawer/`, shadcn `Sheet` from the right, ~480 px):
- Opened by clicking the row's expand icon in the gutter, `Shift+Space`, or clicking a Kanban card.
- Sections: breadcrumb; every column as a form field (reusing cell editors, read-only rules applied); **Predecessors** list (row picker combobox + lag input → `dependencies.set`); **Notes** (Markdown textarea with Write/Preview tabs, saved on blur via `row.update`); **Links** (URL + label list, favicon-free, opens in new tab with `rel="noopener noreferrer"`).

---

## 13. Filtering, Sorting, Formatting & Alerts

- `visible-rows.ts` (pure) → `VisibleRow { rowId; depth; isParent; isContext; displayNumber }[]`:
  - No filter/search/sort: pre-order traversal, skipping descendants of collapsed rows.
  - Filter/search: matching rows **plus their ancestors** (ancestors rendered muted as context, `isContext = true`); collapse is ignored while filtering.
  - Sort: siblings are sorted within each parent (stable, max 3 keys); hierarchy is preserved; stored positions are unchanged.
- Ad-hoc filter state lives in `ui-store`; **Saved Filter Views** persist `FilterDefinition` via `/filters` and are activated through `viewConfig.update { activeSavedFilterId }`.
- `formatting.ts`: enabled rules evaluated in `position` order; first matching `ROW` rule sets the row style; `CELL` rules override the target cell; built-in alerts render separately (left-edge stripe + icon + end-date text color) so they never fight custom backgrounds.
- `alerts.ts`: `getRowAlert(row, result, mapping, today, dueSoonDays) → 'OVERDUE' | 'DUE_SOON' | 'COMPLETE' | null` where *complete* = `% Complete ≥ 100` or status ∈ `doneOptionIds`; *overdue* = `end < today && !complete`; *due soon* = `today ≤ end ≤ today + dueSoonDays && !complete`. Requires `endDateColId`; toggled by `showAlerts`.

---

## 14. Import / Export

| Flow | Design |
|---|---|
| CSV export | `papaparse.unparse`; columns in display order (primary first) + `Outline Level` (1-based) + `Notes` + `Links` (newline-separated URLs); values as display strings; dates `YYYY-MM-DD` |
| XLSX export | `exceljs`: header row bold + frozen, primary column frozen, `row.outlineLevel = depth`, primary cell `alignment.indent = depth`, column widths ≈ `px / 7` chars, real Excel dates, percent number format, select labels, predecessor text |
| Formula injection | String cells starting with `=`, `+`, `-`, `@`, tab or CR are prefixed with `'` in CSV/XLSX |
| Import parse | `POST /api/import/parse`: CSV (papaparse) or XLSX (first worksheet, exceljs) → `ParsedTable { fileName; headers: string[]; rows: string[][]; outlineLevels: number[] \| null; suggestedTypes: ColumnType[] }`; limits 10 MB, 5,000 rows, 100 columns |
| Import wizard | Upload → map each source column (include?, name, type, mapping role: primary/start/end/duration/percent/predecessor/status) → hierarchy (preserve from XLSX outline levels or an `Outline Level` column) → confirm |
| Import commit | `POST /api/import/commit` creates a **new sheet** in one transaction: values converted from text via `type-conversion.ts`, predecessors parsed after rows exist, engine recalculated; returns counts of dropped values as `VALUES_DROPPED` warnings |

---

## 15. Database Lifecycle

- `getDb()` (`src/lib/db/client.ts`, `import 'server-only'`): lazily creates a singleton cached on `globalThis` (survives dev HMR) → ensures `./data/` exists → opens `better-sqlite3` at `DATABASE_PATH ?? './data/smartsheet.db'` → sets pragmas → runs Drizzle `migrate()` from `./drizzle` → `seedIfEmpty()` ([DATA_MODEL §11](./DATA_MODEL.md#11-seed--template-data)).
- Never call `getDb()` at module top level (keeps `next build` free of DB side effects).
- Schema changes: edit `schema.ts` → `npm run db:generate` → commit the SQL in `./drizzle/` → update `docs/DATA_MODEL.md`.
- Tests use `DATABASE_PATH=:memory:` for repository/route integration tests.

---

## 16. Security (Local-First, No Auth)

- Servers bind to **`127.0.0.1`** by default (`dev`/`start` scripts, Docker port mapping `127.0.0.1:3000:3000`). README warns that exposing the port to a network exposes all data, since there is no authentication.
- All inputs validated with Zod at the route boundary; file uploads size/type checked.
- Markdown rendered without raw HTML; no `dangerouslySetInnerHTML` anywhere.
- URL cells/links restricted to `http:`, `https:`, `mailto:`; rendered with `target="_blank" rel="noopener noreferrer"`.
- CSV/XLSX formula-injection mitigation (§14).
- Drizzle parameterized queries only; no string-built SQL.

---

## 17. Performance & Responsive Strategy

**Budgets** (targets verified in Phase 4 with `npm run db:seed:large`, a 500-row / 12-column / ~600-dependency sheet):

| Metric | Target |
|---|---|
| Engine `recalculate` (500 rows) | < 50 ms locally (Vitest I-02) |
| Cell commit → optimistic paint | < 50 ms |
| Scrolling Grid + Gantt | no main-thread task > 50 ms in a Chrome Performance profile |
| Sheet initial load | < 1.5 s on a mid-range laptop (production build) |

**Responsive:** desktop-first. `≥ lg (1024px)`: split Grid + Gantt available. `< lg`: the Gantt option is hidden; a sheet whose `activeView = 'GANTT'` renders the Grid with a dismissible banner; Grid scrolls horizontally with the sticky primary column. `< md (768px)`: sidebar becomes an off-canvas drawer; Kanban lanes scroll horizontally.

---

## 18. Testing Strategy

| Layer | Tool | Scope |
|---|---|---|
| `src/engine/**` | Vitest (**mandatory**) | Full matrix in [SCHEDULING_ENGINE §12](./SCHEDULING_ENGINE.md#12-required-vitest-test-matrix), ≥ 90 % line coverage |
| `src/lib/sheet/**` | Vitest | `apply-ops`, `inverse-ops` (op → inverse → original), `type-conversion`, `cell-values`, `tree-ops`, `visible-rows`, `conditions`, `alerts`, `diff` |
| Route handlers + repositories | Vitest, in-memory SQLite | ops pipeline (200/409/422), import/export round-trip, duplicate with date shift |
| UI | Manual verification checklist per roadmap task | Optional Playwright smoke tests are a post-v1 item |

---

## 19. Assumptions Log

| ID | Assumption | Where |
|---|---|---|
| A-AR-1 | Route Handlers instead of Server Actions for mutations | §7 |
| A-AR-2 | Server is authoritative; client re-runs the same pure core for optimistic UI | §5 |
| A-AR-3 | Undo history is in-memory per sheet (cap 100), cleared on reload | §6 |
| A-AR-4 | Columns are not virtualized (≤ ~40 columns) | §10.2 |
| A-AR-5 | Kanban has no manual within-lane ordering | §12 |
| A-AR-6 | Import always creates a new sheet | §14 |
| A-AR-7 | Duplicate row does not copy dependencies | §8 |
| A-AR-8 | Deleting the `PREDECESSOR` column keeps dependencies | §7.3 |
| A-DM-1…3 | See [DATA_MODEL §1](./DATA_MODEL.md#1-storage-overview) | — |
| A-SE-1…4 | See [SCHEDULING_ENGINE](./SCHEDULING_ENGINE.md) §4, §9 | — |
