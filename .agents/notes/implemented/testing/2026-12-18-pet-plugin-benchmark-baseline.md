# Agent Note: pet plugin benchmark baseline, invariant fixes and prune audit

Status: implemented

## Problem

The pet sub-plugin had no reproducible benchmark, no exhaustive map from its historical bug fixes to property tests, and no register of its implicit invariants. Repeated static asset requests re-read multi-megabyte files from disk on every request, `loadPetRegistry` rescanned 3,471 built-in frames on every load in a process, `PetService.pets()` rebuilt the registry view on every request, and an invariant audit surfaced 21 concrete counterexamples (voice-pack whisper merge losing sibling keys, non-finite treat/ledger/display/config values, fail-open parsers, non-transitive frame ordering, stale built-in cache fingerprints, and similar).

## Decision

- Add a 22-scenario benchmark suite under `benchmarks/pet/` (`run.mjs`, `scenarios.mjs`, `ts-loader.mjs`, `baseline.json`, `after.json`, `README.md`) and the `bench:pet` package script. The baseline is recorded at `8c877ec` in `baseline.json`; the after run is recorded at `4a13aa9` in `after.json`.
- Meet the 100x target on two real paths: bounded stat-validated static asset LRU in `src/routes.ts` (`route.asset.atlas.50` 28.76 ms -> 0.20 ms, 141.79x; shipped built-in package assets skip revalidation because package contents are immutable for a process lifetime, while user-pet assets keep inode/size/mtime/ctime validation and symlink containment on invalidation) and a cached registry view in `PetService.pets()` (`service.pets.2000` 11.74 ms -> 0.08 ms, 154.07x). Repeated built-in registry loads drop 19.49x via a manifest-fingerprint plus per-entry watch cache; frames2d directory scanning and route path parsing also lose avoidable per-frame allocations.
- Audit the repository against the 50% size target in `benchmarks/pet/prune-candidates.md`. The target is unreachable without deleting product behaviour, built-in pet assets or the test suite: deleting all tests still leaves the text goal 5,758 lines short and the code goal 598 lines over half, and the full tracked-line goal requires deleting binary pet assets. Execute the safe reductions: remove `AFFINITY_RANKS_EN`, the orphaned `assetUrl`, two unused locale keys, four unused imports, and lift the 45-test `ctx`/`tempDir`/`finally` boilerplate in `tests/service-enabled.spec.ts` into `withService` (commit `4a13aa9`, net -193 lines).
- Map all 30 historical bug-fix commits to evidence in `benchmarks/pet/bug-fix-matrix.md` (14 existing-test, 7 new-pbt rows covered by 5 files / 20 cases in `tests/bugfix-pbt-*.spec.ts`, 7 no-runtime, 1 UI, 1 by-lead) and add property tests for every historical gap using `tests/support/pbt.ts`.
- Register 93 implicit invariants in `benchmarks/pet/invariant-register.md` (23 existing-test, 46 new-test, 3 static-audit) and fix all 21 audited counterexamples in commit `021b67b`, each with a regression property test in `tests/counterexample-pbt.spec.ts` (25 tests); update the register rows to `fixed`.

## Alternatives considered

- Caching static files without stat validation or without containment would be faster but turns user pet asset replacement and symlink swaps into stale or escaping reads; rejected.
- Making `loadPetRegistry` lazy per selected pet would shrink the startup scan without a cache, but changes the registry contract that diagnostics, the market and tests rely on; rejected.
- Deleting legacy v1 manifest compatibility, legacy events, built-in non-whitelisted assets or tests to approach the 50% line target would remove observable behaviour or coverage; rejected and recorded as product decisions in `prune-candidates.md`.
- Shallow-merging whisper pools (the old behaviour) was faster (8.27 ms vs 10.19 ms for 50,000 merges) but drops sibling categories from earlier layers; rejected in favour of correctness.

## Consequences

- Static asset responses are served from memory after the first request; user pet assets still invalidate on inode/size/mtime/ctime changes, and built-in assets are treated as immutable package content until the package changes.
- Repeated built-in registry scans are cheap; the cold first scan still pays the full directory walk and watch construction.
- 806 tests across 68 files pass with `pnpm test`; `pnpm typecheck`, the script tests (22) and `pnpm build` pass. `benchmarks/pet/README.md` documents the method, baseline, after ratios and shared-host noise caveat; rerun `pnpm bench:pet --out=benchmarks/pet/after.json` after future changes to these paths.

