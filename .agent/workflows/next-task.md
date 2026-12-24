---
description: Execute the next unchecked task in docs/ROADMAP.md (read docs → plan → implement → typecheck & test → mark done).
---

# Workflow: Next Roadmap Task

Use this workflow to implement exactly **one** task from `docs/ROADMAP.md`. Follow `.agent/rules/project-rules.md` throughout.

## 1. Select the task

1. Open `docs/ROADMAP.md` and find the **first** line starting with `- [ ]` (top to bottom). That is the task, unless the user named a specific task ID (e.g. `P2.07`).
2. Confirm all earlier tasks are checked. If an earlier task is unchecked, or a `> Note:` marks it blocked, stop and tell the user.
3. Write down the task ID, title, 📖 doc references, and ✅ verification criteria.

## 2. Read the relevant docs and code

1. Read every section listed under 📖 for the task, plus any PRD acceptance criteria (`AC-…`) and engine test IDs it references.
2. Inspect the existing code the task touches: callers, exports, tests, config, and the files named in `docs/ARCHITECTURE.md §3` for that area.
3. Note any contradiction between docs and code. If it changes scope or behavior, ask the user before proceeding; if it is a minor detail, choose the cleanest option and record it as an assumption in the relevant doc.

## 3. Write an implementation plan

Before editing, produce a short plan (in chat, or as an artifact for larger tasks) containing:
- Files to create or modify, with their documented paths.
- Types, ops, routes, or schema elements involved, using the exact names from the docs.
- Tests to add (with IDs where applicable) and how each ✅ criterion will be verified.
- Doc updates required (mandatory if `src/lib/db/schema.ts` changes → `docs/DATA_MODEL.md` + `npm run db:generate`).
- Explicitly out-of-scope items (things that belong to later roadmap tasks).

Keep the plan to the smallest complete change that satisfies the task.

## 4. Implement

1. Write tests first for pure logic (`src/engine/**`, `src/lib/sheet/**`), then the implementation.
2. Respect module boundaries (pure engine, pure domain core, server-only DB, ops-only mutations).
3. Update docs in the same change when behavior, names, or schema differ from what is written.

## 5. Verify

// turbo
1. Run `npm run typecheck`.
// turbo
2. Run `npm run test`.
// turbo
3. Run `npm run lint`.
4. Perform every ✅ verification step of the task (automated tests, and for UI work a manual check with `npm run dev` against the referenced acceptance criteria).
5. If anything fails, fix the root cause and re-run all three commands. Do not disable tests or lint rules.

## 6. Mark the task complete

1. In `docs/ROADMAP.md`, change the task's `- [ ]` to `- [x]`.
2. If there were deviations, follow-ups, or skipped checks, add an indented `> Note: …` line under the task.
3. Do not check any other task.

## 7. Report

Reply with a brief summary:
- Task ID and title completed.
- Files changed (as links) and docs updated.
- Commands run and their results (typecheck, test, lint), plus manual checks performed.
- Assumptions made, risks, or anything not verified (1–2 lines).
- The next unchecked task ID and title.
