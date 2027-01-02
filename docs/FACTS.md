# Facts

Generated from the source by `node scripts/check-doc-facts.mjs --write`. Do not edit the tables by hand. `make docs-check` fails when the first one is out of date.

<!-- facts:start -->
| Fact | Value |
| --- | --- |
| Runtime | Node `26` (.nvmrc); engines.node `>=26.0.0` backend, `>=26.0.0` frontend |
| Package versions | `flowboard-backend` 1.0.9; `flowboard-frontend` 1.0.9 |
| Compose image tag default | `1.0.9` |
| Kustomize image tags | `1.0.9` |
| HTTP routes | 28 |
<!-- facts:end -->

## Release snapshot

Written by `node scripts/check-doc-facts.mjs --write-release` in the release pull request. Other branches leave it alone, because nearly every merge changes these numbers. `make docs-check` prints today's.

<!-- release-snapshot:start -->
| Fact | Value |
| --- | --- |
| Release | 1.0.9 |
| Production source | 109 files; 16,237 LOC |
| Backend unit tests | 10 suites; 181 cases |
| Backend integration tests | 14 suites; 181 cases |
| Frontend unit tests | 28 suites; 276 cases |
| Browser E2E | 13 suites; 74 cases |
<!-- release-snapshot:end -->

## How they are counted

- **Production source:** `.ts`, `.tsx` and `.css` files in `backend/src` and `frontend/src`, without specs, `src/test/` and `*.d.ts`.
- **Test cases:** each `it(...)` and `test(...)` in the source, plus one per row of an `it.each([...])`, `it.each<...>([...])`, `test.each([...])` or `test.each<...>([...])` list. A test inside a loop counts once, so Playwright reports more: it repeats some of them for several screen sizes.
- **HTTP routes:** route decorators in `backend/src/**/*.controller.ts`.
- **Image tags:** the default in `compose.yaml`, and every application image and `newTag` under `kubernetes/`.
