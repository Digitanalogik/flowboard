# Facts

Generated from the source by `node scripts/check-doc-facts.mjs --write`. Do not edit the tables by hand. `make docs-check` fails when the first one is out of date.

<!-- facts:start -->
| Fact | Value |
| --- | --- |
| Runtime | Node `26` (.nvmrc); engines.node `>=26.0.0` backend, `>=26.0.0` frontend |
| Package versions | `flowboard-backend` 1.0.6; `flowboard-frontend` 1.0.6 |
| Compose image tag default | `1.0.6` |
| Kustomize image tags | `1.0.6` |
| HTTP routes | 24 |
<!-- facts:end -->

## Release snapshot

Written by `node scripts/check-doc-facts.mjs --write-release` in the release pull request. Other branches leave it alone, because nearly every merge changes these numbers. `make docs-check` prints today's.

<!-- release-snapshot:start -->
| Fact | Value |
| --- | --- |
| Release | 1.0.6 |
| Production source | 67 files; 11,060 LOC |
| Backend unit tests | 9 suites; 124 cases |
| Backend integration tests | 11 suites; 138 cases |
| Frontend unit tests | 17 suites; 167 cases |
| Browser E2E | 3 suites; 40 cases |
<!-- release-snapshot:end -->

## How they are counted

- **Production source:** `.ts`, `.tsx` and `.css` files in `backend/src` and `frontend/src`, without specs, `src/test/` and `*.d.ts`.
- **Test cases:** each `it(...)` and `test(...)` in the source, plus one per row of an `it.each([...])` or `test.each([...])` list. A test inside a loop counts once, so Playwright reports more: it repeats some of them for several screen sizes.
- **HTTP routes:** route decorators in `backend/src/**/*.controller.ts`.
- **Image tags:** the default in `compose.yaml`, and every application image and `newTag` under `kubernetes/`.
