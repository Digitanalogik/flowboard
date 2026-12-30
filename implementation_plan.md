# Implementation Plan

## Overview
Implement BL-35, the Wave 0 WS-2 tooling slice, so every tracked TypeScript, JavaScript, and HTML file is covered by formatting and lint gates; both packages use ESLint 10.17.0 and Prettier 3.10.3; the requested backend/frontend dependency refresh uses the newest compatible releases; Playwright runs in an isolated worktree on a non-3000 port; Compose validation is sandbox-safe; and `make check-roadmap` has regression proof for governance rules.

The baseline was clean at `5b420512bbb5bcda4b03a719a279b5cb4214e6d7`. Baseline governance, narrow format, and narrow lint checks pass, but broader probes identify excluded and unformatted files. Preserve the approved Node 26 decision in `.nvmrc`, package `engines`, Docker, and CI; treat historical Node 24 audit wording as stale. The latest request supersedes the earlier BL-32 exclusion and includes the backend/frontend dependency refresh; shared lockfile coordination and independent review remain release blockers.

Use one root Prettier configuration, quoted globs, explicit source/test/config coverage, and a root plain-JavaScript ESLint config for root scripts. Wire root-script checks through backend package scripts so the existing backend CI job exercises them; do not edit BL-38-owned `.github/workflows/ci.yml`. Derive Playwright's base URL and Vite server command from one validated `PLAYWRIGHT_PORT` (default 3000), and disable reuse of another server for an explicitly requested custom port. Test the existing roadmap validator through temporary fixture repositories rather than rewriting its CLI behavior.

Non-goals: application behavior, schema/migrations, DTO/OpenAPI changes, DnD mechanics, authentication, Kubernetes, real container smoke tests, and central register updates. The requested all-component refresh includes runtime and development dependencies; package manifests and both lockfiles remain shared resources requiring coordination with BL-09/BL-32 before landing. Independent human or fresh-session review and maintainer confirmation of hosted GitHub branch protection remain required.

## Acceptance mapping
- **AUD-16:** pin matching ESLint 10.17.0 and Prettier 3.10.3 toolchains in both packages and regenerate both lockfiles.
- **Requested all-component refresh:** update backend/frontend runtime and development dependencies to the newest compatible releases, including TypeORM 1.1 and the TypeScript 7/TypeScript 6 compatibility toolchain, without changing application behavior or schema/migrations.
- **AUD-21:** expand the existing verification gates without claiming to close the separately tracked browser, PostgreSQL integration, or real-container exclusions.
- **AUD-29:** prevent cross-worktree Playwright server reuse and preserve the trusted-LAN/no-auth boundary; no public exposure or auth change is made.
- **AUD-45:** use `docker compose --env-file .env.example config --quiet` and parameterize the Playwright/Vite host port with a 3000 default.
- **AUD-46:** quote and expand format/lint globs, cover tests/E2E/HTML/configs/root scripts, remove unused `eslint-plugin-react`, consolidate Prettier files, and preserve the approved Node 26 runtime instead of the stale Node 24 wording.
- **AUD-47:** regression-test escaped-pipe parsing, malformed rows, priority inversion, cycles, and unknown BL/AUD references in checked documents, including `.clinerules`.

## Types
No application TypeScript types, interfaces, or classes need to change. The Playwright port helper is local configuration logic, not a new API type. Roadmap tests use JavaScript and Node's built-in test runner; no new runtime dependency or application contract is introduced.

## Files
### Modify
- `/home/tatu/Code/Kanban-worktrees/BL-35-tooling/Makefile`: use `docker compose --env-file .env.example config --quiet` for `validate-infra`; run roadmap regression tests before the real validator in `check-roadmap`.
- `/home/tatu/Code/Kanban-worktrees/BL-35-tooling/frontend/playwright.config.ts`: derive `baseURL`, `webServer.url`, and the Vite `--port` argument from `PLAYWRIGHT_PORT`; retain strict-port behavior and prevent custom-port server reuse.
- `/home/tatu/Code/Kanban-worktrees/BL-35-tooling/backend/package.json` and `/home/tatu/Code/Kanban-worktrees/BL-35-tooling/frontend/package.json`: align tool versions, remove the unused React ESLint plugin, quote and expand format/lint globs, and add backend root-script format/lint helper scripts.
- `/home/tatu/Code/Kanban-worktrees/BL-35-tooling/backend/package-lock.json` and `/home/tatu/Code/Kanban-worktrees/BL-35-tooling/frontend/package-lock.json`: regenerate from the updated manifests and verify with `npm ci`.
- `/home/tatu/Code/Kanban-worktrees/BL-35-tooling/backend/eslint.config.mjs` and `/home/tatu/Code/Kanban-worktrees/BL-35-tooling/frontend/eslint.config.js`: cover package config files, frontend E2E, Playwright, and Vite configuration with appropriate TypeScript project settings and plain-JavaScript rules.
- `/home/tatu/Code/Kanban-worktrees/BL-35-tooling/.prettierignore`: retain root ignores and add Playwright output directories using root-independent generated-output patterns.
- `/home/tatu/Code/Kanban-worktrees/BL-35-tooling/scripts/check-roadmap.mjs`: retain `splitMarkdownRow`, `priorityOrder`, `register`, and `check`; add `.clinerules` to `checkedDocs` so its references receive the same validation.
- `/home/tatu/Code/Kanban-worktrees/BL-35-tooling/AGENTS.md`, `/home/tatu/Code/Kanban-worktrees/BL-35-tooling/README.md`, `/home/tatu/Code/Kanban-worktrees/BL-35-tooling/docs/WORKTREE_WORKFLOW.md`, `/home/tatu/Code/Kanban-worktrees/BL-35-tooling/docs/KNOWLEDGE_MAP.md`, and `/home/tatu/Code/Kanban-worktrees/BL-35-tooling/.agents/skills/worktree-ops/SKILL.md`: update only directly affected tooling, port-isolation, and verification instructions.

### Add
- `/home/tatu/Code/Kanban-worktrees/BL-35-tooling/frontend/src/vite-env.d.ts`: reference Vite client types so TypeScript 7 accepts CSS side-effect imports.
- `/home/tatu/Code/Kanban-worktrees/BL-35-tooling/eslint.config.mjs`: lint root `scripts/**/*.mjs` and the config itself with plain JavaScript parser settings and core rules; allow intentional CLI `console.log`/`console.error` output.
- `/home/tatu/Code/Kanban-worktrees/BL-35-tooling/scripts/check-roadmap.test.mjs`: Node built-in tests exercise the exported validator in-process against temporary fixture repositories, covering valid, malformed, priority-inversion, escaped-pipe, and unknown-reference cases without spawning child processes.
- `/home/tatu/Code/Kanban-worktrees/BL-35-tooling/.clinerules`: portable shared project/worktree/verification/review context and links to authoritative documentation.
- `/home/tatu/Code/Kanban-worktrees/BL-35-tooling/implementation_plan.md`: this planning and review handoff artifact.

### Remove
- `/home/tatu/Code/Kanban-worktrees/BL-35-tooling/backend/.prettierrc`
- `/home/tatu/Code/Kanban-worktrees/BL-35-tooling/frontend/.prettierrc`
- `/home/tatu/Code/Kanban-worktrees/BL-35-tooling/backend/.prettierignore`
- `/home/tatu/Code/Kanban-worktrees/BL-35-tooling/frontend/.prettierignore`

The root `/home/tatu/Code/Kanban-worktrees/BL-35-tooling/.prettierrc` remains canonical. Formatting is expected to touch the previously excluded `/home/tatu/Code/Kanban-worktrees/BL-35-tooling/backend/test/management.service.spec.ts`, `/home/tatu/Code/Kanban-worktrees/BL-35-tooling/backend/test/tasks.service.spec.ts`, both package config files, `/home/tatu/Code/Kanban-worktrees/BL-35-tooling/frontend/e2e/board.spec.ts`, `/home/tatu/Code/Kanban-worktrees/BL-35-tooling/frontend/index.html`, and `/home/tatu/Code/Kanban-worktrees/BL-35-tooling/frontend/tsconfig.json`; review formatter output for formatting-only diffs. Do not modify `docs/ROADMAP_BACKLOG.md`, `docs/AUDIT_REPORT.md`, or `CHANGELOG.md` mid-wave.

## Functions
- In `frontend/playwright.config.ts`, add local `resolvePlaywrightPort(value: string | undefined): number`. Use 3000 only when the variable is absent; accept decimal integers from 1 through 65535 and throw a descriptive error otherwise. Build `baseURL` once and use it for `use.baseURL` and `webServer.url`. Start Vite with `--host 127.0.0.1 --port <validated-port> --strictPort`; `reuseExistingServer` is false for CI or an explicitly supplied custom port. No Vite source behavior change is needed because the CLI port overrides `server.port`.
- In `scripts/check-roadmap.mjs`, export `validateRepo` and `checkedDocs`, preserve the current parser and DAG/cross-document algorithms, and add `.clinerules` to `checkedDocs`. Direct execution retains the CLI summary; the tests call `validateRepo` in-process so escaped pipes, field counts, priority inversion, cycles, and unknown references are tested without mocking the validator or relying on sandbox-blocked child processes.
- Package scripts use `lint`, `lint:fix`, `format`, and `format:check` for package files plus backend `lint:root`, `lint:root:fix`, `format:root`, and `format:root:check` for root scripts/config. Backend helper commands change to the repository root and invoke `backend/node_modules/.bin/eslint` or `prettier` with the root config/ignore files. Package lint commands include `src`, `test` or `e2e`, quoted `**/*.html`, and quoted `*.config.*`; package format commands include source/tests/configs, `index.html`, package/tsconfig JSON, and quoted source globs. Frontend TypeScript lint uses `tsconfig.app.json` for `src`, `tsconfig.e2e.json` for E2E/Playwright, and `tsconfig.node.json` for Vite; package JS configs use non-type-aware parser settings. Existing E2E non-null-assertion style is not made a new warning gate; unused variables, explicit `any`, console use, and debugger statements are still checked without requiring an unrelated test rewrite.

## Classes
None.

## Dependencies
- Backend: use ESLint `10.17.0`, typescript-eslint `8.79.0`, TypeORM `1.1.4`, Helmet `9.0.0`, and the newest compatible NestJS/pg/class-validator releases; pin Prettier `3.10.3` and regenerate the lockfile.
- Frontend: use ESLint `10.17.0`, typescript-eslint `8.79.0`, `eslint-plugin-react-hooks` `7.1.1`, `@html-eslint/eslint-plugin` `0.70.0`, and the newest compatible React/React Router/Testing Library/jsdom releases; pin Prettier `3.10.3`, remove unused `eslint-plugin-react`, and regenerate the lockfile. Exact ESLint/Prettier pins keep both packages aligned. The HTML flat config uses the recommended rules with Prettier-compatible indentation/void-tag settings and no browser-baseline policy change.
- Use Microsoft's documented TypeScript side-by-side pattern: `@typescript/native` is aliased to `typescript@^7.1.2` and provides `tsc` 7.1.2; `typescript` is aliased to `@typescript/typescript6@^6.0.2` and provides `tsc6` 6.0.3 plus the JavaScript compiler API required by Nest, ts-jest, and typescript-eslint. Add `frontend/src/vite-env.d.ts` with the Vite client types required by TypeScript 7.
- Use scoped npm overrides only for security-patching transitive `cross-spawn`, `fast-uri`, `glob`, `minimatch`, and Babel `semver` releases. Do not downgrade direct Jest or Nest CLI dependencies; both package audits and clean `npm ci` installs must remain clean.
- Retain both package `engines.node` values as `>=26.0.0` and `.nvmrc` as `26`.

## Testing
1. Run `npm ci` in both packages after lockfile regeneration; this verifies the lockfiles and peer dependency compatibility.
2. Run `make check-roadmap` (including the new temporary-fixture tests), `make format-check`, `make lint`, `make build`, and `make test`; then run `make verify`. Use a complete tracked-file glob audit to prove no applicable TS/JS/HTML file is omitted or unformatted/unlinted. The existing backend CI package scripts provide the root-script format/lint coverage without changing CI ownership.
3. Run `CI=1 PLAYWRIGHT_PORT=3100 make e2e` on the reserved non-3000 slot and inspect the Vite/Playwright URL evidence. Exercise a second isolated slot or a sentinel server on 3000 to prove no cross-checkout reuse; also smoke the default port and invalid port values. This is Chromium with stubbed HTTP, not PostgreSQL or real-container evidence.
4. Run `docker compose --env-file .env.example config --quiet`, `git diff --check`, and a secrets/untracked-file review. Do not claim full BL-09 integration, BL-38 container/K8s, or hosted branch-protection verification unless separately performed.

## Implementation Order
1. Reconfirm the clean worktree, BL-35 reservation, shared lockfile window, and reserved slot 1 (`3100`); record that independent review and maintainer branch-protection confirmation are still outstanding.
2. Add the roadmap regression tests and Playwright configuration tests/checks first where practical, capturing the current failures without changing application behavior.
3. Update package manifests and regenerate both lockfiles, including the requested runtime/toolchain upgrades; run `npm ci` and resolve peer/dependency issues without changing application contracts.
4. Add the root ESLint config, consolidate Prettier config/ignore files, expand all format/lint scopes, and apply formatting across every covered file.
5. Implement validated Playwright port wiring and the Makefile Compose/regression-test changes.
6. Add `.clinerules`, include it in roadmap reference checks, and update only the directly affected living docs and worktree skill instructions.
7. Run the complete verification matrix, inspect the final diff and untracked files, remove generated artifacts, and prepare the independent review handoff. Roll back by reverting this branch's dependency/tooling commit; schema and data changes are outside this slice.

## Verification evidence (2026-12-30)
- Clean `npm ci` succeeded in both packages; both `npm audit` reports contain zero vulnerabilities and `npm outdated` reports no direct updates.
- `make check-roadmap` and `make verify` passed, including formatting, lint, both production builds, 10 backend Jest tests, 17 frontend Vitest tests, and Compose configuration validation.
- Real disposable PostgreSQL 19 checks passed for initial migration, idempotent migration, revert/reapply, and compiled Nest HTTP readiness, states, and OpenAPI responses (`200`).
- Playwright's stubbed-HTTP suite remains red for keyboard-DnD scenarios in both the unchanged BL-35 baseline and upgraded candidate; this is not a claim of BL-31 closure. Full BL-09 integration, real container/K8s smoke, shared-lock coordination, independent review, and hosted branch-protection confirmation remain outstanding.
