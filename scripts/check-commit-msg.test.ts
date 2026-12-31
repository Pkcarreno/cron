import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const SCRIPT_PATH = path.resolve(process.cwd(), "scripts/check-commit-msg.mjs");

const runCommitMsgCheck = (message: string) => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "cron-commit-msg-"));
  const messageFile = path.join(tempDir, "COMMIT_EDITMSG");
  fs.writeFileSync(messageFile, message, "utf-8");

  try {
    return spawnSync(process.execPath, [SCRIPT_PATH, messageFile], {
      encoding: "utf-8",
    });
  } finally {
    fs.rmSync(tempDir, { force: true, recursive: true });
  }
};

describe("check-commit-msg", () => {
  it("accepts valid conventional commit headers with and without scope or breaking marker", () => {
    expect(runCommitMsgCheck("feat: add stopwatch mode").status).toBe(0);
    expect(
      runCommitMsgCheck("perf(hooks): bypass pnpm wrappers in lefthook").status
    ).toBe(0);
    expect(
      runCommitMsgCheck("refactor(timer)!: replace tick callback contract")
        .status
    ).toBe(0);
  });

  it("ignores git comment lines and allows multiline bodies", () => {
    const message = [
      "# Please enter the commit message for your changes.",
      "",
      "fix(audio): prevent truncation on round change",
      "",
      "Keep tail padding enabled after resampling.",
    ].join("\n");

    expect(runCommitMsgCheck(message).status).toBe(0);
  });

  it("bypasses git-generated merge, revert, and fixup commits", () => {
    const bypassedMessages = [
      "Merge branch 'master' into feat/timer",
      'Revert "feat: add beep"',
      "fixup! feat: add timer",
      "squash! fix: adjust layout",
      "amend! chore: update lockfile",
      "Automatic merge failed",
      "Auto-merged origin/master",
    ];

    for (const message of bypassedMessages) {
      expect(runCommitMsgCheck(message).status).toBe(0);
    }
  });

  it("rejects empty messages and malformed headers", () => {
    expect(runCommitMsgCheck("# only comments\n  \n").status).toBe(1);
    expect(runCommitMsgCheck("update timer code").status).toBe(1);
  });

  it("rejects invalid types, uppercase types, empty subjects, trailing periods, and long headers", () => {
    const invalidMessages = [
      "wip: draft changes",
      "Feat: uppercase type",
      "fix(timer):   ",
      "fix(timer): trailing period.",
      `chore: ${"a".repeat(94)}`,
    ];

    for (const message of invalidMessages) {
      const result = runCommitMsgCheck(message);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain("Invalid commit message:");
    }
  });
});
