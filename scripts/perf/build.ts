import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import type {
  BuildEngine,
  BuildOptions,
  BuildResult,
  CommandExecutor,
  CommandResult,
} from "./types";
import {
  defaultExecutor,
  isDirectScriptExecution,
  resolveGitCommitSha,
} from "./utils";

type BuildProfile = "preview" | "development" | "production";
type BuildType = "apk" | "bundle";

/** Fallback ABI used when ADB cannot detect a connected device architecture. */
export const DEFAULT_LOCAL_ARCHITECTURE = "arm64-v8a";

const SUPPORTED_ARCHITECTURES = new Set<string>([
  "arm64-v8a",
  "armeabi-v7a",
  "x86_64",
  "x86",
]);

const PACKAGE_ID_BY_PROFILE: Record<BuildProfile, string> = {
  development: "com.pkcarreno.cron.development",
  preview: "com.pkcarreno.cron.preview",
  production: "com.pkcarreno.cron",
};

const isBuildEngine = (
  engineCandidate: string
): engineCandidate is BuildEngine =>
  engineCandidate === "eas" || engineCandidate === "gradle";

const isBuildProfile = (
  profileCandidate: string
): profileCandidate is BuildProfile =>
  profileCandidate === "preview" ||
  profileCandidate === "development" ||
  profileCandidate === "production";

const isBuildType = (
  buildTypeCandidate: string
): buildTypeCandidate is BuildType =>
  buildTypeCandidate === "apk" || buildTypeCandidate === "bundle";

const parsePositiveInteger = (rawValue: string): number | undefined => {
  const parsed = Number(rawValue);
  if (Number.isInteger(parsed) && parsed > 0) {
    return parsed;
  }
  return undefined;
};

interface ParsedFlagValue {
  nextIndex: number;
  value: string;
}

const readFlagValue = (
  argv: string[],
  currentIndex: number,
  flagName: string
): ParsedFlagValue | null => {
  const arg = argv[currentIndex] ?? "";
  const prefix = `${flagName}=`;

  if (arg.startsWith(prefix)) {
    return {
      nextIndex: currentIndex,
      value: arg.slice(prefix.length).trim(),
    };
  }

  if (arg === flagName && currentIndex + 1 < argv.length) {
    return {
      nextIndex: currentIndex + 1,
      value: argv[currentIndex + 1]?.trim() ?? "",
    };
  }

  return null;
};

const parseEngineAndGradleArgs = (
  argv: string[],
  currentIndex: number,
  options: BuildOptions
): number => {
  const arg = argv[currentIndex] ?? "";
  if (arg === "--eas" || arg === "--gradle") {
    options.engine = arg === "--eas" ? "eas" : "gradle";
    return currentIndex;
  }

  const engineFlag = readFlagValue(argv, currentIndex, "--engine");
  if (engineFlag) {
    if (isBuildEngine(engineFlag.value)) {
      options.engine = engineFlag.value;
    }
    return engineFlag.nextIndex;
  }

  const archFlag = readFlagValue(argv, currentIndex, "--arch");
  if (archFlag) {
    options.architecture = archFlag.value;
    return archFlag.nextIndex;
  }

  const deviceFlag = readFlagValue(argv, currentIndex, "--device");
  if (deviceFlag) {
    options.deviceId = deviceFlag.value;
    return deviceFlag.nextIndex;
  }

  const maxWorkersFlag = readFlagValue(argv, currentIndex, "--max-workers");
  if (maxWorkersFlag) {
    const maxWorkers = parsePositiveInteger(maxWorkersFlag.value);
    if (maxWorkers !== undefined) {
      options.maxWorkers = maxWorkers;
    }
    return maxWorkersFlag.nextIndex;
  }

  return currentIndex;
};

const parseProfileAndTypeArgs = (
  argv: string[],
  currentIndex: number,
  options: BuildOptions
): number => {
  const arg = argv[currentIndex] ?? "";

  if (arg.startsWith("--profile=")) {
    const profileCandidate = arg.slice("--profile=".length).trim();
    if (isBuildProfile(profileCandidate)) {
      options.profile = profileCandidate;
    }
    return currentIndex;
  }

  if (arg === "--profile" && currentIndex + 1 < argv.length) {
    const profileCandidate = argv[currentIndex + 1]?.trim() ?? "";
    if (isBuildProfile(profileCandidate)) {
      options.profile = profileCandidate;
    }
    return currentIndex + 1;
  }

  if (arg.startsWith("--build-type=") || arg.startsWith("--type=")) {
    const buildTypeCandidate = arg.split("=")[1]?.trim() ?? "";
    if (isBuildType(buildTypeCandidate)) {
      options.buildType = buildTypeCandidate;
    }
    return currentIndex;
  }

  if (
    (arg === "--build-type" || arg === "--type") &&
    currentIndex + 1 < argv.length
  ) {
    const buildTypeCandidate = argv[currentIndex + 1]?.trim() ?? "";
    if (isBuildType(buildTypeCandidate)) {
      options.buildType = buildTypeCandidate;
    }
    return currentIndex + 1;
  }

  return parseEngineAndGradleArgs(argv, currentIndex, options);
};

const KNOWN_BUILD_FLAGS = new Set([
  "-h",
  "--arch",
  "--build-type",
  "--clean",
  "--commit",
  "--device",
  "--eas",
  "--engine",
  "--gradle",
  "--help",
  "--max-workers",
  "--output",
  "--profile",
  "--source-artifact",
  "--type",
]);

/**
 * Formats CLI usage instructions for `perf:build`.
 *
 * @returns Help text documenting supported flags and defaults.
 */
export const formatBuildUsage = (): string =>
  [
    "Usage: pnpm perf:build [options]",
    "",
    "Options:",
    "  --commit <sha>           Override git commit tag for artifact filename",
    "  --output <dir>           Output directory (default: benchmark/outputs)",
    "  --profile <name>         Build profile: preview | development | production",
    "  --build-type <type>      Artifact type: apk | bundle (--type)",
    "  --engine <gradle|eas>    Build engine (default: gradle; shorthand: --gradle, --eas)",
    "  --arch <abi>             Target Android ABI (defaults to connected device or arm64-v8a)",
    "  --device <serial>        Target ADB device serial for ABI detection",
    "  --max-workers <count>    Override Gradle max workers",
    "  --source-artifact <path> Copy an existing APK instead of rebuilding",
    "  --clean                  Clear caches before building",
    "  -h, --help               Show this help message and exit",
  ].join("\n");

/**
 * Parses CLI arguments into typed BuildOptions.
 *
 * Supported flags:
 * - `--commit <sha>` or `--commit=<sha>`
 * - `--output <dir>` or `--output=<dir>`
 * - `--clean`
 * - `--profile <profile>` or `--profile=<profile>`
 * - `--build-type <type>` or `--type=<type>`
 * - `--engine <gradle|eas>` or `--engine=<gradle|eas>`
 * - `--gradle` or `--eas`
 * - `--arch <abi>` or `--arch=<abi>`
 * - `--device <serial>` or `--device=<serial>`
 * - `--max-workers <count>` or `--max-workers=<count>`
 * - `-h` or `--help`
 *
 * @param argv - Argument array excluding node and script paths.
 * @returns Parsed build options.
 */
const parseCoreBuildFlag = (
  argv: string[],
  currentIndex: number,
  options: BuildOptions
): number => {
  const arg = argv[currentIndex] ?? "";
  const [flagName = ""] = arg.split("=");

  if (arg === "--help" || arg === "-h") {
    options.shouldShowHelp = true;
    return currentIndex;
  }
  if (arg === "--clean") {
    options.shouldClean = true;
    return currentIndex;
  }

  const commitFlag = readFlagValue(argv, currentIndex, "--commit");
  if (commitFlag) {
    options.customCommit = commitFlag.value;
    return commitFlag.nextIndex;
  }
  const outputFlag = readFlagValue(argv, currentIndex, "--output");
  if (outputFlag) {
    options.outputDirectory = outputFlag.value;
    return outputFlag.nextIndex;
  }
  const sourceArtifactFlag = readFlagValue(
    argv,
    currentIndex,
    "--source-artifact"
  );
  if (sourceArtifactFlag) {
    options.sourceArtifactPath = sourceArtifactFlag.value;
    return sourceArtifactFlag.nextIndex;
  }

  if (arg.startsWith("-") && !KNOWN_BUILD_FLAGS.has(flagName)) {
    options.unknownFlags = [...(options.unknownFlags ?? []), arg];
    return currentIndex;
  }

  return parseProfileAndTypeArgs(argv, currentIndex, options);
};

export const parseBuildCliArgs = (argv: string[]): BuildOptions => {
  const options: BuildOptions = {};
  let i = 0;

  while (i < argv.length) {
    i = parseCoreBuildFlag(argv, i, options) + 1;
  }

  return options;
};

export const parseBuildArgs = parseBuildCliArgs;

/**
 * Detects the primary CPU ABI of a connected Android device through ADB.
 *
 * @param executor - Command executor adapter.
 * @param deviceId - Optional ADB target serial number.
 * @returns Supported ABI string when detected, or undefined otherwise.
 */
export const detectDeviceArchitecture = async (
  executor: CommandExecutor,
  deviceId?: string
): Promise<string | undefined> => {
  const deviceArgs = deviceId ? ["-s", deviceId] : [];
  try {
    const result = await executor("adb", [
      ...deviceArgs,
      "shell",
      "getprop",
      "ro.product.cpu.abi",
    ]);
    const detectedAbi = result.stdout.trim();
    if (result.exitCode === 0 && SUPPORTED_ARCHITECTURES.has(detectedAbi)) {
      return detectedAbi;
    }
    return undefined;
  } catch {
    return undefined;
  }
};

const getGradleWrapperName = (): string =>
  process.platform === "win32" ? "gradlew.bat" : "gradlew";

/**
 * Checks whether Expo prebuild must run before invoking Gradle.
 * Reuses `android/` when `gradlew` and the expected `applicationId` already exist.
 *
 * @param androidDirectory - Path to the generated `android/` directory.
 * @param expectedPackageId - Android package ID for the selected build profile.
 * @param shouldClean - True when the caller requested a clean prebuild.
 * @returns True if prebuild must regenerate `android/`.
 */
export const shouldRunPrebuild = (
  androidDirectory: string,
  expectedPackageId: string,
  shouldClean: boolean
): boolean => {
  if (shouldClean) {
    return true;
  }

  const gradlewPath = path.join(androidDirectory, getGradleWrapperName());
  const appBuildGradlePath = path.join(androidDirectory, "app", "build.gradle");
  if (!fs.existsSync(gradlewPath) || !fs.existsSync(appBuildGradlePath)) {
    return true;
  }

  const contents = fs.readFileSync(appBuildGradlePath, "utf-8");
  const escapedPackageId = expectedPackageId.replaceAll(".", String.raw`\.`);
  const applicationIdPattern = new RegExp(
    String.raw`applicationId\s+['"]${escapedPackageId}['"]`,
    "u"
  );
  return !applicationIdPattern.test(contents);
};

/**
 * Resolves the Gradle task name for the given build profile and artifact type.
 *
 * @param profile - Build profile (`development`, `preview`, or `production`).
 * @param buildType - Artifact type (`apk` or `bundle`).
 * @returns Gradle task name.
 */
export const resolveGradleTask = (
  profile: BuildProfile,
  buildType: BuildType
): string => {
  if (profile === "development") {
    return buildType === "bundle" ? "bundleDebug" : "assembleDebug";
  }
  return buildType === "bundle" ? "bundleRelease" : "assembleRelease";
};

/**
 * Lists expected Gradle output paths in priority order for artifact lookup.
 *
 * @param androidDirectory - Path to the generated `android/` directory.
 * @param profile - Build profile (`development`, `preview`, or `production`).
 * @param buildType - Artifact type (`apk` or `bundle`).
 * @param architecture - Optional single ABI target used for split APKs.
 * @returns Candidate artifact paths.
 */
export const resolveGradleArtifactCandidates = (
  androidDirectory: string,
  profile: BuildProfile,
  buildType: BuildType,
  architecture?: string
): string[] => {
  const variant = profile === "development" ? "debug" : "release";

  if (buildType === "bundle") {
    return [
      path.join(
        androidDirectory,
        "app",
        "build",
        "outputs",
        "bundle",
        variant,
        `app-${variant}.aab`
      ),
    ];
  }

  const apkDirectory = path.join(
    androidDirectory,
    "app",
    "build",
    "outputs",
    "apk",
    variant
  );
  const candidates: string[] = [];

  if (architecture && architecture !== "all" && !architecture.includes(",")) {
    candidates.push(
      path.join(apkDirectory, `app-${architecture}-${variant}.apk`)
    );
  }

  candidates.push(
    path.join(apkDirectory, `app-${variant}.apk`),
    path.join(apkDirectory, `app-universal-${variant}.apk`)
  );

  return candidates;
};

/**
 * Verifies whether candidatePath is identical to parentDir or located inside parentDir.
 *
 * @param parentDir - The parent directory path.
 * @param candidatePath - The candidate directory or file path.
 * @returns True if candidatePath is equal to or located inside parentDir.
 */
export const isPathInsideDirectory = (
  parentDir: string,
  candidatePath: string
): boolean => {
  const relative = path.relative(parentDir, candidatePath);
  return (
    relative === "" ||
    (!relative.startsWith("..") && !path.isAbsolute(relative))
  );
};

export const sanitizeTmpDir = (reporter?: (message: string) => void): void => {
  const currentTmpDir = process.env.TMPDIR;
  if (!currentTmpDir) {
    return;
  }

  const resolvedTmpDir = path.resolve(currentTmpDir);
  const resolvedCwd = path.resolve(process.cwd());

  if (isPathInsideDirectory(resolvedCwd, resolvedTmpDir)) {
    const fallbackTmpDir = os.tmpdir();
    reporter?.(
      `[perf:build] Warning: TMPDIR points inside repository (${resolvedTmpDir}). Redirecting to ${fallbackTmpDir} to prevent EAS self-nesting error.`
    );
    process.env.TMPDIR = fallbackTmpDir;
  }
};

interface ArtifactPaths {
  targetArtifactPath: string;
  targetDirectory: string;
}

const resolveArtifactPaths = (
  projectRoot: string,
  outputDirectory: string | undefined,
  commitSha: string
): ArtifactPaths => {
  const defaultOutputDir = path.resolve(projectRoot, "benchmark", "outputs");
  const rawOutputDir = outputDirectory
    ? path.resolve(projectRoot, outputDirectory)
    : defaultOutputDir;

  const isApkPath = rawOutputDir.endsWith(".apk");
  const targetDirectory = isApkPath ? path.dirname(rawOutputDir) : rawOutputDir;
  const targetArtifactPath = isApkPath
    ? rawOutputDir
    : path.join(targetDirectory, `cron-${commitSha}.apk`);

  return { targetArtifactPath, targetDirectory };
};

const executeEasBuild = async (
  executor: CommandExecutor,
  args: string[],
  targetArtifactPath: string,
  commitSha: string,
  reporter: (message: string) => void
): Promise<BuildResult> => {
  reporter(`[perf:build] Executing preview build: eas ${args.join(" ")}`);

  let buildResult: CommandResult;
  try {
    buildResult = await executor("eas", args);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    reporter(`[perf:build] Build command execution threw an error: ${message}`);
    return {
      artifactPath: targetArtifactPath,
      commit: commitSha,
      isSuccess: false,
    };
  }

  if (buildResult.exitCode !== 0) {
    const errorOutput =
      buildResult.stderr.trim() ||
      buildResult.stdout.trim() ||
      `exit code ${buildResult.exitCode}`;
    reporter(
      `[perf:build] Preview APK build failed with errors: ${errorOutput}`
    );
    return {
      artifactPath: targetArtifactPath,
      commit: commitSha,
      isSuccess: false,
    };
  }

  reporter(
    `[perf:build] Preview APK built successfully: ${targetArtifactPath}`
  );
  return {
    artifactPath: targetArtifactPath,
    commit: commitSha,
    isSuccess: true,
  };
};

interface GradleBuildExecutionParams {
  buildType: BuildType;
  commitSha: string;
  executor: CommandExecutor;
  options: BuildOptions;
  profile: BuildProfile;
  projectRoot: string;
  reporter: (message: string) => void;
  targetArtifactPath: string;
}

const resolveTargetArchitecture = async (
  executor: CommandExecutor,
  options: BuildOptions,
  reporter: (message: string) => void
): Promise<string | undefined> => {
  if (options.architecture === "all") {
    reporter("[perf:build] Building all configured ABIs (--arch all).");
    return undefined;
  }

  if (options.architecture) {
    reporter(`[perf:build] Using requested ABI: ${options.architecture}`);
    return options.architecture;
  }

  const detectedAbi = await detectDeviceArchitecture(
    executor,
    options.deviceId
  );
  if (detectedAbi) {
    reporter(`[perf:build] Detected connected device ABI: ${detectedAbi}`);
    return detectedAbi;
  }

  reporter(
    `[perf:build] Could not detect device ABI via ADB. Falling back to ${DEFAULT_LOCAL_ARCHITECTURE} (override with --arch).`
  );
  return DEFAULT_LOCAL_ARCHITECTURE;
};

const runPrebuildIfNeeded = async (
  params: GradleBuildExecutionParams,
  androidDirectory: string,
  buildEnv: Partial<NodeJS.ProcessEnv>
): Promise<boolean> => {
  const { executor, options, profile, projectRoot, reporter } = params;
  const expectedPackageId = PACKAGE_ID_BY_PROFILE[profile];
  const needsPrebuild = shouldRunPrebuild(
    androidDirectory,
    expectedPackageId,
    Boolean(options.shouldClean)
  );

  if (!needsPrebuild) {
    reporter(
      `[perf:build] Reusing existing android/ directory for ${expectedPackageId}.`
    );
    return true;
  }

  const prebuildArgs = ["exec", "expo", "prebuild", "--platform", "android"];
  if (options.shouldClean) {
    prebuildArgs.push("--clean");
  }
  prebuildArgs.push("--no-install");

  reporter(`[perf:build] Running prebuild: pnpm ${prebuildArgs.join(" ")}`);
  let prebuildResult: CommandResult;
  try {
    prebuildResult = await executor("pnpm", prebuildArgs, {
      cwd: projectRoot,
      env: buildEnv,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    reporter(`[perf:build] Prebuild threw an error: ${message}`);
    return false;
  }

  if (prebuildResult.exitCode !== 0) {
    const errorOutput =
      prebuildResult.stderr.trim() ||
      prebuildResult.stdout.trim() ||
      `exit code ${prebuildResult.exitCode}`;
    reporter(`[perf:build] Prebuild failed: ${errorOutput}`);
    return false;
  }

  return true;
};

const executeGradleBuild = async (
  params: GradleBuildExecutionParams
): Promise<BuildResult> => {
  const {
    buildType,
    commitSha,
    executor,
    options,
    profile,
    projectRoot,
    reporter,
    targetArtifactPath,
  } = params;
  const androidDirectory = path.join(projectRoot, "android");
  const targetArchitecture = await resolveTargetArchitecture(
    executor,
    options,
    reporter
  );
  const buildEnv: Partial<NodeJS.ProcessEnv> = {
    EXPO_PUBLIC_APP_ENV: profile,
    ...(targetArchitecture
      ? { EXPO_ANDROID_BUILD_ARCHS: targetArchitecture }
      : {}),
  };

  const didPrebuildSucceed = await runPrebuildIfNeeded(
    params,
    androidDirectory,
    buildEnv
  );
  if (!didPrebuildSucceed) {
    return {
      artifactPath: targetArtifactPath,
      commit: commitSha,
      isSuccess: false,
    };
  }

  const gradleTask = resolveGradleTask(profile, buildType);
  const gradlewPath = path.join(androidDirectory, getGradleWrapperName());
  const gradleArgs = ["-p", androidDirectory, gradleTask, "--build-cache"];
  if (options.maxWorkers !== undefined) {
    gradleArgs.push(`--max-workers=${options.maxWorkers}`);
  }
  if (targetArchitecture) {
    gradleArgs.push(`-PreactNativeArchitectures=${targetArchitecture}`);
  }

  reporter(
    `[perf:build] Executing cached Gradle build: ${gradlewPath} ${gradleArgs.join(" ")}`
  );

  let gradleResult: CommandResult;
  try {
    gradleResult = await executor(gradlewPath, gradleArgs, {
      cwd: projectRoot,
      env: buildEnv,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    reporter(`[perf:build] Gradle build threw an error: ${message}`);
    return {
      artifactPath: targetArtifactPath,
      commit: commitSha,
      isSuccess: false,
    };
  }

  if (gradleResult.exitCode !== 0) {
    const errorOutput =
      gradleResult.stderr.trim() ||
      gradleResult.stdout.trim() ||
      `exit code ${gradleResult.exitCode}`;
    reporter(`[perf:build] Gradle build failed: ${errorOutput}`);
    return {
      artifactPath: targetArtifactPath,
      commit: commitSha,
      isSuccess: false,
    };
  }

  const candidates = resolveGradleArtifactCandidates(
    androidDirectory,
    profile,
    buildType,
    targetArchitecture
  );
  const builtArtifactPath = candidates.find((candidate) =>
    fs.existsSync(candidate)
  );

  if (!builtArtifactPath) {
    reporter(
      `[perf:build] Gradle build succeeded, but no artifact was found. Checked: ${candidates.join(", ")}`
    );
    return {
      artifactPath: targetArtifactPath,
      commit: commitSha,
      isSuccess: false,
    };
  }

  fs.copyFileSync(builtArtifactPath, targetArtifactPath);
  reporter(`[perf:build] Copied ${builtArtifactPath} to ${targetArtifactPath}`);
  return {
    artifactPath: targetArtifactPath,
    commit: commitSha,
    isSuccess: true,
  };
};

/**
 * Compiles an Android artifact tagged by git commit and stores it in the benchmark output directory.
 * Defaults to a cached local Gradle build targeting one ABI. Pass `engine: "eas"` for EAS local builds.
 *
 * @param options - Build configuration options.
 * @returns Build result containing artifact path, commit SHA, and success status.
 */
export const runBuild = async (
  options: BuildOptions = {}
): Promise<BuildResult> => {
  const executor = options.executor ?? defaultExecutor;
  const reporter = options.reporter ?? console.log;
  const profile = options.profile ?? "preview";
  const engine = options.engine ?? "gradle";
  const buildType = options.buildType ?? "apk";
  const projectRoot = options.projectRoot ?? process.cwd();

  let commitSha = "";
  try {
    reporter("[perf:build] Resolving git commit short SHA...");
    commitSha = await resolveGitCommitSha(executor, options.customCommit);
    reporter(`[perf:build] Using commit SHA: ${commitSha}`);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    reporter(`[perf:build] Failed to resolve git commit SHA: ${message}`);
    return {
      artifactPath: "",
      commit: "",
      isSuccess: false,
    };
  }

  const { targetArtifactPath, targetDirectory } = resolveArtifactPaths(
    projectRoot,
    options.outputDirectory,
    commitSha
  );

  if (!fs.existsSync(targetDirectory)) {
    reporter(`[perf:build] Creating output directory: ${targetDirectory}`);
    fs.mkdirSync(targetDirectory, { recursive: true });
  }

  if (options.sourceArtifactPath) {
    if (!fs.existsSync(options.sourceArtifactPath)) {
      reporter(
        `[perf:build] Source artifact not found at: ${options.sourceArtifactPath}`
      );
      return {
        artifactPath: targetArtifactPath,
        commit: commitSha,
        isSuccess: false,
      };
    }

    reporter(
      `[perf:build] Copying source artifact from ${options.sourceArtifactPath} to ${targetArtifactPath}`
    );
    fs.copyFileSync(options.sourceArtifactPath, targetArtifactPath);
    reporter(
      `[perf:build] Preview APK prepared successfully: ${targetArtifactPath}`
    );
    return {
      artifactPath: targetArtifactPath,
      commit: commitSha,
      isSuccess: true,
    };
  }

  if (engine === "eas") {
    sanitizeTmpDir(reporter);
    const args: string[] = [
      "build",
      "--profile",
      profile,
      "--platform",
      "android",
      "--local",
    ];

    if (options.shouldClean) {
      reporter("[perf:build] Clean build requested. Cache will be cleared.");
      args.push("--clear-cache");
    }

    args.push("--output", targetArtifactPath);

    return executeEasBuild(
      executor,
      args,
      targetArtifactPath,
      commitSha,
      reporter
    );
  }

  return executeGradleBuild({
    buildType,
    commitSha,
    executor,
    options,
    profile,
    projectRoot,
    reporter,
    targetArtifactPath,
  });
};

if (isDirectScriptExecution(import.meta.filename)) {
  void (async () => {
    try {
      const parsedOptions = parseBuildCliArgs(process.argv.slice(2));
      if (parsedOptions.shouldShowHelp) {
        console.log(formatBuildUsage());
        process.exit(0);
      }
      if (parsedOptions.unknownFlags?.length) {
        console.error(
          `Unknown flag(s): ${parsedOptions.unknownFlags.join(", ")}\n\n${formatBuildUsage()}`
        );
        process.exit(1);
      }
      const outcome = await runBuild(parsedOptions);
      process.exit(outcome.isSuccess ? 0 : 1);
    } catch (error) {
      console.error("[perf:build] Fatal error during build execution:", error);
      process.exit(1);
    }
  })();
}
