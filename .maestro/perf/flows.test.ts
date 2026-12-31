import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

import { parseAllDocuments } from "yaml";

const ROOT_DIR = process.cwd();
const PERF_DIR = path.resolve(ROOT_DIR, ".maestro", "perf");

const ALL_FLOWS = [
  {
    name: "thumbwheel-scroll",
    path: path.resolve(PERF_DIR, "thumbwheel-scroll.yaml"),
  },
  {
    name: "menu-tabs-swipe",
    path: path.resolve(PERF_DIR, "menu-tabs-swipe.yaml"),
  },
  {
    name: "timer-workout-run",
    path: path.resolve(PERF_DIR, "timer-workout-run.yaml"),
  },
];

const isMaestroSyntaxCheckEnabled = process.env.VERIFY_MAESTRO_SYNTAX === "1";

describe("Maestro Performance Benchmark Flows", () => {
  describe("yaml structure and schema validation", () => {
    it.each(ALL_FLOWS)(
      "parses $name flow without syntax errors",
      ({ path: flowPath }) => {
        const content = fs.readFileSync(flowPath, "utf-8");
        const documents = parseAllDocuments(content);
        expect(documents.length).toBeGreaterThanOrEqual(2);
        for (const doc of documents) {
          expect(doc.errors).toHaveLength(0);
        }
      }
    );
  });

  const describeMaestroSyntax = isMaestroSyntaxCheckEnabled
    ? describe
    : describe.skip;

  describeMaestroSyntax("maestro syntax check", () => {
    it.each(ALL_FLOWS)(
      "passes `maestro check-syntax` on $name flow when VERIFY_MAESTRO_SYNTAX=1",
      ({ name, path: flowPath }) => {
        const result = spawnSync("maestro", ["check-syntax", flowPath], {
          encoding: "utf-8",
        });

        const errorCode = (result.error as NodeJS.ErrnoException | undefined)
          ?.code;
        if (errorCode === "ENOENT") {
          console.info(
            `Skipping \`maestro check-syntax\` for ${name}: Maestro CLI is not installed in the environment.`
          );
          return;
        }

        expect(result.error).toBeUndefined();
        expect(result.status).toBe(0);
      }
    );
  });
});
