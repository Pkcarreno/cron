import { spawnSync } from "node:child_process";
import path from "node:path";
import { pathToFileURL } from "node:url";

const LINT_SCRIPT_URL = pathToFileURL(
  path.resolve(process.cwd(), "scripts/lint.mjs")
).href;

const evaluateLintModule = <T>(expression: string): T => {
  const script = `
    import { buildLintInvocation, requiresReactNativePlugin } from ${JSON.stringify(LINT_SCRIPT_URL)};
    const result = (${expression});
    process.stdout.write(JSON.stringify(result));
  `;
  const proc = spawnSync(
    process.execPath,
    ["--input-type=module", "-e", script],
    {
      encoding: "utf-8",
    }
  );
  if (proc.status !== 0) {
    throw new Error(proc.stderr || `Exited with status ${proc.status}`);
  }
  return JSON.parse(proc.stdout) as T;
};

interface LintPlan {
  mode: "check" | "fix";
  oxfmtArgs: string[];
  oxlintArgs: string[] | null;
  useNativeConfig: boolean;
}

describe("scripts/lint.mjs", () => {
  describe("requiresReactNativePlugin", () => {
    it("enables the React Native plugin for empty targets, JSX/TSX files, and RN imports", () => {
      expect(evaluateLintModule<boolean>("requiresReactNativePlugin([])")).toBe(
        true
      );
      expect(
        evaluateLintModule<boolean>(
          'requiresReactNativePlugin(["components/button.tsx"], () => "")'
        )
      ).toBe(true);
      expect(
        evaluateLintModule<boolean>(
          'requiresReactNativePlugin(["helpers/haptics.ts"], () => \'import { Platform } from "react-native";\')'
        )
      ).toBe(true);
      expect(
        evaluateLintModule<boolean>(
          'requiresReactNativePlugin(["helpers/style.ts"], () => "const s = StyleSheet.create({});")'
        )
      ).toBe(true);
      expect(
        evaluateLintModule<boolean>(
          'requiresReactNativePlugin(["missing.ts"], () => { throw new Error("ENOENT"); })'
        )
      ).toBe(true);
    });

    it("skips the React Native plugin for pure TypeScript files", () => {
      expect(
        evaluateLintModule<boolean>(
          'requiresReactNativePlugin(["env.ts"], () => "export const value = 1;")'
        )
      ).toBe(false);
    });
  });

  describe("buildLintInvocation", () => {
    it("runs full 525-rule oxlint and oxfmt for full-repo check", () => {
      const plan = evaluateLintModule<LintPlan>(
        'buildLintInvocation("check", [])'
      );

      expect(plan.mode).toBe("check");
      expect(plan.useNativeConfig).toBe(false);
      expect(plan.oxfmtArgs).toEqual([
        "--check",
        "--no-error-on-unmatched-pattern",
        ".",
      ]);
      expect(plan.oxlintArgs).toEqual([]);
    });

    it("uses oxlint.native.config.ts for pure-TS file targets", () => {
      const plan = evaluateLintModule<LintPlan>(
        'buildLintInvocation("fix", ["env.ts"], { readFileFn: () => "export const x = 1;" })'
      );

      expect(plan.useNativeConfig).toBe(true);
      expect(plan.oxlintArgs).toEqual([
        "-c",
        "oxlint.native.config.ts",
        "--fix",
        "env.ts",
      ]);
      expect(plan.oxfmtArgs).toEqual([
        "--write",
        "--no-error-on-unmatched-pattern",
        "env.ts",
      ]);
    });

    it("skips oxlint when explicit targets contain only non-JS/TS files", () => {
      const plan = evaluateLintModule<LintPlan>(
        'buildLintInvocation("check", ["README.md"])'
      );

      expect(plan.oxlintArgs).toBeNull();
      expect(plan.oxfmtArgs).toEqual([
        "--check",
        "--no-error-on-unmatched-pattern",
        "README.md",
      ]);
    });

    it("keeps full config when targeting a TSX file", () => {
      const plan = evaluateLintModule<LintPlan>(
        'buildLintInvocation("check", ["components/button.tsx"])'
      );

      expect(plan.useNativeConfig).toBe(false);
      expect(plan.oxlintArgs).toEqual(["components/button.tsx"]);
    });
  });
});
