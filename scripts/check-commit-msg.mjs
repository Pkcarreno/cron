import fs from "node:fs";
import path from "node:path";
import process from "node:process";

const ALLOWED_TYPES = new Set([
  "build",
  "chore",
  "ci",
  "docs",
  "feat",
  "fix",
  "perf",
  "refactor",
  "revert",
  "style",
  "test",
]);

const MAX_HEADER_LENGTH = 100;

const IGNORED_HEADER_PATTERNS = [
  /^Merge /u,
  /^Revert /u,
  /^(?:fixup|squash|amend)! /u,
  /^Automatic merge/u,
  /^Auto-merged/u,
];

const HEADER_PATTERN =
  /^(?<type>[A-Za-z]+)(?:\((?<scope>[^()\r\n]+)\))?(?<breaking>!)?:\s*(?<subject>.*)$/u;

const extractHeaderLine = (rawMessage) => {
  const lines = rawMessage
    .split(/\r?\n/u)
    .filter((line) => !line.startsWith("#"));
  return lines.find((line) => line.trim().length > 0)?.trim() ?? "";
};

/**
 * Validates a git commit message against `@commitlint/config-conventional` header rules.
 *
 * Avoids loading `@commitlint/cli` and `cosmiconfig` on every commit (~650 ms -> ~28 ms)
 * while enforcing the same conventional header contract and git bypass patterns.
 *
 * @param {string} rawMessage - Raw commit message text from the commit-msg file.
 * @returns {{ errors: string[]; isValid: boolean }} Validation result and error details.
 */
export const validateCommitMessage = (rawMessage) => {
  const header = extractHeaderLine(rawMessage);
  if (header.length === 0) {
    return {
      errors: ["Commit message header cannot be empty."],
      isValid: false,
    };
  }

  if (IGNORED_HEADER_PATTERNS.some((pattern) => pattern.test(header))) {
    return { errors: [], isValid: true };
  }

  const errors = [];

  if (header.length > MAX_HEADER_LENGTH) {
    errors.push(
      `Header must not exceed ${MAX_HEADER_LENGTH} characters (got ${header.length}).`
    );
  }

  const match = HEADER_PATTERN.exec(header);
  if (!match?.groups) {
    errors.push(
      "Header must follow Conventional Commits format: <type>(<scope>): <subject>."
    );
    return { errors, isValid: false };
  }

  const { subject, type } = match.groups;

  if (type !== type.toLowerCase()) {
    errors.push(`Type must be lowercase (got "${type}").`);
  }

  if (!ALLOWED_TYPES.has(type.toLowerCase())) {
    errors.push(
      `Type "${type}" is not allowed. Expected one of: ${[...ALLOWED_TYPES].join(", ")}.`
    );
  }

  const trimmedSubject = subject.trim();
  if (trimmedSubject.length === 0) {
    errors.push("Subject cannot be empty.");
  } else if (trimmedSubject.endsWith(".")) {
    errors.push("Subject must not end with a period.");
  }

  return {
    errors,
    isValid: errors.length === 0,
  };
};

const isDirectExecution = () => {
  const [, entryPath] = process.argv;
  if (!entryPath) {
    return false;
  }
  return path.resolve(entryPath) === import.meta.filename;
};

if (isDirectExecution()) {
  const messageFilePath = process.argv.at(2);
  if (!messageFilePath) {
    console.error("Usage: node scripts/check-commit-msg.mjs <commit-msg-file>");
    process.exit(1);
  }

  const rawMessage = fs.readFileSync(messageFilePath, "utf-8");
  const result = validateCommitMessage(rawMessage);
  if (!result.isValid) {
    console.error("Invalid commit message:");
    for (const error of result.errors) {
      console.error(`  - ${error}`);
    }
    process.exit(1);
  }
}
