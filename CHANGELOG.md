# Changelog

All notable changes to ProjectSheet will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.0.0] - 2026-12-24

Initial local-first open-source release of **ProjectSheet** — spreadsheet-first project management with a hierarchical Grid, synchronized SVG Gantt chart, and Kanban board backed by a single SQLite file.

### Added

- **Workspace, Sidebar & Templates:** Folder and sheet CRUD, drag-and-drop reorder/move via fractional indexing, 4 starter templates (`blank`, `project-plan-gantt`, `simple-task-tracker`, `kanban-board`), and automatic first-run SQLite creation, Drizzle migration, and demo workspace seeding (`My Workspace → Demo Projects`).
- **Dynamic Columns & Column Mapping:** 10 column types (`TEXT`, `NUMBER`, `CHECKBOX`, `URL`, `SINGLE_SELECT`, `MULTI_SELECT`, `DATE`, `DURATION`, `PREDECESSOR`, `PROGRESS`), per-sheet Column Mapping, number/select option editors, column hiding/reordering/resizing, and safe type conversion with preview.
- **Hierarchical Sections & Auto-Rollups:** Arbitrary nesting depth with indent/outdent (`Ctrl/Cmd+]` / `Ctrl/Cmd+[`), drag-and-drop reordering, expand/collapse persistence, and read-only parent rollups for Start Date, End Date, Duration, % Complete (`SIMPLE` and `DURATION_WEIGHTED`), and optional Auto-Status Rollup.
- **Pure Scheduling Engine (`src/engine/`):** Zero-dependency scheduling and rollup core with ≥ 90% enforced Vitest line coverage — configurable Working Days calendar, bi-directional nullable date/duration sync, Finish-to-Start (FS) dependencies with lag/lead, DAG cycle validation, ASAP forward pass, lag adjustment on manual moves, date shifting, and critical path calculation.
- **Grid, Synchronized Gantt, Kanban & Row Detail Drawer:** Virtualized Grid (`ROW_HEIGHT = 36`, inline editors, keyboard navigation, bulk actions) structurally synchronized with a custom SVG Gantt chart (Day/Week/Month/Quarter zoom, Today line, bar drag/resize, milestones, FS connector drag, arrow delete, Auto-Schedule & Critical Path toggles), Kanban board (drag-and-drop + keyboard "Move to…" menu, auto-complete on Done, hide parent rows), and Row Detail Drawer (fields, structured predecessors, safe Markdown notes, validated reference links).
- **Search, Sort, Filters & Saved Views:** Case-insensitive search, sibling-safe sorting (up to 3 keys), `ALL`/`ANY` filter builder preserving muted ancestor context, and persisted Saved Filter Views.
- **Visual Alerts & Conditional Formatting:** Built-in Overdue, Due soon, and Complete indicators across Grid/Gantt/Kanban plus ordered row- and cell-level conditional formatting rules.
- **Import, Export & Duplication:** CSV and XLSX export (Excel outline grouping, indented primary text, real dates, formula-injection mitigation), 3-step CSV/XLSX import wizard (`≤ 10 MB`, `≤ 5,000` rows), and Sheet Duplication with working-day-aware date shifting.
- **Autosave, Undo/Redo, Accessibility & Responsive Fallbacks:** Optimistic client updates persisted through atomic SQLite `SheetOp` transactions, 100-step in-memory undo/redo per sheet, WCAG 2.1 AA badge/alert contrast and keyboard accessibility, Grid/Kanban fallback below `1024 px`, and off-canvas sidebar below `768 px`.
- **Open-Source Packaging, Docker & CI:** `output: 'standalone'` Next.js build, multi-stage `Dockerfile` (`node:22-bookworm-slim`), `docker-compose.yml` (`127.0.0.1:3000`, `./data:/app/data`, `/api/health` healthcheck), `.dockerignore`, `README.md`, `CONTRIBUTING.md`, GitHub issue/PR templates, and GitHub Actions CI (`ubuntu-latest` + `windows-latest`).

### Verification & Acceptance Criteria ([docs/PRD.md §9](./docs/PRD.md#9-acceptance-criteria))

Automated verification on `2026-12-24` (Windows, Node.js `v22.15.0`, Docker `28.4.0`):

- **Unit & integration tests:** `66` test files / `605` tests passing (`npm run check`, `npm run test:coverage`).
- **Coverage threshold:** `src/engine/**` **96.24%** lines (enforced ≥ 90% in `vitest.config.ts`).
- **Production build:** `npm run build` clean with 17 dynamic routes and 0 warnings.
- **Live Docker round-trip:** `docker compose build`, `up -d` (`healthy` on `127.0.0.1:3000`), persistence verified across `down && up -d`, and clean `down`.
- **Performance benchmarks:** Automated Node/SQLite results recorded in [docs/PERFORMANCE.md](./docs/PERFORMANCE.md); live Chrome DevTools profiling slots remain open there.
- **Live GitHub Actions CI:** Workflow configured in `.github/workflows/ci.yml`; first live run on GitHub (`ubuntu-latest` + `windows-latest`) executes on push.

Status legend: **Automated** = verified by Vitest/integration/Docker tests; **Core tested · manual browser pending** = underlying pure logic, store, or API tests pass, interactive browser walkthrough not yet recorded.

#### Workspace & Sheets

- [x] `AC-WS-01` — Automated (DB auto-migration & demo seed tests; standalone `PORT=3099` `/api/health` smoke test). _Manual fresh-clone walkthrough on macOS/Linux pending._
- [ ] `AC-WS-02` — Core tested · manual browser pending (folder/sheet CRUD API integration & `sidebar-tree` tests pass).
- [x] `AC-SH-01` — Automated (template creation API integration tests for all 4 templates).
- [x] `AC-SH-02` — Automated (duplicate sheet Monday date-shift integration & unit tests).

#### Columns

- [ ] `AC-COL-01` — Core tested · manual browser pending (`column-ops` & `column-management` store tests pass).
- [ ] `AC-COL-02` — Core tested · manual browser pending (`type-conversion` & `column-ops` tests pass; dialog preview manual check pending).
- [ ] `AC-COL-03` — Core tested · manual browser pending (primary column protection unit tests pass; horizontal pin manual check pending).
- [ ] `AC-COL-04` — Core tested · manual browser pending (`column-mapping` & `sheet-settings-ops` gating tests pass).

#### Hierarchy

- [ ] `AC-HIER-01` — Core tested · manual browser pending (`tree-ops` indent/outdent tests pass).
- [ ] `AC-HIER-02` — Core tested · manual browser pending (`visible-rows` & `tree-ops` collapse tests pass).
- [ ] `AC-HIER-03` — Core tested · manual browser pending (`validateHierarchyMove` & `resolveRowDropTarget` cycle rejection tests pass).
- [ ] `AC-HIER-04` — Core tested · manual browser pending (engine rollup & `READ_ONLY_CELL` tests pass).
- [x] `AC-HIER-05` — Automated (engine rollup `SIMPLE` vs `DURATION_WEIGHTED` tests).
- [x] `AC-HIER-06` — Automated (engine & adapter Auto-Status Rollup tests).
- [ ] `AC-HIER-07` — Core tested · manual browser pending (engine duration-0 & `gantt-bar-geometry` diamond tests pass).

#### Dates

- [x] `AC-DATE-01` — Automated (engine `sync` & `calendar` tests for Working Days ON/OFF).
- [ ] `AC-DATE-02` — Core tested · manual browser pending (engine nullable dates & bar-geometry omission tests pass).
- [ ] `AC-DATE-03` — Core tested · manual browser pending (engine `END_BEFORE_START` & cell-edit tests pass).

#### Grid

- [ ] `AC-GRID-01` — Core tested · manual browser pending (`grid-navigation` unit tests pass).
- [ ] `AC-GRID-02` — Core tested · manual browser pending (`tree-ops` & `row-crud` store tests pass).
- [x] `AC-GRID-03` — Automated (`tree-ops` & `apply-ops` single-row write tests).
- [ ] `AC-GRID-04` — Core tested · manual browser pending (`predecessor-edit` & `predecessor-text` tests pass).
- [ ] `AC-GRID-05` — Core tested · manual browser pending (`predecessor-edit` error formatting tests pass).

#### Gantt

- [ ] `AC-GANTT-01` — Core tested · manual browser pending (500-row virtualization & timeline tests pass; live visual scroll check pending).
- [ ] `AC-GANTT-02` — Core tested · manual browser pending (`gantt-drag-math` tests for both Auto-Schedule states pass).
- [ ] `AC-GANTT-03` — Core tested · manual browser pending (`gantt-drag-math` resize & lag-adjust tests pass).
- [ ] `AC-GANTT-04` — Core tested · manual browser pending (`gantt-dependency-geometry` connect/cycle tests pass).
- [ ] `AC-GANTT-05` — Core tested · manual browser pending (`sheet-settings-ops` demo critical path test passes).
- [ ] `AC-GANTT-06` — Core tested · manual browser pending (`timeline` tests for all 4 zoom levels & Today center pass).

#### Kanban & Drawer

- [ ] `AC-KAN-01` — Core tested · manual browser pending (`kanban-ops` auto-complete & undo tests pass).
- [ ] `AC-KAN-02` — Core tested · manual browser pending (`kanban-ops` parent-row hiding & breadcrumb tests pass).
- [ ] `AC-DRW-01` — Core tested · manual browser pending (`row-detail-ops` URL allowlist & notes tests pass; live preview check pending).

#### Alerts, Filters, Import/Export

- [ ] `AC-ALERT-01` — Core tested · manual browser pending (`alerts` boundary tests pass).
- [ ] `AC-ALERT-02` — Core tested · manual browser pending (`formatting` precedence & `/rules` API tests pass).
- [ ] `AC-FILT-01` — Core tested · manual browser pending (`visible-rows`, `filter-ops`, & `/filters` API tests pass).
- [x] `AC-IO-01` — Automated (CSV/XLSX export tests incl. outline levels & formula-injection prefixing). _Visual Excel/LibreOffice check pending._
- [x] `AC-IO-02` — Automated (`POST /api/import/parse` & `POST /api/import/commit` demo XLSX round-trip test).

#### Autosave & Undo

- [ ] `AC-UNDO-01` — Core tested · manual browser pending (`sheet-store` & `/ops` integration tests pass).
- [ ] `AC-UNDO-02` — Core tested · manual browser pending (`sheet-store` retry & rollback unit tests pass).
- [ ] `AC-UNDO-03` — Core tested · manual browser pending (`inverse-ops` & `undo-stack` tests pass across all op types).

#### Non-Functional & Open Source

- [x] `AC-NFR-01` — Automated locally (`npm run check` green; `src/engine/**` **96.24%** lines ≥ 90%). _First live GitHub Actions run pending push._
- [x] `AC-NFR-02` — Automated Node/SQLite benchmarks (`I-02` passes; `recalculate` **6.71 ms** median in [docs/PERFORMANCE.md](./docs/PERFORMANCE.md)). _Live Chrome DevTools scroll/load profile pending._
- [ ] `AC-NFR-03` — Core tested · manual browser pending (`responsive-view` 100% coverage; device-width browser check pending).
- [x] `AC-OSS-01` — Automated (live `docker compose build`, `up -d` `healthy` on `127.0.0.1:3000`, `./data` persistence across `down && up -d`, `README.md` verified).
