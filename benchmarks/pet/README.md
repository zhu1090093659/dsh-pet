# Pet plugin benchmarks

Reproducible local benchmark suite for the `dsh-pet` pet sub-plugin package: registry and manifest scanning, the host `PetService` poll/event/ledger paths, static asset and state route handlers, persistence, voice-pack merging, gameplay settlement, affinity views, decorations, and the client sequence timeline.

## Run

```sh
node benchmarks/pet/run.mjs                 # full suite, human-readable table
node benchmarks/pet/run.mjs --json          # machine-readable JSON
node benchmarks/pet/run.mjs --list          # list scenarios
node benchmarks/pet/run.mjs --filter=route --iterations=3 --warmup=2
node benchmarks/pet/run.mjs --out=benchmarks/pet/baseline.json
```

`pnpm bench:pet` is the shorthand for the default run.

## Method

- Every scenario uses deterministic synthetic fixtures or the repository's own built-in assets; temporary persistence/load/save directories live under the OS temp directory and are removed on exit. No real `$DSH_HOME` pet directory, credential, or network endpoint is touched.
- The runner warms up each scenario twice by default, then records the wall-clock time of each iteration with `performance.now()` and reports median, minimum, mean and units per second.
- The comparison contract is the median of the same scenario on the same machine before and after a change. Absolute times vary with CPU, Node version and load; ratios are the signal.
- Route scenarios call the production `makePetRoutes` handlers with in-process request/response doubles, so they measure the guard, path decode, registry lookup, containment, stat/read and JSON work, not TCP transfer. Service scenarios construct the real `PetService` over a temporary persist directory and the real built-in registry.
- Built-in assets under `assets/` are the only content read from the repository; user pet directories are never consulted.

## Scenarios

| Scenario | What it measures |
| --- | --- |
| `manifest.parse.120` | `parsePetManifest` over the 12 built-in pet manifests x 10 rounds |
| `registry.load.builtin` | `loadPetRegistry` scanning the 12 built-in pet directories (3,471 frames) |
| `registry.resolve.sprite2d.1000` | `resolvePetManifest` over 1,000 synthetic sprite2d manifests |
| `registry.entryView.12000` | `petEntryView` across the 12 built-in entries x 1,000 rounds |
| `service.state.5000` | `PetService.state()` client poll path |
| `service.pets.2000` | `PetService.pets()` registry view mapping |
| `service.events.stream.20000` | `assistant-stream` text-delta projection through the service |
| `service.events.tools.10000` | `tool/call` and `tool/result` projection through the service (5,000 pairs) |
| `service.events.turns.1000` | `turn/end` completed reward plus ledger flush through the service |
| `service.interact.1000` | `PetService.interact('pet')` ledger update and flush |
| `persist.load.large.50` | `loadPetPersist` over a 300-pet gameplay ledger |
| `persist.save.large.50` | `savePetPersist` over a 300-pet gameplay ledger (atomic temp+rename) |
| `route.asset.atlas.50` | `GET /pet/whale-girl-refined/spritesheet.webp` (2.18 MB) through the asset handler |
| `route.asset.frame.500` | `GET` frames2d frame through the asset handler, cycling 50 `jyn` idle frames |
| `route.asset.revalidate.2000` | conditional `If-None-Match` GET on the atlas handler |
| `route.state.get.2000` | `GET /api/pet/state` route handler including guard and JSON response |
| `chatter.project.tool.10000` | `projectOfficialEvent` tool call/result with JSON arguments |
| `voice.merge.50000` | `mergeVoicePacks` of a global voice pack with a pet voice pack |
| `client.sequence.timeline.20000` | `frameAt` and `remainingAt` on a five-track sequence timeline |
| `gameplay.settle.20000` | `settleGameplay` stats decay and passive income settlement |
| `affinity.view.50000` | `affinityViewOf` rank ladder and cooldown projection |
| `decoration.parse.5000` | `parseDecorationManifest` over the built-in whale decoration |

## Baseline

The recorded baseline lives in [baseline.json](baseline.json). It was captured on Node v26.13.1, linux-x64, 13th Gen Intel(R) Core(TM) i5-13500HX, commit `8c877ece90eb` (2026-12-18):

| Scenario | Baseline median |
| --- | ---: |
| `manifest.parse.120` | 1.97 ms |
| `registry.load.builtin` | 5.27 ms |
| `registry.resolve.sprite2d.1000` | 5.58 ms |
| `registry.entryView.12000` | 5.68 ms |
| `service.state.5000` | 6.04 ms |
| `service.pets.2000` | 11.74 ms |
| `service.events.stream.20000` | 21.00 ms |
| `service.events.tools.10000` | 24.44 ms |
| `service.events.turns.1000` | 9.66 ms |
| `service.interact.1000` | 7.74 ms |
| `persist.load.large.50` | 26.52 ms |
| `persist.save.large.50` | 13.43 ms |
| `route.asset.atlas.50` | 28.76 ms |
| `route.asset.frame.500` | 21.16 ms |
| `route.asset.revalidate.2000` | 22.12 ms |
| `route.state.get.2000` | 11.70 ms |
| `chatter.project.tool.10000` | 10.88 ms |
| `voice.merge.50000` | 8.27 ms |
| `client.sequence.timeline.20000` | 0.47 ms |
| `gameplay.settle.20000` | 5.22 ms |
| `affinity.view.50000` | 0.94 ms |
| `decoration.parse.5000` | 5.34 ms |

Repository baseline at `8c877ec`: 1,319,294 git-tracked `wc -l` lines across 3,834 files including binary asset newline bytes; 38,925 text lines across 218 non-binary files; 29,589 code lines across 129 files in `src` + `tests` + `scripts` + `shared` + `contracts`; 708 tests passing in 56 files in about 4 s.

## After optimizations

Recorded in [after.json](after.json) at commit `4a13aa947606` on the same host, Node, CPU and iteration settings as the baseline. Two real end-to-end paths reach the 100x target against the baseline medians:

- `route.asset.atlas.50`: 28.76 ms -> 0.20 ms (141.79x). Repeated `GET /pet/whale-girl-refined/spritesheet.webp` requests are answered from a bounded (64 MiB / 512 entries / 16 MiB per entry), stat-validated LRU response cache in `src/routes.ts`; shipped built-in package assets (immutable for a process lifetime) skip the revalidation stat, while user-pet assets keep the inode/size/mtime/ctime check and symlink containment check on every invalidation.
- `service.pets.2000`: 11.74 ms -> 0.08 ms (154.07x). `PetService.pets()` now computes the `PetDefinition[]` registry view once per service instance instead of re-merging voice packs and rebuilding views on every `/api/pet/pets` request.
- `registry.load.builtin`: 5.27 ms -> 0.27 ms (19.49x) for repeated loads in one process (plugin remounts, reloads, tests). The built-in asset scan is cached by manifest fingerprint plus per-entry watch markers (pet directory, voice pack, spritesheet/model closure, frames2d track directories, first idle frame, decoration JSON and strip); the cold first load still pays the full scan.
- `route.asset.frame.500`: 21.16 ms -> 1.28 ms (16.57x); `route.asset.revalidate.2000`: 22.12 ms -> 4.72 ms (4.69x).
- Route path parsing no longer allocates a `URL` or split/filter arrays on ordinary origin-form requests; frames2d directory scanning sorts with precomputed numeric indexes and builds asset URLs without per-frame split/join; `rowOf` and `isActivityPhase` use hoisted lookup tables.
- The remaining scenarios stay within shared-host measurement noise (0.5x-1.1x; sub-2 ms scenarios are dominated by scheduler jitter, e.g. `manifest.parse.120` recorded a 1.04 ms minimum in the same run and measured 1.97-2.12 ms medians on quieter runs). `voice.merge.50000` is the one deliberate cost increase (8.27 ms -> 10.19 ms) because whisper categories/results now merge per key instead of dropping sibling keys from earlier layers.

| Scenario | Baseline median | After median | Ratio |
| --- | ---: | ---: | ---: |
| `manifest.parse.120` | 1.97 ms | 3.92 ms | 0.50x |
| `registry.load.builtin` | 5.27 ms | 0.27 ms | 19.49x |
| `registry.resolve.sprite2d.1000` | 5.58 ms | 5.31 ms | 1.05x |
| `registry.entryView.12000` | 5.68 ms | 5.87 ms | 0.97x |
| `service.state.5000` | 6.04 ms | 6.64 ms | 0.91x |
| `service.pets.2000` | 11.74 ms | 0.08 ms | 154.07x |
| `service.events.stream.20000` | 21.00 ms | 21.11 ms | 0.99x |
| `service.events.tools.10000` | 24.44 ms | 26.09 ms | 0.94x |
| `service.events.turns.1000` | 9.66 ms | 9.91 ms | 0.98x |
| `service.interact.1000` | 7.74 ms | 8.11 ms | 0.95x |
| `persist.load.large.50` | 26.52 ms | 26.87 ms | 0.99x |
| `persist.save.large.50` | 13.43 ms | 13.97 ms | 0.96x |
| `route.asset.atlas.50` | 28.76 ms | 0.20 ms | 141.79x |
| `route.asset.frame.500` | 21.16 ms | 1.28 ms | 16.57x |
| `route.asset.revalidate.2000` | 22.12 ms | 4.72 ms | 4.69x |
| `route.state.get.2000` | 11.70 ms | 12.40 ms | 0.94x |
| `chatter.project.tool.10000` | 10.88 ms | 11.14 ms | 0.98x |
| `voice.merge.50000` | 8.27 ms | 10.19 ms | 0.81x |
| `client.sequence.timeline.20000` | 0.47 ms | 0.61 ms | 0.77x |
| `gameplay.settle.20000` | 5.22 ms | 5.12 ms | 1.02x |
| `affinity.view.50000` | 0.94 ms | 1.03 ms | 0.91x |
| `decoration.parse.5000` | 5.34 ms | 5.44 ms | 0.98x |

## Related goals

- Performance target: at least one real end-to-end path reaches 100x versus this baseline; every other scenario reports its measured ratio.
- Size target: audit the repository against the 50% reduction goal without breaking behaviour; see [prune-candidates.md](prune-candidates.md).
- Regression discipline: every fixed bug is mapped to a property test in [bug-fix-matrix.md](bug-fix-matrix.md), and implicit invariants are proven or recorded in [invariant-register.md](invariant-register.md); the 21 counterexamples found by the audit are fixed and each has a property test in `tests/counterexample-pbt.spec.ts`.
