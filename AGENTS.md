# AGENTS.md

Operating reference for autonomous AI agents working in `cron`.

---

## Operating Posture

- **Verification Loop**: Run tests (`pnpm test`), typecheck (`pnpm typecheck`), and lint (`pnpm lint`) before reporting completion. Keep feedback loops tight.
- **Test-Driven Changes**: Write or adapt unit tests alongside core logic. All tests must be deterministic.
- **Single Source of Truth**: The codebase and environment are the primary source of truth. Consult `GLOSSARY.md` for domain terminology and `docs/adr/` for architectural records.

---

## Commands

- `pnpm test`: Execute Jest unit test suites.
- `pnpm typecheck`: Run TypeScript compiler type checking (`tsc --noEmit`).
- `pnpm lint`: Run Ultracite linter check (`oxlint`).
- `pnpm lint:fix`: Automatically fix linting and formatting issues (`oxlint` + `oxfmt`).
- `pnpm start`: Start the Expo Metro bundler.
- `pnpm perf:doctor`: Verify performance profiling environment (ADB, device, refresh rate, Maestro, Flashlight).
- `pnpm perf:build`: Compile preview APK tagged by git commit into `benchmark/outputs/cron-<commit>.apk`.
- `pnpm perf:measure`: Execute Flashlight benchmark with device stabilization into `benchmark/results/<scenario>-<commit>.json`.
- `pnpm perf:compare`: Diff baseline vs candidate benchmark JSONs and output delta table with budget gate warnings.
- `mise run android-stop`: Stop idle Gradle daemons to release JVM heap memory.

---

## Conventions

### Code & Documentation

- Write all code, identifiers, comments, documentation, and git commits in English.
- Apply the `semantic-code-naming` skill for identifier naming and grammar (A/HC/LC, positive boolean prefixes).
- Apply the `ste-technical-prose` skill for technical prose (TSDoc, error messages, documentation).
- Document architectural rationale and invariants (_why_); omit mechanics obvious from the code (_what_).
- Provide TSDoc only for exported APIs, module contracts, and complex logic; omit for self-evident code.

### Structure & Modules

- Import directly from leaf module files; avoid barrel re-export files (`index.ts`), except Expo Router route files (`app/**/index.tsx`) and screen root entries.
- Prefer TypeScript `interface` for public module contracts and component props.
- Consult the `typescript-advanced-types` skill when designing complex generics, mapped types, or utility types.

### Testing

- Colocate unit tests next to the source file as `<filename>.test.ts` or `<filename>.test.tsx`.
- Test observable behavior that fails _red_ on a real regression: timer transitions, persistence contracts, parsers, gesture handoffs, and error paths.
- Skip tests that mirror TypeScript types, static styles or copy, mock behavior, or React Native and Reanimated internals.
- Delete tests when you remove a feature. Assert absence only for active invariants (permission gates, audio-focus isolation, mode-specific omissions), not removed features.
- Synchronize async tests on promises, events, or `waitFor`, and drive time-based logic with `jest.useFakeTimers()`. Avoid real-clock sleeps.

### UI, Gestures & Motion

- Consult `apple-design` and `emil-design-eng` for interaction physics, UX philosophy, and direct manipulation principles.
- Use `animate-expo` as the sole authority for mobile animation and gesture implementation (Reanimated 4 worklets, Gesture Handler, `expo-haptics`). Do not use web DOM APIs.
- Apply `react-native-best-practices` and `vercel-react-native-skills` for list performance, thread isolation, and native rendering optimizations.
- Apply `expo-router` for navigation, screen stacks, and layout conventions.
- Apply `jotai` for atomic state management and MMKV persistence in `stores/`.

### Performance Verification

- When modifying gestures, animation worklets, sheet interactions, or timer loops:
  1. Make sure that ADB and tool prerequisites are satisfied via `pnpm perf:doctor`.
  2. Compile baseline and candidate preview binaries via `pnpm perf:build`.
  3. Execute automated Maestro flows with hardware stabilization via `pnpm perf:measure`.
  4. Compare performance metrics via `pnpm perf:compare <baseline.json> <candidate.json>`.
  5. Adhere to soft budget thresholds:
     - Frame Budget: $\le 8.33\text{ ms}$ (120 Hz) or $\le 16.67\text{ ms}$ (60 Hz).
     - Jank Rate: $\le 2.0\%$ dropped frames.
     - JS Thread CPU: $\le 15.0\%$ during active gestures.
  6. Maintain `collapsable={false}` on parent containers designated with `testID` for Maestro interaction to prevent Fabric C++ view flattening. Consult ADR-0005.

### Compute & Resource Hygiene

- Run targeted Jest test files (`pnpm exec jest <path>`) during iterative edits. Run the full `pnpm test` suite once before committing or opening a pull request.
- Avoid `pnpm prebuild --clean` unless native plugins, `app.config.ts`, or native dependencies changed. Reusing `android/` preserves Gradle and CMake incremental caches.
- Scope local Android builds to one ABI (`-PreactNativeArchitectures=arm64-v8a --build-cache` or `EXPO_ANDROID_BUILD_ARCHS=arm64-v8a`) instead of compiling all architectures.
- Stop idle Gradle daemons with `mise run android-stop` after native builds finish to reclaim host RAM.
- Avoid running concurrent native Android builds or parallel full Jest suites across multiple worktrees on memory-constrained hosts.
- Keep machine-specific environment overrides (`TMPDIR`, `GRADLE_OPTS`, `CMAKE_BUILD_PARALLEL_LEVEL`) in git-ignored `mise.local.toml`.

### Tool Call Latency Hygiene

- Use `rg` or `git grep` for code searches. Do not run recursive `grep -rn .` or unscoped `find .` from the repository root because they scan `node_modules/` and `android/`.
- Keep `.rgignore` updated so `rg` skips `.agents/`, generated native directories, and `pnpm-lock.yaml`.
- Run targeted Jest test paths (or pure-TS unit tests when iterating on domain and script logic). Run the full `pnpm test` suite once before opening a pull request.
- Batch GitHub CLI reads with `gh ... --json ...` instead of sequential per-item calls, and prefer `pull_request_*` tools when available.
- Pass `--help` or inspect script flags before running `perf:measure` or `perf:build`. Do not run `perf:measure` without an explicit `--scenario` and iteration target.
- Do not run a duplicate full `pnpm test` immediately before `git push` when Git hooks already verify the same tree.

---

## Architecture Overview

1. **`helpers/timer/`**: Decoupled timer domain.
   - `TickEngine`: High-precision timestamp delta accumulator independent of React.
   - `TimerStrategy`: Pure state calculation interface (`DownStrategy`, `UpStrategy`, `RoundStrategy`, `IntervalStrategy`, `StopwatchStrategy`).
   - `TimerController`: Stateful lifecycle coordinator and event dispatcher (`TimerEventType`).
2. **`screens/`**: Feature screen components (`screens/menu`, `screens/timer`, `screens/settings`).
3. **`app/`**: File-based Expo Router navigation routes.
4. **`stores/`**: Jotai atom definitions and MMKV persistent storage.

---

## Agent skills

### Issue tracker

GitHub Issues via gh CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

Five canonical triage roles. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context layout with root glossary and ADRs. See `docs/agents/domain.md`.
