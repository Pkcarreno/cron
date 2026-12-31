/* oxlint-disable node/global-require, unicorn/prefer-module */
const crypto = require("node:crypto");
const path = require("node:path");

const esbuild = require("esbuild");

const TRANSFORMER_VERSION = "1";

const resolveLoader = (filename) => {
  const ext = path.extname(filename).toLowerCase();
  if (ext === ".tsx") {
    return "tsx";
  }
  if (ext === ".ts" || ext === ".mts" || ext === ".cts") {
    return "ts";
  }
  if (ext === ".jsx") {
    return "jsx";
  }
  return "js";
};

/**
 * Generates a deterministic cache key for Jest transform caching.
 *
 * @param {string} sourceText - Raw file contents.
 * @param {string} sourcePath - Absolute path to the source file.
 * @returns {string} Hex SHA-256 digest representing the transform inputs.
 */
const getCacheKey = (sourceText, sourcePath) =>
  crypto
    .createHash("sha256")
    .update(TRANSFORMER_VERSION)
    .update("\0")
    .update(esbuild.version)
    .update("\0")
    .update(sourcePath)
    .update("\0")
    .update(sourceText)
    .digest("hex");

/**
 * Transforms JavaScript, TypeScript, and JSX files to CommonJS via esbuild for Node Jest suites.
 *
 * Replaces `import.meta.filename` and `import.meta.dirname` with CommonJS equivalents
 * so ESM-authored scripts execute under Jest's CommonJS runtime.
 *
 * @param {string} sourceText - Raw file contents.
 * @param {string} sourcePath - Absolute path to the source file.
 * @returns {{ code: string }} Compiled CommonJS module code with inline sourcemaps.
 */
const process = (sourceText, sourcePath) => {
  const result = esbuild.transformSync(sourceText, {
    define: {
      "import.meta.dirname": "__dirname",
      "import.meta.filename": "__filename",
    },
    format: "cjs",
    jsx: "automatic",
    loader: resolveLoader(sourcePath),
    sourcefile: sourcePath,
    sourcemap: "inline",
    target: "node22",
  });

  return { code: result.code };
};

module.exports = {
  getCacheKey,
  process,
};
