## Summary

Briefly describe what this PR changes and why.

## Linked Issue

Closes #

## Verification

- [ ] `npm run check` passes (`typecheck`, `lint`, `test`)
- [ ] `npm run test:coverage` passes (`src/engine/**` line coverage ≥ 90%)
- [ ] `npm run build` succeeds
- [ ] Formatting verified with Prettier (`npx prettier --check .`)
- [ ] Module boundaries respected (`eslint.config.mjs` / [docs/ARCHITECTURE.md §3.1](../docs/ARCHITECTURE.md#31-module-boundaries-enforced-by-eslint-no-restricted-imports))

## Docs & Schema Checklist

- [ ] If `src/lib/db/schema.ts` changed: updated [docs/DATA_MODEL.md](../docs/DATA_MODEL.md), ran `npm run db:generate`, and committed the new SQL migration in `./drizzle/` (existing migrations untouched)
- [ ] If scheduling engine behavior changed: updated [docs/SCHEDULING_ENGINE.md](../docs/SCHEDULING_ENGINE.md) and added/updated §12 test matrix IDs
- [ ] If API contracts, ops, or architecture changed: updated [docs/ARCHITECTURE.md](../docs/ARCHITECTURE.md)
- [ ] No documentation/code changes introduce v1 non-goals ([docs/PRD.md §3.2](../docs/PRD.md#32-explicit-non-goals-must-not-be-built))

## Manual Verification / Notes

For UI changes, briefly note what you tested manually (views, keyboard flows, responsive widths, edge cases) and call out anything not verified.
