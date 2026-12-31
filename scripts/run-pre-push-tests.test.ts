import { spawnSync } from "node:child_process";
import path from "node:path";
import { pathToFileURL } from "node:url";

const SCRIPT_URL = pathToFileURL(
  path.resolve(process.cwd(), "scripts/run-pre-push-tests.mjs")
).href;

const evaluateArgs = (files: string[]): string[] | null => {
  const script = `
    import { resolvePrePushJestArgs } from ${JSON.stringify(SCRIPT_URL)};
    process.stdout.write(JSON.stringify(resolvePrePushJestArgs(${JSON.stringify(files)})));
  `;
  const proc = spawnSync(
    process.execPath,
    ["--input-type=module", "-e", script],
    { encoding: "utf-8" }
  );
  if (proc.status !== 0) {
    throw new Error(proc.stderr || `Exited with status ${proc.status}`);
  }
  return JSON.parse(proc.stdout) as string[] | null;
};

describe("scripts/run-pre-push-tests.mjs", () => {
  it("skips Jest for empty or docs-only pushes", () => {
    expect(evaluateArgs([])).toBeNull();
    expect(evaluateArgs(["README.md", "AGENTS.md"])).toBeNull();
  });

  it("runs related tests for normal source and JSON pushes", () => {
    expect(evaluateArgs(["env.ts", "README.md"])).toEqual([
      "--ci",
      "--bail",
      "--findRelatedTests",
      "env.ts",
      "--passWithNoTests",
    ]);
  });

  it("runs a single full Jest suite for config, lockfile, Maestro, or mixed pushes", () => {
    expect(evaluateArgs(["jest.config.ts"])).toEqual(["--ci"]);
    expect(evaluateArgs(["package.json", "env.ts"])).toEqual(["--ci"]);
    expect(evaluateArgs([".maestro/perf/timer-workout-run.yaml"])).toEqual([
      "--ci",
    ]);
    expect(evaluateArgs(["babel.config.js", "hooks/use-timer.ts"])).toEqual([
      "--ci",
    ]);
  });
});
