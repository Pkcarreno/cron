import { spawn } from "node:child_process";
import { once } from "node:events";
import path from "node:path";
import process from "node:process";

const FULL_SUITE_EXACT_FILES = new Set([
  "jest.config.ts",
  "jest.setup.ts",
  "package.json",
  "pnpm-lock.yaml",
]);

const FULL_SUITE_PATTERNS = [/^babel\.config\./u, /^\.maestro\//u];
const CODE_FILE_PATTERN = /\.(?:[cm]?js|[jt]sx?|jsonc?)$/iu;

const JEST_BIN = path.resolve(
  import.meta.dirname,
  "..",
  "node_modules",
  ".bin",
  "jest"
);

const normalizeRelativePath = (filePath) =>
  filePath.replaceAll("\\", "/").replace(/^\.\//u, "");

/**
 * Resolves a single Jest argument list for `pre-push` so at most one Jest pool spawns.
 *
 * Returns `["--ci"]` when any pushed file affects global test configuration,
 * `--findRelatedTests` for normal code/JSON pushes, or `null` for non-code pushes.
 *
 * @param {string[]} pushedFiles - File paths passed by Lefthook `{push_files}`.
 * @returns {string[] | null} Jest CLI arguments, or `null` to skip Jest.
 */
export const resolvePrePushJestArgs = (pushedFiles) => {
  if (pushedFiles.length === 0) {
    return null;
  }

  const normalized = pushedFiles.map((filePath) =>
    normalizeRelativePath(filePath)
  );

  const shouldRunFullSuite = normalized.some(
    (filePath) =>
      FULL_SUITE_EXACT_FILES.has(filePath) ||
      FULL_SUITE_PATTERNS.some((pattern) => pattern.test(filePath))
  );

  if (shouldRunFullSuite) {
    return ["--ci"];
  }

  const codeFiles = normalized.filter((filePath) =>
    CODE_FILE_PATTERN.test(filePath)
  );
  if (codeFiles.length === 0) {
    return null;
  }

  return [
    "--ci",
    "--bail",
    "--findRelatedTests",
    ...codeFiles,
    "--passWithNoTests",
  ];
};

const runJest = async (args) => {
  const child = spawn(JEST_BIN, args, { stdio: "inherit" });
  try {
    const [code] = await once(child, "close");
    return code ?? 1;
  } catch (error) {
    console.error(`Failed to run ${JEST_BIN}:`, error);
    return 1;
  }
};

const isDirectExecution = () => {
  const [, entryPath] = process.argv;
  if (!entryPath) {
    return false;
  }
  return path.resolve(entryPath) === import.meta.filename;
};

if (isDirectExecution()) {
  const jestArgs = resolvePrePushJestArgs(process.argv.slice(2));
  if (jestArgs === null) {
    process.exit(0);
  }

  const exitCode = await runJest(jestArgs);
  process.exit(exitCode);
}
