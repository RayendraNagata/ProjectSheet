# ProjectSheet — Product Requirements Document (PRD)

> Status: **Locked for v1** · Last updated: 2026-12-24
> Related: [ARCHITECTURE](./ARCHITECTURE.md) · [DATA_MODEL](./DATA_MODEL.md) · [SCHEDULING_ENGINE](./SCHEDULING_ENGINE.md) · [ROADMAP](./ROADMAP.md)

---

## 1. Vision

**ProjectSheet** is an open-source, lightweight, **spreadsheet-first** project management app inspired by Smartsheet. It gives you a fast grid with hierarchical sections, a synchronized interactive Gantt chart, and a Kanban board, all backed by the same sheet data. It runs entirely on your machine: `git clone`, one command, and you are planning. No accounts, no cloud, no Agile ceremony.

**Product pillars**
1. **Spreadsheet speed:** inline editing, keyboard navigation, instant optimistic saves.
2. **Structure without bureaucracy:** arbitrarily nested sections and subtasks (*phase → task → subtask*) with automatic rollups. No Epics, Stories, or Sprints.
3. **Visual scheduling:** drag-to-schedule Gantt with Finish-to-Start dependencies, auto-scheduling, and critical path.
4. **Local-first & hackable:** one SQLite file, strict TypeScript, a pure and tested scheduling engine.

---

## 2. Target Users

| Persona | Need | What ProjectSheet gives them |
|---|---|---|
| **Solo developer / freelancer** | Plan a project or client engagement quickly | Template → Gantt in seconds, nothing to sign up for |
| **Small team lead (2–10 people)** | One shared plan on a lead's machine or an internal box | Sections, dependencies, status board, CSV/XLSX hand-off |
| **Project manager tired of heavy tools** | Smartsheet-like planning without licenses or Jira complexity | Familiar grid + Gantt, hierarchy rollups, critical path |
| **Open-source contributor** | A clean, typed codebase to extend | Documented architecture, pure engine with Vitest suite |

"Assigned To" is a plain text column: there are no user accounts.

---

## 3. Goals & Non-Goals

### 3.1 Goals (v1)
- G1: Clone-and-run in **one command** with demo data that shows every core feature.
- G2: Multi-level hierarchy with parent auto-rollup for dates, duration, % complete, and (optionally) status.
- G3: An interactive Gantt synchronized row-for-row with the grid, with FS dependencies, auto-scheduling, and critical path.
- G4: Fully dynamic columns, mapped to semantic features through a per-sheet **Column Mapping**.
- G5: Smooth with **500+ rows** per sheet.
- G6: Data portability through CSV/XLSX import and export.

### 3.2 Explicit Non-Goals (must NOT be built)
- ❌ Agile/Scrum concepts: Epics, User Stories, Story Points, Backlog Grooming, Sprints, Velocity, Burndown Charts.
- ❌ Authentication, user accounts, sessions, RBAC/permissions, sharing, enterprise audit logs.
- ❌ Real-time multiplayer (CRDT, WebSockets, presence). A single user with atomic local saves is enough.
- ❌ Cloud hosting, external databases, or third-party services required to run.
- ❌ Dependency types other than Finish-to-Start (SS/FF/SF are rejected with a clear message), resource leveling, holidays calendars, baselines, formulas (all post-v1 candidates, §11).

---

## 4. Locked Decisions

| # | Decision | Detail |
|---|---|---|
| LD-1 | **Single user, no login** | App opens straight into the workspace; no user/session tables |
| LD-2 | **Workspace → Folder → Sheets** | Sidebar tree; one workspace in v1, one folder level, sheets may sit at root |
| LD-3 | **Dynamic columns + Column Mapping** | 10 column types; `view_configs` maps semantic slots (`primaryColId`, `startDateColId`, `endDateColId`, `durationColId`, `percentCompleteColId`, `predecessorColId`, `statusColId`, `kanbanGroupByColId`, `doneOptionIds`, status option IDs) |
| LD-4 | **Interactive Gantt + auto-scheduling** | FS with lag/lead, forward pass, Auto-Schedule toggle, DAG validation, Critical Path toggle |
| LD-5 | **Local-first stack** | TypeScript strict, Next.js App Router, React, Tailwind CSS, shadcn/ui, TanStack Table, custom SVG Gantt, SQLite `./data/smartsheet.db` via Drizzle (auto-migrate + seed), Vitest |

Column types (exact enum values): `TEXT`, `NUMBER` (format `PLAIN` / `PERCENT` / `CURRENCY`), `CHECKBOX`, `URL`, `SINGLE_SELECT`, `MULTI_SELECT`, `DATE`, `DURATION`, `PREDECESSOR`, `PROGRESS`.

---

## 5. Functional Requirements

### 5.1 Workspace & Sidebar
- FR-WS-1: On launch, open the last visited sheet (stored in `localStorage`), else the first sheet; with no sheets, show an empty state with "New Sheet".
- FR-WS-2: Sidebar tree shows folders (collapsible) and sheets; root-level sheets are listed below folders.
- FR-WS-3: Create, rename, delete folders; delete asks for confirmation and lists how many sheets will be deleted.
- FR-WS-4: Create, rename, delete, and move sheets between folders/root; reorder folders and sheets by drag-and-drop (fractional positions).
- FR-WS-5: Sidebar collapses to an off-canvas drawer below `md` (768 px).

### 5.2 Sheets, Templates & Duplication
- FR-SH-1: **New Sheet** dialog: name, destination folder, and template.

| `TemplateId` | Name | Columns (type) | Mapping & settings |
|---|---|---|---|
| `blank` | Blank Sheet | Name (`TEXT`, primary) | primary only; one empty row; `activeView = 'GRID'` |
| `project-plan-gantt` | Project Plan with Gantt | Task Name (`TEXT`, primary), Status (`SINGLE_SELECT`: Not Started·gray, In Progress·blue, Blocked·red, Done·green), Assigned To (`TEXT`), Start Date (`DATE`), End Date (`DATE`), Duration (`DURATION`), Predecessors (`PREDECESSOR`), % Complete (`PROGRESS`), Priority (`SINGLE_SELECT`: Low·gray, Medium·amber, High·red) | all schedule slots mapped; `statusColId` and `kanbanGroupByColId` = Status; `doneOptionIds = [Done]`; status option IDs set; Working Days ON; Auto-Schedule ON; Auto-Status Rollup ON; `activeView = 'GANTT'` |
| `simple-task-tracker` | Simple Task Tracker | Task (`TEXT`, primary), Status (same options), Assigned To (`TEXT`), Due Date (`DATE`), Priority (`SINGLE_SELECT`), Tags (`MULTI_SELECT`) | `endDateColId` = Due Date; `statusColId` = `kanbanGroupByColId` = Status; `doneOptionIds = [Done]`; `activeView = 'GRID'` |
| `kanban-board` | Kanban Board | Card (`TEXT`, primary), Stage (`SINGLE_SELECT`: To Do·gray, In Progress·blue, Review·purple, Done·green), Assigned To (`TEXT`), Due Date (`DATE`), Tags (`MULTI_SELECT`), % Complete (`PROGRESS`) | `kanbanGroupByColId` = `statusColId` = Stage; `doneOptionIds = [Done]`; `endDateColId`, `percentCompleteColId` mapped; `activeView = 'KANBAN'` |

- FR-SH-2: **Duplicate Sheet**: new name, destination folder, *include rows* (yes/no), and optional **new project start date**. If a date is given, all schedule dates shift so the earliest start equals it (working-day aware), all other `DATE` columns shift by the same calendar offset, dependencies are preserved, and rollups are recomputed ([SCHEDULING_ENGINE §11](./SCHEDULING_ENGINE.md#11-date-shift-for-duplicate-sheet-shiftts)). Saved filters and conditional rules are copied.
- FR-SH-3: **Sheet Settings** dialog with tabs: *Scheduling* (Working Days toggle + weekday picker, Auto-Schedule, % Complete rollup mode `SIMPLE`/`DURATION_WEIGHTED`, Auto-Status Rollup, due-soon days), *Column Mapping* (selects filtered by allowed type, see [DATA_MODEL §7.2](./DATA_MODEL.md#72-type-constraints)), *Kanban* (done options, auto-complete on done, hide parent rows).
- FR-SH-4: View switcher: **Grid**, **Gantt** (split Grid + Gantt), **Kanban**; the choice persists per sheet (`activeView`). Views missing a required mapping show a "Map columns to enable" call to action.

### 5.3 Dynamic Columns
- FR-COL-1: Add a column (left/right of any column) with name and type; names unique per sheet (case-insensitive).
- FR-COL-2: Rename, reorder (drag headers), resize (drag edge; min 48, max 1200 px), hide/show (column menu + "Hidden columns" toolbar menu), delete (confirmation).
- FR-COL-3: The primary column is always `TEXT`, cannot be deleted or hidden, is always shown first, and is sticky on horizontal scroll.
- FR-COL-4: **Change type** with a preview of how many values convert vs. become empty, following [DATA_MODEL §10](./DATA_MODEL.md#10-safe-column-type-conversion). Undoable.
- FR-COL-5: `NUMBER` format options: plain / percent / currency (ISO code, decimals 0–6).
- FR-COL-6: `SINGLE_SELECT` / `MULTI_SELECT` option editor: add, rename, recolor (10 `ColorToken`s), reorder, delete. Values render as colored badges.
- FR-COL-7: At most one `PREDECESSOR` column per sheet; it is automatically mapped as `predecessorColId`.
- FR-COL-8: Deleting or retyping a mapped column clears that mapping slot and shows a warning toast.

### 5.4 Hierarchical Sections & Subtasks (Smartsheet-style)
ProjectSheet has **no Epics or Stories**. Structure comes from plain parent–child row nesting, like Smartsheet sections and subsections.

*Example:*
```
1  1. Analysis                      ← parent (section)
2     Requirement Gathering         ← child
3     Stakeholder Interviews
4     System Spec Draft             ← child that is itself a parent
5        Functional Spec            ← sub-task
6        Technical Spec
7     Analysis Sign-off  ◆          ← milestone (duration 0)
8  2. Design
…
```

- FR-HIER-1: **Arbitrary depth** nesting in every sheet.
- FR-HIER-2: **Indent / Outdent** via toolbar buttons and `Ctrl/Cmd+]` / `Ctrl/Cmd+[`; multi-row selection supported. Semantics in [ARCHITECTURE §8](./ARCHITECTURE.md#8-hierarchy-operations) (outdent preserves visual order).
- FR-HIER-3: **Expand/collapse chevron** on each parent in the primary column; collapse state persists; toolbar "Expand all / Collapse all".
- FR-HIER-4: Parent rows are visually distinct: **bold** primary text, subtle row tint, child count on hover, and a **summary bracket bar** on the Gantt.
- FR-HIER-5: A row can never be moved inside its own subtree (`CYCLE_HIERARCHY`).
- FR-HIER-6: **Parent auto-rollup** (mapped columns become **read-only** on parent rows, shown with a lock icon on hover):
  - Start Date = MIN of descendants' start dates.
  - End Date = MAX of descendants' end dates.
  - Duration = span of rolled-up start → end, respecting Working Days.
  - % Complete = `SIMPLE` average or `DURATION_WEIGHTED` average (default) of children, per sheet setting.
  - Optional **Auto-Status Rollup**: all children done → *Done*; any child started → *In Progress*; else *Not Started* (option IDs configured in mapping).
- FR-HIER-7: Deleting a parent deletes its subtree after a confirmation that states the descendant count. Undo restores everything.
- FR-HIER-8: **Milestones:** a row with Duration `0` renders as a ◆ diamond on the Gantt. (A row whose start equals its end with Duration 1 is a one-day task, see [SCHEDULING_ENGINE A-SE-1](./SCHEDULING_ENGINE.md#4-working-days-calculator-calendarts).)

### 5.5 Dates, Durations & Working Days
- FR-DATE-1: Per-sheet **Working Days** toggle (default ON) with a configurable working-weekday set (default Mon–Fri). When ON, durations and lags count working days. When OFF, they count calendar days.
- FR-DATE-2: Start, End, and Duration are **all optional**. Partial data never produces validation errors; rows without both dates simply show no Gantt bar.
- FR-DATE-3: **Bi-directional sync**: Start + End → Duration; Start + Duration → End; End + Duration → Start; full rules in [SCHEDULING_ENGINE §5](./SCHEDULING_ENGINE.md#5-bi-directional-nullable-dateduration-sync-syncts). End before Start is rejected inline (`END_BEFORE_START`).
- FR-DATE-4: Date cells use a date picker plus typed `YYYY-MM-DD` input; display format follows the browser locale.

### 5.6 Interactive Grid
- FR-GRID-1: Visible **row numbers** (display numbers, 1-based pre-order) in a gutter with a multi-select checkbox, drag handle, and drawer icon.
- FR-GRID-2: Inline editing per type: text input, number input, checkbox toggle (Space/click), URL input with clickable link, select dropdown with search, multi-select popover, date picker, duration integer input, predecessor text input with inline parse errors, progress 0–100 input with bar.
- FR-GRID-3: **Keyboard navigation** per §8; `Enter` commits and moves down, `Tab`/`Shift+Tab` commit and move right/left, `Esc` cancels.
- FR-GRID-4: Row actions: insert above/below, duplicate (with subtree, no dependencies), delete; via row context menu and shortcuts.
- FR-GRID-5: **Bulk actions** on checked rows: delete, set a `SINGLE_SELECT` value (e.g., bulk status update), indent/outdent. Each bulk action is one undo step.
- FR-GRID-6: **Drag-and-drop row reordering** with a depth-aware drop indicator; hierarchy-safe; one row write per move (fractional indexing).
- FR-GRID-7: Search box, column sorting (header click / menu; up to 3 keys), filter builder, and **Saved Filter Views** (§5.11).
- FR-GRID-8: Sticky primary column + resizable widths persisted per column.
- FR-GRID-9: Parent rollup cells and auto-calculated fields are visibly read-only.

### 5.7 Synchronized Gantt / Timeline
- FR-GANTT-1: Split screen: Grid left, Gantt right, resizable splitter; **identical row heights (36 px)** and **structurally synchronized vertical scrolling** through one shared scroll container and virtualizer ([ARCHITECTURE §10](./ARCHITECTURE.md#10-gridgantt-layout-scroll-sync--virtualization)).
- FR-GANTT-2: Zoom: **Day / Week / Month / Quarter**; vertical **Today** line; **Jump to Today** button.
- FR-GANTT-3: Leaf bars with inline % Complete fill and status color; parent **summary bracket** bars; **milestone diamonds**.
- FR-GANTT-4: **Drag bar** to shift (duration kept); **resize left/right edges** to change start/end (duration recalculated); snapping to days (working days when enabled).
- FR-GANTT-5: **Drag a connector** from one bar's end handle to another bar to create an FS dependency (lag 0); invalid links (cycle, parent successor, ancestor/descendant) are rejected with a message. Arrows are SVG elbows; click to select, `Delete` to remove.
- FR-GANTT-6: **Auto-Schedule** toggle in the toolbar: when ON, moving a predecessor moves successors (ASAP); manually moving a dependent task adjusts its lag ([SCHEDULING_ENGINE §6.4](./SCHEDULING_ENGINE.md#64-manual-moves-of-dependency-driven-rows-lag-adjustts)). When OFF, bars move freely.
- FR-GANTT-7: **Highlight Critical Path** toggle colors critical bars and driving arrows red.
- FR-GANTT-8: Rows without complete dates show no bar; parent bars are not draggable.

### 5.8 Kanban View
- FR-KAN-1: Board grouped by any `SINGLE_SELECT` column (`kanbanGroupByColId`), with lanes in option order plus a "No value" lane.
- FR-KAN-2: Drag cards across lanes to update the mapped column; if *auto-complete on done* is ON and the target option is in `doneOptionIds`, % Complete is set to 100 for leaf rows.
- FR-KAN-3: Cards show primary text, **parent breadcrumb badge**, due/end date with alert color, progress bar, and tags.
- FR-KAN-4: **Hide parent/summary rows** toggle (default ON) so only actionable leaf tasks appear.
- FR-KAN-5: Search and active filters apply to the board; clicking a card opens the Row Detail Drawer.

### 5.9 Row Detail Drawer
- FR-DRW-1: Right-side slide-over opened from the grid gutter icon, `Shift+Space`, or a Kanban card.
- FR-DRW-2: Shows breadcrumb, all column fields (same editors and read-only rules), a **Predecessors** editor (pick row + lag), **Markdown notes** (write/preview; no raw HTML), and **reference links** (URL + optional label; e.g. Drive, Figma, GitHub).
- FR-DRW-3: Changes auto-save like grid edits and are undoable.

### 5.10 Visual Alerts & Conditional Formatting
- FR-ALERT-1: Built-in alerts (toggle `showAlerts`, requires mapped End Date): **Overdue** (end < today and not complete), **Due soon** (end within `dueSoonDays`, default 2, and not complete), **Complete** (% Complete ≥ 100 or status in `doneOptionIds`). Shown as a colored left stripe, icon, and end-date text color in Grid, a bar outline in Gantt, and a date color on Kanban cards.
- FR-ALERT-2: **Conditional formatting rules** per sheet: `If [Column] [Operator] [Value] → highlight Row or Cell` with background/text color, bold, strikethrough; ordered, enable/disable, operators per [DATA_MODEL §9](./DATA_MODEL.md#9-filters--conditional-formatting-types-srclibsheetconditionsts).

### 5.11 Search, Sort, Filter & Saved Views
- FR-FILT-1: Search filters rows by text across visible columns; matches keep their ancestors visible (muted) for context.
- FR-FILT-2: Filter builder with ALL/ANY match, up to 20 conditions; sort up to 3 keys within siblings (hierarchy preserved).
- FR-FILT-3: Save current filter + sort as a named **Saved Filter View**; switch, rename, update, delete views.
- FR-FILT-4: While search/filter/sort is active, drag reordering and indent/outdent are disabled with an explanatory tooltip.

### 5.12 Import / Export
- FR-IO-1: **Export CSV** and **Export XLSX**. XLSX keeps hierarchy (outline levels + indented primary text), readable column widths, real dates, and percent formats; both include `Outline Level`, `Notes`, `Links`.
- FR-IO-2: **Import CSV/XLSX** (≤ 10 MB, ≤ 5,000 rows) through a wizard: upload → preview & map columns (name, type, mapping role) → hierarchy option → confirm. Creates a new sheet; reports values that could not be converted.

### 5.13 Autosave, Undo/Redo
- FR-UNDO-1: Every edit saves automatically and optimistically; a toolbar indicator shows Saving… / Saved / Couldn't save; failed saves roll back with a toast.
- FR-UNDO-2: **Undo / Redo** (`Ctrl/Cmd+Z`, `Ctrl/Cmd+Y` or `Ctrl/Cmd+Shift+Z`) for all sheet-content edits (cells, rows, hierarchy, columns, dependencies, scheduling settings, mapping); history of 100 steps per sheet, cleared on reload ([ARCHITECTURE §6](./ARCHITECTURE.md#6-undo--redo)).

---

## 6. Non-Functional Requirements

| ID | Requirement |
|---|---|
| NFR-1 | **Optimistic UI:** cell commit → visual update < 50 ms; background persistence; rollback on failure |
| NFR-2 | **Pure engine:** `src/engine/` has no React/Next/Drizzle/SQLite imports and ≥ 90 % Vitest line coverage |
| NFR-3 | **Performance:** smooth scrolling and editing with 500 rows (budgets in [ARCHITECTURE §17](./ARCHITECTURE.md#17-performance--responsive-strategy)) |
| NFR-4 | **Desktop-first responsive:** split Grid + Gantt at ≥ 1024 px; Grid/Kanban fallback below |
| NFR-5 | **Developer experience:** `npm install && npm run dev` performs auto-migration and demo seeding; optional `docker compose up` |
| NFR-6 | **Accessibility:** full keyboard operation of the grid; visible focus rings; ARIA grid roles (`role="grid"`, `row`, `gridcell`, `aria-rowindex`, `aria-level`, `aria-expanded`); color is never the only signal (alerts also use icons); WCAG AA contrast for badge colors |
| NFR-7 | **Security:** binds to `127.0.0.1` by default; input validation at every API boundary; Markdown without raw HTML; URL protocol allowlist; CSV formula-injection mitigation |
| NFR-8 | **Data safety:** every ops batch is one SQLite transaction; no partial writes; DB is a single portable file |
| NFR-9 | **Code quality:** TypeScript strict, ESLint clean, `npm run check` green on CI |

---

## 7. Key User Flows

### 7.1 First Run
```mermaid
flowchart LR
    A["git clone + npm install && npm run dev"] --> B["Open http://127.0.0.1:3000"]
    B --> C["DB auto-created, migrated, demo seeded"]
    C --> D["Website Redesign plan opens in Gantt view"]
    D --> E["User explores hierarchy, dependencies, Kanban"]
```

### 7.2 Plan a Project from a Template
1. Sidebar → **New Sheet** → *Project Plan with Gantt* → name "Mobile App v2".
2. Type section rows ("1. Analysis", "2. Design"), then task rows below each; select tasks → `Ctrl+]` to indent.
3. Enter Start Date + Duration on tasks; End Dates fill automatically; section rows roll up.
4. Type `3FS+2d` in a Predecessors cell (or drag a connector in the Gantt); the successor shifts automatically.
5. Toggle **Highlight Critical Path**; drag a critical task and watch successors move.

### 7.3 Run Work on the Board
1. Switch to **Kanban** (grouped by Status, parents hidden).
2. Drag "Wireframes" to *Done* → % Complete becomes 100 → parent "2. Design" % Complete and status roll up.
3. Click a card → Drawer → add a Figma link and Markdown notes.

### 7.4 Reuse a Plan
1. Sheet menu → **Duplicate** → "Mobile App v3", include rows, new start date `2027-03-01`.
2. All tasks shift so the project starts 2027-03-01 (weekends respected), dependencies intact.

### 7.5 Hand-off
1. **Export XLSX** → stakeholders see an indented, outlined spreadsheet.
2. Receive a CSV back → **Import** → map columns → new sheet created.

---

## 8. Keyboard Shortcuts (Grid)

`Ctrl` = `Cmd` on macOS.

| Shortcut | Action |
|---|---|
| Arrow keys | Move active cell |
| `Tab` / `Shift+Tab` | Commit & move right / left |
| `Enter` | Start editing; when editing, commit & move down |
| `F2` | Start editing (caret at end) |
| `Esc` | Cancel edit / close menu / cancel Gantt drag |
| Typing a character | Start editing, replacing content |
| `Delete` / `Backspace` | Clear selected cell(s) (non-read-only) |
| `Space` | Toggle checkbox cell |
| `Ctrl+]` / `Ctrl+[` | Indent / Outdent selected rows |
| `Ctrl+Enter` | Insert row below |
| `Shift+Space` | Open Row Detail Drawer for active row |
| `Ctrl+Z` / `Ctrl+Y` / `Ctrl+Shift+Z` | Undo / Redo / Redo |
| `Ctrl+F` (focus in sheet) | Focus sheet search |

---

## 9. Acceptance Criteria

Each criterion is verifiable manually against the demo seed or by an automated test. Roadmap tasks reference these IDs.

**Workspace & Sheets**
- AC-WS-01: A fresh clone with no `./data/smartsheet.db` starts with `npm install && npm run dev`; the first page load creates the DB, applies migrations, and seeds "My Workspace" → "Demo Projects" with 3 sheets.
- AC-WS-02: Folders and sheets can be created, renamed, reordered, moved, and deleted; changes persist after a full page reload.
- AC-SH-01: Each of the 4 templates creates a sheet with exactly the columns and mapping listed in FR-SH-1.
- AC-SH-02: Duplicating the demo plan with a new start date that is a Monday yields an earliest start equal to that date, unchanged durations, the same dependency count, and recomputed parent rollups.

**Columns**
- AC-COL-01: Add, rename, reorder, resize, hide/show, and delete columns; all persist after reload; duplicate names are rejected.
- AC-COL-02: Converting a `TEXT` column containing `"5"`, `"abc"`, `"12%"` to `NUMBER` shows a preview "2 convert, 1 empty" and yields `5`, empty, `12`; undo restores the original text.
- AC-COL-03: The primary column cannot be deleted, hidden, or retyped; it stays pinned when scrolling horizontally.
- AC-COL-04: Deleting the mapped Start Date column disables the Gantt view with a "Map columns to enable" prompt.

**Hierarchy**
- AC-HIER-01: Rows can be nested at least 5 levels deep via indent; outdent preserves the visual row order.
- AC-HIER-02: Collapsing a parent hides its descendants in both Grid and Gantt; the state persists after reload.
- AC-HIER-03: Dragging a parent into one of its own descendants is refused with a message; no data changes.
- AC-HIER-04: A parent's Start/End equal the MIN/MAX of descendants; its Duration equals the working-day span; its cells on mapped columns cannot be edited.
- AC-HIER-05: With children (1d, 0%) and (3d, 100%), parent % Complete is 75 in `DURATION_WEIGHTED` mode and 50 in `SIMPLE` mode.
- AC-HIER-06: With Auto-Status Rollup ON, marking the last child *Done* sets the parent to *Done*; setting one child *In Progress* from all *Not Started* sets the parent to *In Progress*.
- AC-HIER-07: Setting a task's Duration to `0` renders a diamond milestone at its date.

**Dates**
- AC-DATE-01: With Working Days ON, Start `2027-01-08` (Fri) + Duration `2` yields End `2027-01-11` (Mon); with it OFF, End `2027-01-09`.
- AC-DATE-02: Rows may have any combination of empty Start/End/Duration without errors; rows lacking both dates show no Gantt bar.
- AC-DATE-03: Entering an End before Start is rejected inline and the previous value is kept.

**Grid**
- AC-GRID-01: Arrow, Tab, Shift+Tab, Enter, Esc, F2 behave per §8 without using the mouse.
- AC-GRID-02: Insert above/below, duplicate, delete row work from the context menu; bulk delete and bulk status update affect all checked rows as one undo step.
- AC-GRID-03: Reordering a row by drag writes exactly one row's `position`/`parent_id` (verified via test on `tree-ops`/`apply-ops`).
- AC-GRID-04: Predecessor text `3FS+2d` creates a dependency on display row 3 with lag 2; after moving row 3 to position 6, the cell shows `6FS+2d` and the dependency is unchanged.
- AC-GRID-05: Typing `5SS` shows "Only Finish-to-Start (FS) dependencies are supported"; typing a cycle shows the cycle path by row number.

**Gantt**
- AC-GANTT-01: Grid and Gantt rows stay pixel-aligned while scrolling 500 rows quickly, in all zoom levels.
- AC-GANTT-02: Dragging a bar by 2 days updates Start/End cells, keeps Duration, and moves FS successors when Auto-Schedule is ON; with Auto-Schedule OFF, successors don't move.
- AC-GANTT-03: Resizing the right edge changes End and Duration; resizing the left edge changes Start and Duration.
- AC-GANTT-04: Dragging a connector from A to B creates `A → B` FS; attempting `B → A` afterward is refused (cycle).
- AC-GANTT-05: Critical Path highlights the zero-float chain of the demo plan; a branch with slack stays uncolored.
- AC-GANTT-06: Today line is visible; Jump to Today centers it; Day/Week/Month/Quarter zoom levels render correct timescale headers.

**Kanban & Drawer**
- AC-KAN-01: Moving a card into *Done* sets the Status cell and (auto-complete ON) % Complete = 100, visible immediately in Grid.
- AC-KAN-02: Parent rows are hidden by default; toggling shows them with breadcrumbs on child cards.
- AC-DRW-01: Notes in Markdown render formatted in preview; a `<script>` tag renders as text; links open in a new tab; `javascript:` URLs are rejected.

**Alerts, Filters, Import/Export**
- AC-ALERT-01: A demo task with End before today and % Complete < 100 shows the Overdue indicator; one due tomorrow shows Due soon.
- AC-ALERT-02: A rule `Priority IS_ANY_OF [High] → row background red` highlights matching rows and updates live when Priority changes.
- AC-FILT-01: A filter `Status IS_ANY_OF [In Progress]` shows matching rows plus muted ancestors; saving it as a view and reloading restores it.
- AC-IO-01: Export XLSX of the demo plan opens in Excel/LibreOffice with outline grouping, indented task names, and readable widths; CSV export opens in any spreadsheet app.
- AC-IO-02: Re-importing the exported XLSX with "preserve hierarchy" recreates the same tree, values, and dependencies.

**Autosave & Undo**
- AC-UNDO-01: Editing a cell then reloading shows the new value with no explicit save.
- AC-UNDO-02: Simulated server failure (stopped server) rolls back the optimistic edit and shows an error toast.
- AC-UNDO-03: Undo/redo works for cell edits, row insert/delete (incl. subtree), indent/outdent, column type change, and dependency edits.

**Non-functional / Open source**
- AC-NFR-01: `npm run check` (typecheck + lint + tests) passes; engine coverage ≥ 90 %.
- AC-NFR-02: With the 500-row sheet from `npm run db:seed:large`, scrolling and editing meet [ARCHITECTURE §17](./ARCHITECTURE.md#17-performance--responsive-strategy) budgets.
- AC-NFR-03: Below 1024 px wide the Gantt option is hidden and Grid/Kanban remain usable.
- AC-OSS-01: README documents prerequisites, one-command setup, Docker option, scripts, and architecture links; `docker compose up` serves the app on `127.0.0.1:3000` with data persisted in `./data`.

---

## 10. Demo Seed Content

"Website Redesign — Project Plan" (template `project-plan-gantt`, ~30 rows, dates relative to the current week):
- Sections **1. Analysis**, **2. Design**, **3. Development**, **4. Testing & Launch**, each with 3–6 tasks; *System Spec Draft* and *Frontend* contain nested sub-tasks (3 levels).
- Milestones: *Analysis Sign-off*, *Design Review*, *Go-Live* (Duration 0).
- FS dependencies across sections, including one `+2d` lag and one `-1d` lead.
- Mixed % Complete and statuses, including one **overdue** task and one **due-soon** task.
- One conditional rule (High priority → red row tint) and one saved filter ("In Progress").

Plus "Task Tracker" (`simple-task-tracker`) and "Team Board" (`kanban-board`) with ~10 sample rows each.

---

## 11. Future (post-v1, not planned)

SS/FF/SF dependency types · holiday calendars · baselines · formulas · copy/paste ranges & fill-down · attachments · multiple workspaces UI · Playwright E2E suite · print/PDF export · optional desktop packaging.

---

## 12. Glossary

| Term | Meaning |
|---|---|
| **Sheet** | A grid of rows and dynamic columns; the unit of Grid/Gantt/Kanban views |
| **Primary column** | Required `TEXT` column hosting hierarchy controls (`primaryColId`) |
| **Parent row / section** | A row with at least one child; its mapped schedule/progress cells are rolled up |
| **Leaf row** | A row without children (an actionable task) |
| **Column Mapping** | Per-sheet `view_configs` slots linking dynamic columns to Gantt, rollup, and Kanban semantics |
| **Display row number** | 1-based pre-order row index shown in the gutter and used in predecessor text |
| **FS dependency** | Finish-to-Start link; successor starts the working day after predecessor ends, plus lag |
| **Lag / Lead** | Positive / negative day offset on a dependency (`+2d` / `-1d`) |
| **Auto-Schedule** | Per-sheet toggle; when ON, dependencies drive successor start dates |
| **Milestone** | Leaf row with Duration 0, drawn as a diamond |
| **Critical path** | Chain of tasks with zero total float that determines the project finish |
