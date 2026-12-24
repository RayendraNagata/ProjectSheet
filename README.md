# ProjectSheet

An open-source, lightweight, **local-first, spreadsheet-first** project management app inspired by Smartsheet. It combines a fast hierarchical **Grid**, a synchronized interactive **Gantt** chart, and a **Kanban** board—all backed by a single local SQLite file (`./data/smartsheet.db`). No accounts, no cloud, and no Agile ceremony.

Licensed under the [MIT License](./LICENSE).

---

## Preview

Screenshots are intentionally omitted until captured from a live build. Place future captures under `docs/screenshots/` and replace the slots below:

| View                      | Planned Capture Path              | What It Shows                                                                                                         |
| ------------------------- | --------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Grid + Synchronized Gantt | `docs/screenshots/grid-gantt.png` | Split view with hierarchical sections, rolled-up parent brackets, milestones, FS dependency arrows, and critical path |
| Kanban Board              | `docs/screenshots/kanban.png`     | Status-grouped lanes with parent breadcrumb badges, due-date alerts, progress bars, and keyboard "Move to…" menu      |
| Row Detail Drawer         | `docs/screenshots/row-drawer.png` | Slide-over editor with dynamic fields, structured predecessors, safe Markdown notes, and reference links              |

---

## Key Features

- **Hierarchical sections & subtasks:** Arbitrary nesting depth with indent/outdent (`Ctrl/Cmd+]` / `Ctrl/Cmd+[`), drag-and-drop reordering, and persistent expand/collapse states.
- **Parent auto-rollups:** Start Date, End Date, Duration, and % Complete (`SIMPLE` or `DURATION_WEIGHTED`) automatically roll up to parent rows, with optional **Auto-Status Rollup**. Rolled-up cells are visibly locked and enforced as read-only.
- **Dynamic columns & Column Mapping:** 10 column types (`TEXT`, `NUMBER`, `CHECKBOX`, `URL`, `SINGLE_SELECT`, `MULTI_SELECT`, `DATE`, `DURATION`, `PREDECESSOR`, `PROGRESS`) with add, rename, reorder, resize, hide/show, select option editors, number formatting (`PLAIN`, `PERCENT`, `CURRENCY`), and safe type conversion previews.
- **Synchronized Grid + Gantt:** Fixed `36 px` rows rendered through one shared vertical scroll container and virtualizer (`@tanstack/react-virtual`). Day, Week, Month, and Quarter zoom levels, Today line, bar drag & edge resize, milestones (duration `0`), configurable **Working Days**, and Finish-to-Start (FS) dependency connectors with lag/lead (`3FS+2d`, `5FS-1d`).
- **Auto-Schedule & Critical Path:** Toggleable ASAP forward-pass scheduling and zero-float critical path highlighting powered by a pure, standalone scheduling engine (`src/engine/`).
- **Kanban board:** Grouped by any `SINGLE_SELECT` column with drag-and-drop and keyboard "Move to…" actions, optional auto-complete to `100%` on Done, and a hide-parent-rows toggle.
- **Row Detail Drawer:** Right-side slide-over with all fields (including hidden columns), a structured predecessor editor, safe Markdown notes (`react-markdown`, no raw HTML), and validated reference links.
- **Search, Sort, Filter Builder & Saved Views:** Case-insensitive search, sibling-safe sorting (up to 3 keys), `ALL`/`ANY` filter rules keeping ancestor rows muted for context, and persisted Saved Filter Views.
- **Visual Alerts & Conditional Formatting:** Built-in Overdue / Due soon / Complete indicators plus ordered row- and cell-level conditional formatting rules.
- **Import, Export & Duplication:** Export CSV or XLSX (with Excel outline grouping, indented primary text, real dates, and formula-injection protection). Import CSV/XLSX via a 3-step wizard (`≤ 10 MB`, `≤ 5,000` rows). Duplicate sheets with optional working-day-aware project date shifting.
- **Optimistic autosave & undo/redo:** Edits paint immediately, save automatically through atomic SQLite transactions, and support 100-step in-memory undo/redo per sheet.

## Explicit Non-Goals (v1)

ProjectSheet intentionally does **not** include:

- Agile/Scrum concepts (Epics, User Stories, Story Points, Sprints, Velocity, or Burndown Charts)
- Authentication, user accounts, sessions, RBAC/permissions, or enterprise audit logs
- Real-time multiplayer (CRDTs, WebSockets, or presence)
- Cloud hosting or external database requirements
- Dependency types other than Finish-to-Start (SS/FF/SF are rejected with a clear message)

See [docs/PRD.md](./docs/PRD.md#32-explicit-non-goals-must-not-be-built) for the full scope.

---

## Prerequisites

- **Node.js ≥ 22 LTS** (`.nvmrc` is set to `22`; required by `better-sqlite3` and `vitest`)
- **npm** (`package-lock.json` is committed)

---

## Quick Start

```bash
git clone <repository-url>
cd ProjectSheet
npm install && npm run dev
```

Open **http://127.0.0.1:3000** in your browser.

On the first request, ProjectSheet automatically:

1. Creates `./data/` if it does not exist.
2. Opens `./data/smartsheet.db` and applies Drizzle migrations from `./drizzle/`.
3. Seeds **My Workspace → Demo Projects** with 3 sample sheets (`Website Redesign — Project Plan`, `Task Tracker`, and `Team Board`).

### Environment Variables

| Variable                 | Default                | Purpose                                                                            |
| ------------------------ | ---------------------- | ---------------------------------------------------------------------------------- |
| `DATABASE_PATH`          | `./data/smartsheet.db` | Override the SQLite database file path (use `:memory:` for in-memory tests).       |
| `PROJECTSHEET_SEED_DEMO` | _(enabled)_            | Set to `false` to skip automatic demo seeding when initializing an empty database. |

---

## Docker (Optional)

Run ProjectSheet in a container with persistent local data:

```bash
docker compose up -d
```

- Served at **http://127.0.0.1:3000** (`127.0.0.1:3000:3000`).
- Database files persist on the host via the `./data:/app/data` volume mount.
- Container health is checked via `GET /api/health`.
- Pass `PROJECTSHEET_SEED_DEMO=false` in the container environment to start without demo sheets.

To stop the container:

```bash
docker compose down
```

---

## npm Scripts

| Script          | Command                                               | Purpose                                                                                            |
| --------------- | ----------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `dev`           | `next dev -H 127.0.0.1`                               | Start the development server on `127.0.0.1:3000`                                                   |
| `build`         | `next build`                                          | Build the production Next.js bundle                                                                |
| `start`         | `next start -H 127.0.0.1`                             | Start the production server on `127.0.0.1:3000`                                                    |
| `typecheck`     | `tsc --noEmit`                                        | Run strict TypeScript type checking                                                                |
| `lint`          | `eslint .`                                            | Run ESLint and enforced module-boundary checks                                                     |
| `format`        | `prettier --write .`                                  | Format files with Prettier (incl. Tailwind class sorting)                                          |
| `test`          | `vitest run`                                          | Run the Vitest unit and integration test suite                                                     |
| `test:watch`    | `vitest`                                              | Run Vitest in watch mode                                                                           |
| `test:coverage` | `vitest run --coverage`                               | Run Vitest with v8 coverage reporting                                                              |
| `check`         | `npm run typecheck && npm run lint && npm run test`   | Full CI quality gate (types, lint, tests)                                                          |
| `db:generate`   | `drizzle-kit generate`                                | Generate a new SQL migration after editing `src/lib/db/schema.ts`                                  |
| `db:migrate`    | `tsx --conditions=react-server scripts/db-migrate.ts` | Apply pending Drizzle migrations (also runs automatically on first DB access)                      |
| `db:seed`       | `tsx --conditions=react-server scripts/db-seed.ts`    | Seed the demo workspace if the database is empty                                                   |
| `db:seed:large` | `tsx --conditions=react-server scripts/seed-large.ts` | Create or replace the 500-row performance benchmark sheet                                          |
| `db:reset`      | `tsx --conditions=react-server scripts/db-reset.ts`   | Delete local DB + WAL/SHM files, re-migrate, and re-seed (respects `PROJECTSHEET_SEED_DEMO=false`) |
| `db:studio`     | `drizzle-kit studio`                                  | Open Drizzle Studio to inspect the SQLite database                                                 |

---

## Data Location, Backup & Reset

- All workspace data lives in a single SQLite file at **`./data/smartsheet.db`** (`data/*.db*` is gitignored; `data/.gitkeep` is kept).
- **WAL mode note:** ProjectSheet configures SQLite with `journal_mode = WAL`, `foreign_keys = ON`, and `busy_timeout = 5000`. While running, SQLite may create `smartsheet.db-wal` and `smartsheet.db-shm` sidecar files.
- **Backup:** Stop the server before copying `./data/smartsheet.db` (or back up `smartsheet.db`, `smartsheet.db-wal`, and `smartsheet.db-shm` together) so your backup is consistent.
- **Reset:** Run `npm run db:reset` to delete `./data/smartsheet.db` (along with `-wal` and `-shm`), re-apply migrations, and re-seed the demo workspace.

---

## Performance Highlights

Measured on the 500-row / 12-column / 600-dependency fixture (`npm run db:seed:large`, Node.js `v22.15.0`, Intel Core i5-13420H):

- Engine `recalculate`: **6.71 ms** median (`< 50 ms` target)
- `applyOpsAndRecalculate` (single non-schedule cell edit): **7.21 ms** median
- `applyOpsAndRecalculate` (cascading start-date edit): **5.47 ms** median
- SQLite `loadBundle` (`:memory:`): **8.24 ms** median

Full methodology, measured results, and pending browser DevTools profiling slots are tracked in [docs/PERFORMANCE.md](./docs/PERFORMANCE.md).

---

## Security

> **Warning:** ProjectSheet binds to **`127.0.0.1`** by default (`dev`, `start`, and Docker port mapping). **There is no authentication or access control.** Do not bind to `0.0.0.0` or expose port `3000` to a network or public reverse proxy unless you place your own authentication layer in front of it—otherwise anyone who can reach the port can read and modify all workspace data.

Built-in local safety measures:

- Zod validation on every API route and import payload
- Parameterized Drizzle ORM queries (no raw interpolated SQL)
- Markdown rendered without raw HTML and no `dangerouslySetInnerHTML`
- URL protocol allowlist (`http:`, `https:`, `mailto:`) rendered with `rel="noopener noreferrer"`
- CSV/XLSX formula-injection prefixing (`'` before leading `=`, `+`, `-`, `@`, tab, or CR)

---

## Architecture & Documentation

- [docs/PRD.md](./docs/PRD.md) — Product requirements, user flows, non-goals, and acceptance criteria
- [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) — System design, API contracts, ops pipeline, layout, and security
- [docs/DATA_MODEL.md](./docs/DATA_MODEL.md) — SQLite schema, domain types, cell formats, and type conversion rules
- [docs/SCHEDULING_ENGINE.md](./docs/SCHEDULING_ENGINE.md) — Pure scheduling math, rollups, critical path, and test matrix
- [docs/PERFORMANCE.md](./docs/PERFORMANCE.md) — 500-row benchmark methodology and results
- [docs/ROADMAP.md](./docs/ROADMAP.md) — Implementation phases and verification history
- [CONTRIBUTING.md](./CONTRIBUTING.md) — Development setup, module boundaries, conventions, and PR checklist
- [CHANGELOG.md](./CHANGELOG.md) — Release notes and v1.0.0 acceptance criteria status
- [LICENSE](./LICENSE) — MIT License
