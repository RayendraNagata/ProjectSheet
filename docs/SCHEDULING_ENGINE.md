# ProjectSheet — Scheduling & Rollup Engine

> Status: **Locked for v1** · Last updated: 2026-12-23
> Related: [PRD](./PRD.md) · [ARCHITECTURE](./ARCHITECTURE.md) · [DATA_MODEL](./DATA_MODEL.md) · [ROADMAP](./ROADMAP.md)

The engine is a **pure TypeScript library** in `src/engine/`. It owns every rule about dates, durations, working days, hierarchy, dependencies, rollups, and the critical path. It runs **both on the server** (authoritative, inside the ops transaction) and **on the client** (optimistic preview), producing identical results.

---

## 1. Hard Constraints

1. **Zero imports outside `src/engine/`** — no React, Next.js, Drizzle, `better-sqlite3`, Zod, `date-fns`, or Node built-ins. Enforced by an ESLint `no-restricted-imports` override on `src/engine/**`.
2. **No column knowledge.** The engine never sees column IDs or cells; `src/lib/sheet/engine-adapter.ts` translates `SheetDocument` + `ColumnMapping` ⇄ engine types.
3. **Pure & deterministic:** no `Date.now()`, no randomness, no I/O, inputs are never mutated. "Today" is passed in when needed.
4. **No exceptions for domain errors:** functions return `EngineOutcome<T>`; exceptions are reserved for programmer bugs.
5. **Timezone-free:** dates are `IsoDate` strings converted to integer **day numbers** (days since 1970-01-01, UTC arithmetic). No `Date` objects with local time.
6. **Mandatory Vitest coverage** per §12 (target ≥ 90 % line coverage for `src/engine/**`).

### 1.1 Module Layout

```
src/engine/
├── index.ts              # public API barrel (only import path used outside the engine)
├── types.ts              # all engine types (§2)
├── dates.ts              # IsoDate <-> DayNum, validation, addDays, compare
├── calendar.ts           # working-day calculator (§4)
├── sync.ts               # bi-directional nullable date-duration sync (§5)
├── tree.ts               # buildTree, display numbers, descendants (§7.1)
├── graph.ts              # dependency validation, cycle detection, topo sort (§7)
├── forward-pass.ts       # FS auto-scheduling + schedule rollup (§6)
├── rollup.ts             # % complete + status rollup (§9)
├── critical-path.ts      # CPM backward pass (§10)
├── predecessor-text.ts   # "3FS+2d" parse/format (§8)
├── lag-adjust.ts         # manual moves of dependency-driven rows (§6.4)
├── shift.ts              # duplicate-sheet date shifting (§11)
├── recalculate.ts        # orchestrator (§3)
└── *.test.ts             # co-located Vitest suites (§12)
```

---

## 2. Types (`src/engine/types.ts`)

```ts
export type IsoDate = string;   // 'YYYY-MM-DD'
export type DayNum = number;    // integer days since 1970-01-01
export type RowId = string;
export type OptionId = string;
export type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6; // 0 = Sunday

export interface WorkingCalendar {
  enabled: boolean;                       // false => every day is a working day
  workingWeekdays: readonly Weekday[];    // used only when enabled; must be non-empty
}

export interface ScheduleFields {
  start: IsoDate | null;
  end: IsoDate | null;
  duration: number | null;                // integer days >= 0; 0 = milestone
}

export interface EngineRow extends ScheduleFields {
  id: RowId;
  parentId: RowId | null;
  position: string;                       // fractional index among siblings
  percentComplete: number | null;         // 0-100
  statusOptionId: OptionId | null;
}

export interface EngineDependency {
  id: string;
  predecessorId: RowId;
  successorId: RowId;
  lagDays: number;                        // integer; negative = lead
}

export type PercentRollupMode = 'SIMPLE' | 'DURATION_WEIGHTED';

export interface StatusRollupConfig {
  notStartedOptionId: OptionId;
  inProgressOptionId: OptionId;
  doneOptionId: OptionId;
}

export interface EngineOptions {
  calendar: WorkingCalendar;
  autoSchedule: boolean;
  percentRollupMode: PercentRollupMode;
  statusRollup: StatusRollupConfig | null; // null => Auto-Status Rollup OFF
  doneOptionIds: readonly OptionId[];
}

export interface EngineInput {
  rows: readonly EngineRow[];
  dependencies: readonly EngineDependency[];
  options: EngineOptions;
}

export interface ComputedRow extends ScheduleFields {
  id: RowId;
  percentComplete: number | null;         // rounded to integer
  statusOptionId: OptionId | null;
  isParent: boolean;
  isMilestone: boolean;                   // !isParent && duration === 0 && (start ?? end) !== null
  depth: number;                          // 0 = top level
  displayNumber: number;                  // 1-based pre-order index
  autoScheduled: boolean;                 // dates driven by >= 1 active predecessor
}

export type EngineWarningCode =
  | 'DEPENDENCY_ON_PARENT_IGNORED'        // successor became a parent; dependency dormant
  | 'PREDECESSOR_WITHOUT_END'             // predecessor has no end date; constraint skipped
  | 'END_ADJUSTED';                       // end moved to keep end >= start after scheduling

export interface EngineWarning { code: EngineWarningCode; rowId: RowId; dependencyId?: string }

export interface EngineResult {
  rows: ReadonlyMap<RowId, ComputedRow>;
  order: readonly RowId[];                // display (pre-order) order
  changedRowIds: readonly RowId[];        // rows whose start/end/duration/percent/status differ from input
  warnings: readonly EngineWarning[];
}

export type EngineErrorCode =
  | 'CYCLE_DEPENDENCY' | 'CYCLE_HIERARCHY' | 'SELF_DEPENDENCY' | 'DUPLICATE_DEPENDENCY'
  | 'DEPENDENCY_ANCESTOR_DESCENDANT' | 'PARENT_CANNOT_BE_SUCCESSOR' | 'UNKNOWN_ROW'
  | 'END_BEFORE_START' | 'INVALID_DATE' | 'INVALID_DURATION' | 'INVALID_CALENDAR'
  | 'INVALID_PREDECESSOR_REF' | 'UNSUPPORTED_DEPENDENCY_TYPE';

export interface EngineError {
  code: EngineErrorCode;
  message: string;
  rowIds?: RowId[];                       // e.g. the cycle path [a, b, c, a]
}

export type EngineOutcome<T> = { ok: true; value: T } | { ok: false; error: EngineError };
```

> These error codes are a **subset** of the API `ErrorCode` enum ([ARCHITECTURE §7.4](./ARCHITECTURE.md#74-error-envelope)); the server passes them through unchanged.

### 2.1 Public API (`src/engine/index.ts`)

```ts
recalculate(input: EngineInput): EngineOutcome<EngineResult>
syncScheduleFields(current: ScheduleFields, edit: ScheduleEdit, calendar: WorkingCalendar): EngineOutcome<ScheduleFields>
isScheduleConsistent(fields: ScheduleFields, calendar: WorkingCalendar): boolean
buildTree(rows: readonly EngineRow[]): EngineOutcome<TreeIndex>
validateHierarchyMove(tree: TreeIndex, rowId: RowId, newParentId: RowId | null): EngineOutcome<void>
validateDependencySet(input: EngineInput, successorId: RowId, predecessors: readonly PredecessorSpec[]): EngineOutcome<void>
parsePredecessorText(text: string, rowIdByDisplayNumber: (n: number) => RowId | undefined): EngineOutcome<PredecessorSpec[]>
formatPredecessorText(specs: readonly PredecessorSpec[], displayNumberByRowId: (id: RowId) => number): string
computeCriticalPath(input: EngineInput, result: EngineResult): CriticalPathResult
computeLagAdjustment(input: EngineInput, result: EngineResult, rowId: RowId, newStart: IsoDate): EngineDependency[]
shiftSchedule(rows: readonly EngineRow[], newProjectStart: IsoDate, calendar: WorkingCalendar): ShiftResult
// calendar helpers re-exported for UI (Gantt drag snapping, timeline math)
isWorkingDay, addWorkingDays, countWorkingDays, endFromStartDuration, startFromEndDuration,
workingDayDiff, snapForward, snapBackward, toDayNum, fromDayNum, isValidIsoDate, addDays

type ScheduleEdit =
  | { field: 'start'; value: IsoDate | null }
  | { field: 'end'; value: IsoDate | null }
  | { field: 'duration'; value: number | null };
interface PredecessorSpec { predecessorId: RowId; lagDays: number }
interface TreeIndex {
  order: RowId[]; depth: Map<RowId, number>; parent: Map<RowId, RowId | null>;
  children: Map<RowId | null, RowId[]>; displayNumber: Map<RowId, number>;
}
interface CriticalPathResult {
  criticalRowIds: Set<RowId>;             // leaves + parents containing a critical leaf
  criticalDependencyIds: Set<string>;
  totalFloat: Map<RowId, number>;         // working days, leaves only
}
interface ShiftResult { rows: EngineRow[]; offsetDays: number }
```

---

## 3. Recalculation Pipeline (`recalculate`)

Runs on the **whole sheet** after every ops batch (O((V+E) log V); 500 rows ≈ low single-digit ms).

```mermaid
flowchart TD
    A["EngineInput"] --> B["1. Validate calendar"]
    B --> C["2. buildTree: order, depth, display numbers, hierarchy cycle check"]
    C --> D["3. Classify dependencies: active vs dormant, unknown rows"]
    D --> E["4. Combined graph: dependency edges + child-to-parent edges"]
    E --> F["5. Topological sort (Kahn, display-order tie-break)"]
    F -->|cycle| X["error CYCLE_DEPENDENCY + path"]
    F --> G["6. Forward pass in topo order: auto-schedule leaves, roll up parent dates"]
    G --> H["7. Post-order: % complete rollup, Auto-Status Rollup"]
    H --> I["8. Diff vs input: changedRowIds"]
    I --> J["EngineResult"]
```

1. **Calendar:** `enabled && workingWeekdays.length === 0` → `INVALID_CALENDAR`.
2. **Tree:** unknown `parentId` → `UNKNOWN_ROW`; a parent chain that revisits a row → `CYCLE_HIERARCHY`.
3. **Dependencies:** a dependency referencing an unknown row → `UNKNOWN_ROW`. A dependency whose **successor is a parent** is **dormant**: ignored by scheduling, reported as `DEPENDENCY_ON_PARENT_IGNORED` (it is kept in the DB so un-indenting restores it).
4. **Combined graph:** nodes = rows; edges = active `predecessor → successor` plus `child → parent` (a parent's dates depend on its children).
5. **Topological sort:** Kahn's algorithm with a min-heap keyed by display number for deterministic output. Leftover nodes ⇒ find one cycle via DFS and return `CYCLE_DEPENDENCY` with `rowIds` = cycle path.
6. **Forward pass** (§6) — processes nodes in topo order, so all predecessors and children are final before a node is computed.
7. **Rollups** (§9) — bottom-up over the tree.
8. **Diff:** compares start/end/duration/percent/status against input (percent compared after rounding).

**Properties (tested):** idempotent (`recalculate(apply(recalculate(x))) ≡ recalculate(x)`), order-independent (shuffled input ⇒ identical output), non-mutating.

---

## 4. Working-Days Calculator (`calendar.ts`)

`isWorkingDay(d) = !calendar.enabled || workingWeekdays.includes(weekday(d))`, where `weekday(dayNum) = ((dayNum + 4) % 7 + 7) % 7` (1970-01-01 was a Thursday).

| Function | Definition |
|---|---|
| `snapForward(d)` | `d` if working, else the next working day |
| `snapBackward(d)` | `d` if working, else the previous working day |
| `addWorkingDays(d, n)` | `n = 0` → `d` unchanged (even if non-working). `n > 0` → the n-th working day **after** `d`. `n < 0` → the |n|-th working day **before** `d`. Implementation may skip whole weeks (`O(1)` per week) |
| `countWorkingDays(s, e)` | number of working days in the **inclusive** range [s, e]; requires `s ≤ e` |
| `workingDayDiff(a, b)` | signed: `b > a` → count of working days in (a, b]; `b < a` → −count in (b, a]; equal → 0 |
| `endFromStartDuration(s, d)` | `d = 0` → `s`; else `addWorkingDays(snapForward(s), d − 1)` |
| `startFromEndDuration(e, d)` | `d = 0` → `e`; else `addWorkingDays(snapBackward(e), −(d − 1))` |

**Duration semantics (Assumption A-SE-1):** durations are **inclusive** day counts — a task from Monday to Friday is 5 days; a task whose start equals its end is a **1-day task**. A **milestone is exactly `duration = 0`** (start = end). This deviates from a literal "Start == End ⇒ milestone" reading because inclusive counting is what spreadsheet users expect (it matches Smartsheet); setting Duration to `0` is the single, explicit way to create a milestone, and the Gantt renders any `duration = 0` row as a diamond.

**Assumption A-SE-2:** when Working Days is ON, durations and lags count **working days**; when OFF, calendar days. Holidays are out of scope for v1.

**Assumption A-SE-3:** a user-entered start date on a non-working day is **kept as entered**; counting starts at the next working day (`endFromStartDuration` snaps internally). Engine-scheduled starts (from dependencies) are always working days.

Reference week used in tests: `2027-01-04` Mon · `05` Tue · `06` Wed · `07` Thu · `08` Fri · `09` Sat · `10` Sun · `11` Mon.

---

## 5. Bi-directional Nullable Date–Duration Sync (`sync.ts`)

All three fields are nullable; partial data is always valid. `syncScheduleFields(current, edit, calendar)` applies **one** user edit and derives at most one other field. Applied by `apply-ops.ts` for `cell.set` on a **leaf** row's mapped start/end/duration column (parent cells are read-only).

| Edit | Condition (checked top-down) | Result |
|---|---|---|
| `start = null` | — | start cleared; end & duration untouched |
| `start = s` | duration ≠ null | `end = endFromStartDuration(s, duration)` (task moves, duration kept) |
| | end ≠ null | `end < s` → `END_BEFORE_START`; else `duration = countWorkingDays(s, end)` |
| | otherwise | only start set |
| `end = null` | — | end cleared; others untouched |
| `end = e` | start ≠ null | `e < start` → `END_BEFORE_START`; else `duration = (current.duration === 0 && e === start) ? 0 : countWorkingDays(start, e)` |
| | duration ≠ null | `start = startFromEndDuration(e, duration)` |
| | otherwise | only end set |
| `duration = null` | — | duration cleared; others untouched |
| `duration = d` | `d` not an integer in [0, 9999] | `INVALID_DURATION` |
| | start ≠ null | `end = endFromStartDuration(start, d)` |
| | end ≠ null | `start = startFromEndDuration(end, d)` |
| | otherwise | only duration set |

Notes:
- Clearing a field **never** recomputes it from the other two, so users can intentionally keep partial data.
- If `durationColId` is unmapped, the adapter passes the in-memory duration (computed from start/end) so start edits still move the task.
- `countWorkingDays` can be `0` for a weekend-only range in working-days mode; the row then becomes a milestone (documented edge case).
- **Consistency check** `isScheduleConsistent`: returns `false` for invalid calendar/dates/durations or when both dates are set with `end < start`; otherwise `true` if any field is null; else `duration === 0 ? (start === end || countWorkingDays(start, end) === 0) : countWorkingDays(start, end) === duration`. Accepting `countWorkingDays === 0` ensures weekend-only outputs from `syncScheduleFields` remain consistent. Used to validate `row.setSchedule` ops from Gantt drags.

---

## 6. Finish-to-Start Forward Pass (`forward-pass.ts`)

### 6.1 FS Constraint with Lag/Lead

For dependency `P → S` with `lagDays = L`:

```
earliestStart(P, L) = snapForward(addWorkingDays(P.end, 1 + L))
```

| Example (Working Days ON) | P.end | L | S.start |
|---|---|---|---|
| plain FS | Fri 2027-01-08 | 0 | Mon 2027-01-11 |
| lag `+2d` | Fri 2027-01-08 | 2 | Wed 2027-01-13 |
| lead `-1d` | Fri 2027-01-08 | −1 | Fri 2027-01-08 (1-day overlap) |
| milestone P (duration 0 on Fri 08) | Fri 2027-01-08 | 0 | Mon 2027-01-11 |
| Working Days OFF | Fri 2027-01-08 | 0 | Sat 2027-01-09 |

Milestones are treated as occurring at the end of their date. Predecessors that are **parents** use their rolled-up end.

### 6.2 Algorithm

For each row `n` in topological order:

**Leaf row**
1. If `autoSchedule` is OFF or `n` has no active predecessors → keep its dates (`autoScheduled = false`).
2. Collect `earliestStart` for each active predecessor that has a non-null `end`; predecessors without `end` are skipped with `PREDECESSOR_WITHOUT_END`. If none remain → keep dates.
3. `es = max(earliestStart…)` — **as-soon-as-possible (strict)**: the successor starts exactly at `es`, so moving a predecessor earlier also pulls successors earlier (matches Smartsheet).
4. `d = n.duration ?? (n.start && n.end ? countWorkingDays(n.start, n.end) : null)`
5. - `d ≠ null` → `start = es`, `end = endFromStartDuration(es, d)`, `duration = d`.
   - `d = null`, `end ≠ null` (start was null): `start = es`; if `end < es` → `end = es`, `END_ADJUSTED`; `duration = countWorkingDays(start, end)`.
   - `d = null`, `end = null` → `start = es` only.
6. `autoScheduled = true`.

**Parent row (schedule rollup, always on, independent of Auto-Schedule)**
- `start = MIN(child.start)` over children with non-null start; `null` if none.
- `end = MAX(child.end)` over children with non-null end; `null` if none.
- `duration`: null unless both set; `0` if `start === end` **and** every dated leaf descendant is a milestone; else `countWorkingDays(start, end)`.

Children are computed before parents (child → parent edges), so nested sections roll up correctly at any depth.

### 6.3 Auto-Schedule Toggle

`sheets.auto_schedule_enabled = false` skips step 1–6 for leaves (manual editing). Rollups still run. Turning it back ON triggers a full recalculation in the same ops batch (`sheet.updateSettings`), which may move rows; the change is undoable.

### 6.4 Manual Moves of Dependency-Driven Rows (`lag-adjust.ts`)

With ASAP-strict scheduling, a manual start change on a row with active predecessors would be overwritten. Instead (Smartsheet-style), when Auto-Schedule is ON and the user changes the **start** of such a row (cell edit, bar drag, left-edge resize):

```
delta = workingDayDiff(currentEarliestStart, newStart)
for each active incoming dependency: lagDays += delta   (clamped to [-3650, 3650])
```

Adding the same `delta` to every incoming lag shifts `max(earliestStart…)` by `delta`, so after recalculation the row starts at `newStart`. `apply-ops.ts` applies this automatically, making undo symmetric (the inverse start edit applies `−delta`). Changing only the **end** or **duration** never alters lags.

---

## 7. Graph Validation & Cycle Detection

### 7.1 Hierarchy (`tree.ts`, `validateHierarchyMove`)
- `buildTree` orders siblings by `position` (string compare, `id` tie-break), assigns `depth` and 1-based pre-order `displayNumber`.
- `validateHierarchyMove(tree, rowId, newParentId)`:
  - `newParentId === rowId` → `CYCLE_HIERARCHY`
  - `newParentId` is a descendant of `rowId` (walk up from `newParentId`) → `CYCLE_HIERARCHY`
  - `newParentId` unknown → `UNKNOWN_ROW`
- After a move, the batch's `recalculate` also catches **combined** cycles (e.g., indenting a successor under its own predecessor) and rejects the whole batch with `CYCLE_DEPENDENCY`.

### 7.2 Dependencies (`graph.ts`, `validateDependencySet`)

Run for `dependencies.set` (and Gantt connector drags) before applying. Checks, in order:

| # | Rule | Error |
|---|---|---|
| 1 | Every referenced row exists | `UNKNOWN_ROW` |
| 2 | Predecessor ≠ successor | `SELF_DEPENDENCY` |
| 3 | No duplicate predecessor in the set | `DUPLICATE_DEPENDENCY` |
| 4 | Successor is not a parent row | `PARENT_CANNOT_BE_SUCCESSOR` |
| 5 | Predecessor is not an ancestor or descendant of the successor | `DEPENDENCY_ANCESTOR_DESCENDANT` |
| 6 | Combined graph (all other active deps + the new set + child→parent edges) is acyclic | `CYCLE_DEPENDENCY` (`rowIds` = cycle path) |

Rule 6 catches indirect cycles through parents, e.g. `A` child of `P`, `P → B`, `B → A` ⇒ `A → P → B → A`.

The API turns `rowIds` into display numbers for the message, e.g. *"Circular dependency: 4 → 7 → 9 → 4"*.

---

## 8. Predecessor Text Parsing & Formatting (`predecessor-text.ts`)

The `PREDECESSOR` column displays and edits dependencies as text based on **display row numbers**; storage always uses stable row IDs ([ARCHITECTURE §9](./ARCHITECTURE.md#9-stable-rowid-vs-display-row-numbers)).

**Grammar** (case-insensitive, whitespace ignored, comma- or semicolon-separated):

```
list   := ref ( [,;] ref )*  |  ""
ref    := INT type? lag?
type   := "FS" | "SS" | "FF" | "SF"
lag    := ("+" | "-") INT "d"?
```

| Input | Result |
|---|---|
| `""` | `[]` (clears all predecessors) |
| `3` / `3FS` / `3 fs` | row #3, lag 0 |
| `3FS+2d` / `3+2` | row #3, lag +2 |
| `3FS-1d` | row #3, lag −1 (lead) |
| `3, 5FS+1d` | two predecessors |
| `3SS` / `3FF` / `3SF` | `UNSUPPORTED_DEPENDENCY_TYPE` (reserved for future) |
| `99` (no such row), `abc`, `3FS+` | `INVALID_PREDECESSOR_REF` |
| `3, 3FS+1d` | `DUPLICATE_DEPENDENCY` |

**Canonical format:** sorted by predecessor display number, joined with `", "`; each ref is `{n}FS`, `{n}FS+{L}d`, or `{n}FS-{L}d` (e.g., `"3FS, 5FS+2d"`). `parse(format(x)) ≡ x`.

---

## 9. Parent Auto-Rollup (`rollup.ts`)

Runs bottom-up (post-order) on the computed tree. Leaves keep their own values. Parent rows' mapped cells are **read-only** in the UI and rejected (`READ_ONLY_CELL`) by the API.

### 9.1 % Complete

Let `v_i` be each **direct** child's (unrounded) computed percent, `w_i` its computed duration (`null → 0`).

1. If every child's percent is `null` → parent percent `null`.
2. Otherwise treat `null` as `0`, then:
   - `SIMPLE`: `Σ v_i / n`
   - `DURATION_WEIGHTED` (default): `W = Σ w_i`; if `W > 0` → `Σ (w_i · v_i) / W`; else fall back to `SIMPLE`.
3. Values are clamped to [0, 100] and **rounded to the nearest integer only on output**; parents higher in the tree use unrounded child values.

**Assumption A-SE-4:** weighting uses direct children (nested parents contribute their rolled-up duration and percent), which is recursive, predictable, and cheap. Milestones (duration 0) carry no weight unless every child has zero weight.

### 9.2 Auto-Status Rollup (optional)

Active only when `options.statusRollup !== null` (sheet toggle ON, `statusColId` mapped, all three option IDs configured).

- A child is **done** if `statusOptionId ∈ doneOptionIds`.
- A child is **started** if done, or its status is set and `≠ notStartedOptionId`, or its percent > 0.
- Parent status: all children done → `doneOptionId`; else any child started → `inProgressOptionId`; else `notStartedOptionId`.

When OFF, parent status cells are ordinary editable cells.

### 9.3 Milestones

`isMilestone = !isParent && duration === 0 && (start ?? end) !== null`. The Gantt draws a diamond at `start ?? end`. Parent rows never render as milestones (they always show a summary bracket).

---

## 10. Critical Path (`critical-path.ts`)

Computed **client-side on demand** when *Highlight Critical Path* is ON; never persisted.

1. **Nodes:** leaf rows with non-null `start` and `end` (computed values).
2. **Edges:** active dependencies between dated nodes. A dependency whose predecessor is a **parent** is expanded into edges from each dated leaf descendant of that parent (same lag).
3. `projectFinish = MAX(end)` over nodes.
4. **Backward pass** in reverse topological order:
   - `LF(n) = MIN(projectFinish, MIN over edges n→s of addWorkingDays(LS(s), −(1 + lag)))`
   - `LS(n) = startFromEndDuration(LF(n), duration(n))`
5. `totalFloat(n) = workingDayDiff(n.start, LS(n))`; **critical ⇔ totalFloat ≤ 0** (negative float can occur when Auto-Schedule is OFF).
6. A dependency is critical if both endpoints are critical and it is **driving**: `earliestStart(P, L) === S.start`. For expanded parent edges, the original dependency ID is marked.
7. A parent row is critical if any descendant leaf is critical (used to tint its summary bracket).

Complexity O(V + E).

---

## 11. Date Shift for Duplicate Sheet (`shift.ts`)

`shiftSchedule(rows, newProjectStart, calendar)`:

1. `projectStart = MIN(start)` over leaf rows with a start (`offsetDays = 0` if none).
2. `offsetDays = toDayNum(newProjectStart) − toDayNum(projectStart)` (calendar days).
3. For each leaf:
   - start ≠ null: `start' = start + offsetDays`, then `snapForward` if Working Days ON; `end' = endFromStartDuration(start', d)` where `d = duration ?? countWorkingDays(start, end)` (when end present), else `end' = null`.
   - start = null, end ≠ null: `end' = end + offsetDays`.
4. Parent values are left to `recalculate` (run afterwards by the duplicate service, which also re-applies dependencies).
5. Returns `offsetDays` so the adapter shifts every **other** `DATE` column by the same calendar offset.

---

## 12. Required Vitest Test Matrix

Tests are co-located (`src/engine/<module>.test.ts`), run with `npm run test`, and must pass in CI. Each case ID below must appear in the test name (e.g. `it('F-02 lag +2d delays successor', …)`).

| File | ID | Case |
|---|---|---|
| `dates.test.ts` | D-01 | Parses valid `IsoDate`s incl. `2028-02-29` |
| | D-02 | Rejects `2027-02-30`, `2027-1-5`, `''`, `2027-13-01` |
| | D-03 | `toDayNum`/`fromDayNum` round-trip across years 1970–2199 |
| | D-04 | Weekday of `2027-01-04` is Monday (1) |
| `calendar.test.ts` | C-01 | Default Mon–Fri `isWorkingDay` |
| | C-02 | Disabled calendar: every day working |
| | C-03 | Custom weekdays Sun–Thu `[0,1,2,3,4]` |
| | C-04 | `addWorkingDays(Fri 08, 1) = Mon 11` |
| | C-05 | `addWorkingDays(Mon 11, -1) = Fri 08` |
| | C-06 | `addWorkingDays(Sat 09, 0) = Sat 09` |
| | C-07 | `countWorkingDays(Mon 04, Fri 08) = 5`; `(Mon 04, Mon 11) = 6`; `(Sat 09, Sun 10) = 0` |
| | C-08 | `endFromStartDuration(Mon 04, 5) = Fri 08`; `(Sat 09, 1) = Mon 11`; `(x, 0) = x` |
| | C-09 | `startFromEndDuration(Fri 08, 5) = Mon 04` |
| | C-10 | `workingDayDiff(Fri 08, Mon 11) = 1` and reverse `= -1` |
| | C-11 | Enabled calendar with no weekdays → `INVALID_CALENDAR` (via `recalculate`) |
| | C-12 | Week-skipping `addWorkingDays` equals naive day-by-day loop for n ∈ [−1000, 1000] |
| `sync.test.ts` | S-01 | start + duration → end (Mon 04 + 5 → Fri 08) |
| | S-02 | start + end → duration (Mon 04 → Tue 12 = 7) |
| | S-03 | end + duration, no start → start |
| | S-04 | Editing start with duration keeps duration and moves end |
| | S-05 | Editing end with start recomputes duration |
| | S-06 | `end < start` → `END_BEFORE_START` |
| | S-07 | Clearing any field leaves the other two untouched |
| | S-08 | Only duration set → valid, nothing derived |
| | S-09 | duration 0 → end = start (milestone) |
| | S-10 | Working Days OFF: Mon 04 + 7 → Sun 10 |
| | S-11 | Start on Saturday, duration 1 → end Mon 11 |
| | S-12 | `-1`, `1.5`, `10000` → `INVALID_DURATION` |
| | S-13 | `isScheduleConsistent` truth table incl. nulls and milestones |
| | S-14 | Editing end to equal start on a milestone keeps duration 0 |
| `tree.test.ts` | T-01 | Pre-order display numbers for a 3-level tree |
| | T-02 | Siblings ordered by fractional `position`, `id` tie-break |
| | T-03 | Depth values |
| | T-04 | Descendant collection |
| | T-05 | Unknown parent → `UNKNOWN_ROW` |
| | T-06 | Parent chain loop in data → `CYCLE_HIERARCHY` |
| | T-07 | `validateHierarchyMove`: into self / own descendant rejected; valid move accepted |
| `graph.test.ts` | G-01 | `SELF_DEPENDENCY` |
| | G-02 | `DUPLICATE_DEPENDENCY` |
| | G-03 | Direct cycle A → B → A |
| | G-04 | Long cycle A → B → C → D → A |
| | G-05 | Indirect cycle via parent-as-predecessor (A ∈ P, P → B, B → A) |
| | G-06 | `DEPENDENCY_ANCESTOR_DESCENDANT` |
| | G-07 | `PARENT_CANNOT_BE_SUCCESSOR` |
| | G-08 | Cycle error returns the cycle path in `rowIds` |
| | G-09 | Topological order is deterministic (display-order tie-break) |
| | G-10 | Successor that becomes a parent → dormant + `DEPENDENCY_ON_PARENT_IGNORED`, no error |
| `forward-pass.test.ts` | F-01 | A Mon 04–Fri 08, B (3d) → Mon 11–Wed 13 |
| | F-02 | Lag `+2d` → B Wed 13–Fri 15 |
| | F-03 | Lead `-1d` → B Fri 08–Tue 12 |
| | F-04 | Multiple predecessors → max constraint wins |
| | F-05 | Predecessor moved earlier pulls successor earlier (ASAP strict) |
| | F-06 | Chain A → B → C propagates |
| | F-07 | Auto-Schedule OFF → leaf dates untouched, rollups still computed |
| | F-08 | Predecessor without end skipped with `PREDECESSOR_WITHOUT_END` |
| | F-09 | Successor without dates/duration gets start = es, end stays null |
| | F-10 | Working Days OFF: B starts Sat 09 |
| | F-11 | Milestone predecessor on Fri 08 → successor Mon 11 |
| | F-12 | Parent as predecessor uses rolled-up end |
| | F-13 | Successor with only end earlier than es → `END_ADJUSTED` |
| | F-14 | `changedRowIds` lists only changed rows |
| | F-15 | Idempotence |
| `rollup.test.ts` | R-01 | Parent start = MIN, end = MAX |
| | R-02 | Three-level nested rollup |
| | R-03 | Parent duration = working-day span of rolled dates |
| | R-04 | Undated children ignored; all undated → null dates |
| | R-05 | SIMPLE: 0, 50, 100 → 50 |
| | R-06 | DURATION_WEIGHTED: (1d, 0%), (3d, 100%) → 75 |
| | R-07 | Weighted with all-zero durations falls back to SIMPLE |
| | R-08 | Null percent counts as 0 unless all null → null |
| | R-09 | Rounding only at output (nested thirds) |
| | R-10 | Auto-Status: all done → done |
| | R-11 | Auto-Status: one started → in progress |
| | R-12 | Auto-Status: none started → not started |
| | R-13 | `statusRollup = null` → parent status untouched |
| | R-14 | Parent of same-day milestones → duration 0, `isMilestone = false` |
| `critical-path.test.ts` | CP-01 | Single chain → all critical |
| | CP-02 | Parallel branch with 2 days slack → not critical, float 2 |
| | CP-03 | Lag affects float |
| | CP-04 | Parent critical when a descendant is critical |
| | CP-05 | Parent-as-predecessor expanded to leaf descendants |
| | CP-06 | Undated rows excluded |
| | CP-07 | Only driving dependencies marked critical |
| | CP-08 | Empty sheet → empty result |
| `predecessor-text.test.ts` | P-01 | `3` → row #3 lag 0 |
| | P-02 | `3FS`, `3 fs` |
| | P-03 | `3FS+2d`, `3+2`, `3fs + 2 d` |
| | P-04 | `3FS-1d` |
| | P-05 | `3, 5FS+1d` and `;` separator |
| | P-06 | `3SS` → `UNSUPPORTED_DEPENDENCY_TYPE` |
| | P-07 | `99` → `INVALID_PREDECESSOR_REF` |
| | P-08 | `abc`, `3FS+` → `INVALID_PREDECESSOR_REF` |
| | P-09 | `""` → `[]` |
| | P-10 | Canonical formatting & sort order |
| | P-11 | `parse(format(x)) ≡ x` |
| | P-12 | `3, 3FS+1d` → `DUPLICATE_DEPENDENCY` |
| `lag-adjust.test.ts` | L-01 | Move later by 2 working days → lag +2, recalculated start = target |
| | L-02 | Move earlier → negative lag |
| | L-03 | Two predecessors → both lags shifted, start = target |
| | L-04 | Working Days OFF variant |
| `shift.test.ts` | SH-01 | Whole-week offset preserves weekday pattern |
| | SH-02 | Shifted start on Saturday snaps to Monday; end from duration |
| | SH-03 | Undated rows unchanged |
| | SH-04 | Returns `offsetDays` |
| | SH-05 | Dependencies still satisfied after `recalculate` |
| `recalculate.test.ts` | I-01 | Demo-project fixture matches stored snapshot |
| | I-02 | 500 rows / 600 deps completes < 50 ms locally (CI threshold 250 ms) |
| | I-03 | Inputs are not mutated (deep-frozen fixtures) |
| | I-04 | Shuffled input order → identical output |
