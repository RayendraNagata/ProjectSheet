# Contributing to ProjectSheet

Thank you for contributing to ProjectSheet! This guide covers local setup, architecture boundaries, docs-first conventions, coding standards, and verification steps.

---

## Local Development Setup

### Prerequisites

- **Node.js ≥ 22 LTS** (`.nvmrc` is set to `22`; required by `better-sqlite3` and `vitest`)
- **npm**

### Getting Started

```bash
npm install
npm run dev
```

Open **http://127.0.0.1:3000**. On first load, the app creates `./data/smartsheet.db`, applies Drizzle migrations from `./drizzle/`, and seeds the demo workspace.

Useful development helpers:

- `npm run db:seed:large` — Create or replace the 500-row / 12-column / 600-dependency sheet for performance testing.
- `npm run db:reset` — Delete the local database + WAL/SHM files, re-migrate, and re-seed.
- `DATABASE_PATH=:memory:` — Used automatically by repository and API integration tests so tests never touch `./data/smartsheet.db`.

---

## Tech Stack Overview

| Layer                 | Libraries                                                                                    |
| --------------------- | -------------------------------------------------------------------------------------------- |
| Framework             | Next.js 16 (App Router), React 19, TypeScript 6 (strict)                                     |
| Styling & UI          | Tailwind CSS v4, shadcn/ui (Radix), `lucide-react`, `sonner`                                 |
| Grid & Virtualization | `@tanstack/react-table` v8, `@tanstack/react-virtual` v3                                     |
| Drag & Drop           | `@dnd-kit/core`, `@dnd-kit/sortable` (Gantt uses raw pointer events)                         |
| State & Validation    | `zustand`, `zod`                                                                             |
| Database              | SQLite via `better-sqlite3`, `drizzle-orm`, `drizzle-kit`                                    |
| Domain Utilities      | `fractional-indexing`, `papaparse`, `exceljs`, `react-markdown`                              |
| Testing & Tooling     | `vitest`, `@vitest/coverage-v8`, ESLint 9, Prettier 3 + `prettier-plugin-tailwindcss`, `tsx` |

---

## Architecture & Module Boundaries

ProjectSheet enforces strict import boundaries via ESLint (`eslint.config.mjs`). Violations fail `npm run lint`.

| Directory                                   | Responsibility                                                                                 | Allowed Imports                                                                    | Forbidden Imports                                                                                                                                  |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/engine/**`                             | Pure scheduling, rollup, lag-adjustment, shift, and critical path engine                       | Only sibling modules in `src/engine/` (`*.test.{ts,tsx}` may also import `vitest`) | React, Next.js, Drizzle, SQLite, Zod, Node built-ins, `Date.now()`, randomness                                                                     |
| `src/lib/sheet/**`                          | Pure, isomorphic domain core (`SheetOp`, `applyOps`, conversions, filters, formatting, alerts) | `src/engine`, `src/lib/fractional-index`                                           | `react`, `next/*`, `drizzle-orm`, `better-sqlite3`, `server-only`, `src/lib/db`, `src/lib/import-export`, `src/store`, `src/components`, `src/app` |
| `src/lib/db/**`, `src/lib/import-export/**` | Server-only persistence and CSV/XLSX import/export (starts with `import 'server-only'`)        | Server-side libraries                                                              | `react`, `src/store`, `src/components`                                                                                                             |
| `src/components/**`, `src/store/**`         | Client UI and Zustand stores                                                                   | `src/lib/sheet`, `src/engine`, `src/lib/api/client`, `src/components/ui`           | `src/lib/db`, `src/lib/import-export`, `better-sqlite3`, `drizzle-orm`, `server-only`                                                              |
| `src/app/api/**`                            | Node.js Route Handlers                                                                         | `src/lib/**`, Zod                                                                  | `react`, `src/store`, `src/components`                                                                                                             |

Key architectural rules:

- **One exception for `schema.ts`:** `src/lib/db/schema.ts` intentionally omits `import 'server-only'` so `drizzle-kit generate` can execute in plain Node.js.
- **Lazy DB access:** Never call `getDb()` at module top level so `next build` stays free of database side effects.
- **Single mutation path:** All sheet-content mutations (cells, rows, hierarchy, columns, dependencies, sheet settings, column mapping) go through typed `SheetOp[]` batches sent to `POST /api/sheets/[sheetId]/ops` and persisted in one SQLite transaction. Do not add ad-hoc write endpoints for rows or cells.
- **Route Handler contract:** Declare `export const runtime = 'nodejs'` and `export const dynamic = 'force-dynamic'`, validate inputs with Zod, and return the documented error envelope (`src/lib/api/errors.ts`).
- **Stable IDs:** Reference rows by `rowId` UUID everywhere; display row numbers are derived from the tree and never stored.

---

## Docs-First Convention

Before changing behavior, read the relevant specification:

- Scope, user flows, and non-goals: [docs/PRD.md](./docs/PRD.md)
- System design, APIs, ops pipeline, and boundaries: [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md)
- SQLite tables, domain types, cell formats, and conversions: [docs/DATA_MODEL.md](./docs/DATA_MODEL.md)
- Dates, dependencies, rollups, critical path, and test matrix: [docs/SCHEDULING_ENGINE.md](./docs/SCHEDULING_ENGINE.md)
- Task history and next items: [docs/ROADMAP.md](./docs/ROADMAP.md)

Guidelines:

- **Use exact canonical names** from the docs: type names (`SheetDocument`, `ColumnMapping`, `SheetOp`, `EngineInput`, …), enum values (`TEXT`, `DURATION_WEIGHTED`, `GANTT`, `FS`, …), error codes, table/column names, file paths, and npm scripts.
- **Database schema changes:** Edit `src/lib/db/schema.ts`, update [docs/DATA_MODEL.md](./docs/DATA_MODEL.md) in the same PR, run `npm run db:generate`, and commit the new SQL file in `./drizzle/`. Never edit existing migration files.
- **Scheduling or architecture changes:** Update [docs/SCHEDULING_ENGINE.md](./docs/SCHEDULING_ENGINE.md) (including §12 test matrix IDs) and [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) in the same PR.
- **Respect v1 non-goals:** Do not introduce Agile/Scrum concepts, auth/RBAC, real-time multiplayer, or cloud database dependencies (see [docs/PRD.md §3.2](./docs/PRD.md#32-explicit-non-goals-must-not-be-built)).

---

## Coding & UI Conventions

### TypeScript

- Keep `tsconfig.json` strict flags intact: `strict`, `noUncheckedIndexedAccess`, `noImplicitOverride`, `noFallthroughCasesInSwitch`, and `verbatimModuleSyntax`.
- No `any`. Use `unknown` and narrow with Zod at trust boundaries.
- Use `import type` for type-only imports and exhaustive `switch` statements (`const _exhaustive: never = x`) for discriminated unions.
- Use `IsoDate` strings (`'YYYY-MM-DD'`) in engine and domain code—never local-time `Date` objects.
- Return domain errors as values (`EngineOutcome`, `AppError` with `ErrorCode`) instead of throwing raw strings.
- Prefer small, focused files using `kebab-case.ts(x)` naming, `PascalCase` React components, `useX` hooks in `use-x.ts`, and `SCREAMING_SNAKE_CASE` constants.

### Tailwind CSS v4, shadcn/ui & React 19

- Reuse shadcn/ui primitives from `src/components/ui/` and style with static literal Tailwind utility classes and `cn()` from `src/lib/utils.ts`. Avoid dynamic Tailwind class string interpolation.
- Avoid inline `style` attributes except for computed layout geometry (virtual row offsets, Gantt coordinates, column widths).
- Map the 10 `ColorToken`s through `src/components/sheet/color-tokens.ts` and read shared row/header dimensions from `src/components/sheet/layout-constants.ts`.
- Follow React 19 hygiene: avoid calling `setState` inside `useEffect` when derived state, `key`-based resets, or `useSyncExternalStore` fit cleanly. Preserve structural sharing and `GridRow` `React.memo` stability.
- Accessibility & security: keep all interactive elements keyboard reachable with visible focus rings, preserve ARIA grid roles, never use `dangerouslySetInnerHTML`, keep Markdown free of raw HTML, and restrict URLs to `http:`, `https:`, and `mailto:`.

### Testing Requirements

- **`src/engine/**`:** Every change requires Vitest tests and must maintain **≥ 90% line coverage**. Name new test cases with matrix IDs from [docs/SCHEDULING_ENGINE.md §12](./docs/SCHEDULING_ENGINE.md#12-required-vitest-test-matrix).
- **`src/lib/sheet/**`:** Non-trivial pure logic (parsers, conversions, tree ops, `applyOps`, `buildInverse`, filters, formatting, alerts) requires unit tests.
- **API routes & repositories:** Require Vitest integration tests using `DATABASE_PATH=:memory:`.
- **UI changes:** Verify keyboard reachability, focus visibility, and acceptance criteria manually, and note what was checked in your PR description.

---

## Pre-PR Verification Checklist

Before opening a pull request, run:

```bash
npm run check          # typecheck + lint + test
npm run test:coverage  # verify src/engine/** line coverage ≥ 90%
npm run build          # confirm clean production build
npx prettier --check . # verify formatting (run `npm run format` to fix)
```

Keep PRs focused, include honest notes about anything not verified, and update matching documentation in the same change.
