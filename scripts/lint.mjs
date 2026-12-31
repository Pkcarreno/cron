import { spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";

const JS_TS_EXT_PATTERN = /\.(?:[cm]?js|[jt]sx?)$/iu;
const UI_EXT_PATTERN = /\.[jt]sx$/iu;
const REACT_NATIVE_CONTENT_PATTERN = /\b(?:StyleSheet|react-native)\b/u;

const BIN_DIR = path.resolve(import.meta.dirname, "..", "node_modules", ".bin");
const OXLINT_BIN = path.join(BIN_DIR, "oxlint");
const OXFMT_BIN = path.join(BIN_DIR, "oxfmt");
const NATIVE_OXLINT_CONFIG = "oxlint.native.config.ts";

const defaultReadFile = (filePath) => fs.readFileSync(filePath, "utf-8");

/**
 * Determines whether `oxlint` must load `oxlint-plugin-react-native`.
 *
 * Full-repo runs (empty target list) and files with JSX extensions or references
 * to `react-native`/`StyleSheet` always keep the full 525-rule configuration.
 * Unreadable paths fail safe to `true` so React Native rules are never skipped silently.
 *
 * @param {string[]} filePaths - Explicit JS/TS file paths passed to the linter.
 * @param {(filePath: string) => string} [readFileFn] - File reader override for tests.
 * @returns {boolean} True when the React Native JS plugin must be loaded.
 */
export const requiresReactNativePlugin = (
  filePaths,
  readFileFn = defaultReadFile
) => {
  if (filePaths.length === 0) {
    return true;
  }

  for (const filePath of filePaths) {
    if (UI_EXT_PATTERN.test(filePath)) {
      return true;
    }

    try {
      const content = readFileFn(filePath);
      if (REACT_NATIVE_CONTENT_PATTERN.test(content)) {
        return true;
      }
    } catch {
      return true;
    }
  }

  return false;
};

/**
 * Builds the `oxlint` and `oxfmt` command plan for `check` or `fix` execution.
 *
 * @param {"check" | "fix"} mode - Execution mode.
 * @param {string[]} rawArgs - CLI arguments after mode.
 * @param {{ readFileFn?: (filePath: string) => string }} [options] - Optional overrides.
 * @returns {{ mode: "check" | "fix"; oxfmtArgs: string[]; oxlintArgs: string[] | null; useNativeConfig: boolean }} Planned invocations.
 */
export const buildLintInvocation = (mode, rawArgs, options = {}) => {
  const flags = [];
  const targets = [];

  for (const arg of rawArgs) {
    if (arg.startsWith("-")) {
      flags.push(arg);
    } else {
      targets.push(arg);
    }
  }

  const hasExplicitTargets = targets.length > 0;
  const oxfmtModeFlag = mode === "fix" ? "--write" : "--check";
  const oxfmtArgs = [
    oxfmtModeFlag,
    "--no-error-on-unmatched-pattern",
    ...flags,
    ...(hasExplicitTargets ? targets : ["."]),
  ];

  const jsTsTargets = targets.filter((target) =>
    JS_TS_EXT_PATTERN.test(target)
  );
  if (hasExplicitTargets && jsTsTargets.length === 0) {
    return {
      mode,
      oxfmtArgs,
      oxlintArgs: null,
      useNativeConfig: false,
    };
  }

  const useNativeConfig =
    hasExplicitTargets &&
    !requiresReactNativePlugin(jsTsTargets, options.readFileFn);

  const oxlintArgs = [];
  if (useNativeConfig) {
    oxlintArgs.push("-c", NATIVE_OXLINT_CONFIG);
  }
  if (mode === "fix") {
    oxlintArgs.push("--fix");
  }
  oxlintArgs.push(...flags);
  if (hasExplicitTargets) {
    oxlintArgs.push(...jsTsTargets);
  }

  return {
    mode,
    oxfmtArgs,
    oxlintArgs,
    useNativeConfig,
  };
};

const runBinary = async (binaryPath, args) => {
  const child = spawn(binaryPath, args, { stdio: "inherit" });
  try {
    const [code] = await once(child, "close");
    return code ?? 1;
  } catch (error) {
    console.error(`Failed to run ${binaryPath}:`, error);
    return 1;
  }
};

const runLintCli = async (mode, rawArgs) => {
  const plan = buildLintInvocation(mode, rawArgs);

  if (mode === "fix") {
    if (plan.oxlintArgs !== null) {
      const lintExitCode = await runBinary(OXLINT_BIN, plan.oxlintArgs);
      if (lintExitCode !== 0) {
        return lintExitCode;
      }
    }
    return runBinary(OXFMT_BIN, plan.oxfmtArgs);
  }

  const tasks = [runBinary(OXFMT_BIN, plan.oxfmtArgs)];
  if (plan.oxlintArgs !== null) {
    tasks.push(runBinary(OXLINT_BIN, plan.oxlintArgs));
  }

  const exitCodes = await Promise.all(tasks);
  return exitCodes.find((code) => code !== 0) ?? 0;
};

const isDirectExecution = () => {
  const [, entryPath] = process.argv;
  if (!entryPath) {
    return false;
  }
  return path.resolve(entryPath) === import.meta.filename;
};

if (isDirectExecution()) {
  const mode = process.argv.at(2);
  if (mode !== "check" && mode !== "fix") {
    console.error("Usage: node scripts/lint.mjs <check|fix> [...paths]");
    process.exit(1);
  }

  const exitCode = await runLintCli(mode, process.argv.slice(3));
  process.exit(exitCode);
}
