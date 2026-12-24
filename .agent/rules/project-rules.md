---
trigger: always_on
description: Persistent engineering rules for the ProjectSheet repository (TypeScript, Next.js, Tailwind/shadcn, pure scheduling engine, docs-first workflow).
---

# ProjectSheet — Workspace Rules

These rules apply to every change in this repository. When a rule conflicts with a user request, ask before deviating.

## 1. Docs First (Source of Truth)

1. **Before writing code, read the docs relevant to the task:**
   - Scope/behavior → `docs/PRD.md`
   - Structure, APIs, state, ops, folder paths → `docs/ARCHITECTURE.md`
   - Tables, types, cell formats, conversions → `docs/DATA_MODEL.md`
   - Dates, dependencies, rollups, critical path → `docs/SCHEDULING_ENGINE.md`
   - What to build next → `docs/ROADMAP.md`
2. Use the **exact names** from the docs: table/column names, TypeScript types (`SheetDocument`, `ColumnMapping`, `SheetOp`, `EngineInput`, …), enum values (`TEXT`, `DURATION_WEIGHTED`, `GANTT`, `FS`, …), error codes, file paths, and npm script names. Never invent synonyms.
3. **Never change the DB schema (`src/lib/db/schema.ts`) without updating `docs/DATA_MODEL.md` in the same change**, then run `npm run db:generate` and commit the SQL in `./drizzle/`. Never edit existing migration files; add new ones.
4. If an implementation reveals a doc gap or contradiction, update the doc (with an `Assumption` note if it is a judgment call) in the same change, and mention it in your summary.
5. Respect the PRD **non-goals**: no Epics/Stories/Story Points/Sprints/Velocity/Burndown, no auth/accounts/RBAC/audit logs, no real-time multiplayer.

## 2. TypeScript Conventions

- `tsconfig.json` must keep: `"strict": true`, `"noUncheckedIndexedAccess": true`, `"noImplicitOverride": true`, `"noFallthroughCasesInSwitch": true`, `"exactOptionalPropertyTypes": false`, `"verbatimModuleSyntax": true`.
- No `any`. Use `unknown` + narrowing (Zod at trust boundaries). No `@ts-ignore`; `@ts-expect-error` only with a one-line reason.
- Prefer `type`/`interface` declared in the documented modules (`src/lib/sheet/types.ts`, `src/engine/types.ts`); do not re-declare domain types elsewhere.
- Discriminated unions with exhaustive `switch` (`const _exhaustive: never = x`) for `SheetOp`, `ColumnType`, and error codes.
- Use `import type` for type-only imports. Path alias `@/` → `src/`.
- Naming: files `kebab-case.ts(x)`; React components `PascalCase`; hooks `useX` in `use-x.ts`; constants `SCREAMING_SNAKE_CASE`; DB columns `snake_case`, TS fields `camelCase`.
- IDs come from `crypto.randomUUID()`; dates in domain/engine code are `IsoDate` strings (`'YYYY-MM-DD'`), never `Date` objects with local time.
- Domain errors are returned as values (`EngineOutcome`, `AppError` with `ErrorCode`), not thrown strings.

## 3. Architecture Boundaries (non-negotiable)

- **`src/engine/**` is pure:** imports only from `src/engine/**`. No React, Next.js, Drizzle, `better-sqlite3`, Zod, `date-fns`, Node built-ins, `Date.now()`, or randomness. It knows nothing about columns or cells.
- **`src/lib/sheet/**` is pure and DB-agnostic:** may import `src/engine` and `src/lib/fractional-index`; never `react`, `next/*`, `src/lib/db`, `drizzle-orm`, or `src/store`.
- **`src/lib/db/**` and `src/lib/import-export/**` are server-only** (`import 'server-only'`). Never call `getDb()` at module top level.
- **Client code (`src/components/**`, `src/store/**`) never imports `src/lib/db`.**
- All sheet-content mutations go through **`SheetOp` batches** → `POST /api/sheets/[sheetId]/ops` → `applyOpsAndRecalculate` → one SQLite transaction. Do not add ad-hoc endpoints that write rows/cells/columns/dependencies.
- Scheduling/rollup rules live **only** in the engine; mapping interpretation lives **only** in `engine-adapter.ts` / `column-mapping.ts`. UI components must not re-implement date math (use engine helpers).
- Rows are referenced by **stable `rowId`** everywhere; display row numbers are computed, never stored.
- Route Handlers declare `export const runtime = 'nodejs'` and `export const dynamic = 'force-dynamic'`, validate input with Zod, and return the documented error envelope.

## 4. UI: Tailwind CSS & shadcn/ui

- Use shadcn/ui primitives from `src/components/ui/` (add new ones with the shadcn CLI) before writing custom widgets. Do not hand-edit generated components except for variants.
- Style with Tailwind utility classes and `cn()` from `src/lib/utils.ts`. No CSS-in-JS, no inline `style` except for computed geometry (virtual row offsets, Gantt coordinates, column widths).
- Use the 10 `ColorToken`s (`gray`, `red`, `orange`, `amber`, `green`, `teal`, `blue`, `indigo`, `purple`, `pink`) via a single token → class map; do not scatter raw hex colors.
- Layout constants (`ROW_HEIGHT`, `HEADER_HEIGHT`, `INDENT_PX`, `OVERSCAN`) come from `src/components/sheet/layout-constants.ts`; never hard-code row heights elsewhere.
- Icons: `lucide-react`. Toasts: `sonner`.
- Accessibility: every interactive element is keyboard reachable with a visible focus ring; grid uses ARIA grid roles; icons that convey meaning have labels; color is never the only signal.
- Security in UI: no `dangerouslySetInnerHTML`; Markdown via `react-markdown` without raw HTML; external links use `target="_blank" rel="noopener noreferrer"` and only `http:`, `https:`, `mailto:` URLs.

## 5. Code Quality & Scope

- Make the **smallest complete change** for the task; no speculative abstractions, options, or dependencies. Reuse existing helpers before adding new ones; add a dependency only if it is listed in `docs/ARCHITECTURE.md §2` or clearly justified in the summary.
- Comments explain *why*, not *what*. Mark deliberate shortcuts as `// shortcut: <limitation>, <when to fix>`.
- Keep files focused (< ~300 lines when practical); extract pure logic out of components into `src/lib/sheet/` so it can be unit-tested.
- Preserve structural sharing in `applyOps` / adapter (unchanged rows keep object identity).

## 6. Testing & Verification (after every change)

1. Run **`npm run typecheck`** and **`npm run test`** after changes; run **`npm run lint`** before finishing a task. Fix all failures; never disable a test or lint rule to get green.
2. Any change in `src/engine/**` requires Vitest tests; new behavior gets new cases named with the matrix IDs from `docs/SCHEDULING_ENGINE.md §12` (or the next free ID, added to the matrix).
3. Non-trivial pure logic in `src/lib/sheet/**` (parsers, conversions, tree ops, ops/inverse) requires unit tests.
4. API changes require an integration test using `DATABASE_PATH=:memory:`.
5. UI tasks: verify manually against the referenced PRD acceptance criteria and state what was checked.
6. In summaries, report honestly what was run and what was not verified. Never claim tests passed without running them.

## 7. Roadmap Discipline

- Work on the **first unchecked task** in `docs/ROADMAP.md` unless the user says otherwise (see `.agent/workflows/next-task.md`).
- Mark a task `- [x]` only after its ✅ verification passes and typecheck/tests are green. Add a `> Note:` line under the task for deviations or follow-ups.
