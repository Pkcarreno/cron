# Local Compute Tuning Guide

This guide documents optional, machine-local settings for memory-constrained development hosts (such as 14–16 GiB RAM Linux machines using `zram`). All hardware-specific limits stay outside git so higher-memory workstations and CI runners execute without artificial ceilings.

## 1. Global Gradle and Kotlin Caps (`~/.gradle/gradle.properties`)

Create or update `~/.gradle/gradle.properties` to bound JVM heap and worker concurrency across the main checkout and all Git or T3 worktrees:

```properties
org.gradle.jvmargs=-Xmx3072m -XX:MaxMetaspaceSize=768m
org.gradle.workers.max=4
org.gradle.daemon.idletimeout=300000
kotlin.daemon.jvmargs=-Xmx1536m
```

- `org.gradle.jvmargs` keeps the Gradle daemon within a predictable memory ceiling.
- `org.gradle.workers.max` limits parallel Gradle tasks (the repository `perf:build` script inherits this value unless `--max-workers` is passed).
- `org.gradle.daemon.idletimeout` shuts down idle daemons after 5 minutes (300000 ms).
- `kotlin.daemon.jvmargs` caps the Kotlin compiler daemon heap without restricting other developers.

## 2. Local Environment Overrides (`mise.local.toml`)

Create a git-ignored `mise.local.toml` in your checkout root to limit native C++ parallelism, cap Node heap, and move temporary build artifacts off RAM-backed `/tmp` (`tmpfs`):

```toml
[env]
NODE_OPTIONS = "--max-old-space-size=4096"
CMAKE_BUILD_PARALLEL_LEVEL = "3"
NINJA_STATUS = "[%f/%t] "
GRADLE_OPTS = "-Djava.io.tmpdir={{config_root}}/../cron-tmp"
TMPDIR = "{{config_root}}/../cron-tmp"
TEMP = "{{config_root}}/../cron-tmp"
TMP = "{{config_root}}/../cron-tmp"

# Optional: force a fixed Jest worker count instead of dynamic RAM scaling
# JEST_MAX_WORKERS = "4"

# Optional: build one Android ABI locally (75% less native C++ work)
# EXPO_ANDROID_BUILD_ARCHS = "arm64-v8a"
```

> **CAUTION:** Do not add `-Dorg.gradle.jvmargs=...` inside `GRADLE_OPTS`. JVM `-D` system properties override `~/.gradle/gradle.properties` silently.

- **Why `CMAKE_BUILD_PARALLEL_LEVEL` matters:** CMake and Ninja ignore `org.gradle.workers.max` and spawn one `clang++` process per CPU thread by default. Lowering it to `3` avoids memory spikes when compiling `react-native-reanimated`, `react-native-audio-api`, and `react-native-worklets`.
- **Why `TMPDIR` must move:** On Linux hosts where `/tmp` is `tmpfs`, EAS local builds fill RAM quickly. Point `TMPDIR` to a disk-backed sibling directory outside the repository root to prevent self-nesting errors.
- **Worktree scope:** `mise.local.toml` applies only to the checkout where it lives. To share non-path environment variables across all worktrees, place them in `~/.config/mise/config.toml`.

## 3. Disk, Daemon, and Agent Concurrency Hygiene

- Run `mise run android-stop` after native Android builds finish to reclaim idle Gradle daemon memory immediately.
- Periodically delete stale artifacts in `../cron-tmp` and prune settled Git or T3 worktrees to recover disk space.
- On 14–16 GiB RAM hosts, run at most one native Android build (or at most two full Jest runs) concurrently across agent threads.

## 4. Optional Linux Desktop Responsiveness (`systemd-run`)

On Linux systems using Wayland and `zram`, wrap long native builds in a lower-weight systemd scope so the desktop stays responsive:

```bash
systemd-run --user --scope -p CPUWeight=50 pnpm perf:build
```
