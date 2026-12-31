import type { ExpoConfig } from "@expo/config";
import type {
  AndroidConfig,
  ExportedConfigWithProps,
} from "@expo/config-plugins";

import Env from "../env";
import {
  DEFAULT_ARCHITECTURES,
  generateAbiSplitsBlock,
  setAbiSplits,
  withAbiSplits,
} from "./with-abi-splits";

const createBaseBuildGradle = (options?: {
  hasExistingSplits?: boolean;
}): string => {
  if (options?.hasExistingSplits) {
    return [
      'apply plugin: "com.android.application"',
      "",
      "android {",
      "    splits {",
      "        abi {",
      "            reset()",
      "            enable false",
      '            include "x86"',
      "        }",
      "    }",
      "",
      "    defaultConfig {",
      '        applicationId "com.pkcarreno.cron"',
      "    }",
      "}",
    ].join("\n");
  }

  return [
    'apply plugin: "com.android.application"',
    "",
    "android {",
    "    defaultConfig {",
    '        applicationId "com.pkcarreno.cron"',
    "    }",
    "}",
  ].join("\n");
};

type GradleModFunction = (props: {
  modResults: AndroidConfig.Paths.GradleProjectFile;
}) => Promise<{ modResults: AndroidConfig.Paths.GradleProjectFile }>;

describe("withAbiSplits config plugin", () => {
  describe("generateAbiSplitsBlock", () => {
    it("generates default block with arm64-v8a, armeabi-v7a, and x86_64 with universalApk true", () => {
      const block = generateAbiSplitsBlock();

      expect(block).toContain("splits {");
      expect(block).toContain("abi {");
      expect(block).toContain("reset()");
      expect(block).toContain("enable true");
      expect(block).toContain("universalApk true");
      expect(block).toContain('include "arm64-v8a", "armeabi-v7a", "x86_64"');
    });

    it("formats custom architectures and respects universalApk false", () => {
      const block = generateAbiSplitsBlock({
        architectures: ["arm64-v8a", "x86_64"],
        universalApk: false,
      });

      expect(block).toContain("universalApk false");
      expect(block).toContain('include "arm64-v8a", "x86_64"');
      expect(block).not.toContain("armeabi-v7a");
    });

    it("falls back to DEFAULT_ARCHITECTURES when empty architecture array is provided", () => {
      const block = generateAbiSplitsBlock({ architectures: [] });

      expect(block).toContain(
        `include ${DEFAULT_ARCHITECTURES.map((arch) => `"${arch}"`).join(", ")}`
      );
    });
  });

  describe("setAbiSplits", () => {
    it("injects splits.abi block into android block when enabled is true", () => {
      const updatedGradle = setAbiSplits(createBaseBuildGradle(), {
        enabled: true,
      });

      expect(updatedGradle).toContain("splits {");
      expect(updatedGradle).toContain("abi {");
      expect(updatedGradle).toContain("reset()");
      expect(updatedGradle).toContain("enable true");
      expect(updatedGradle).toContain("universalApk true");
      expect(updatedGradle).toContain(
        'include "arm64-v8a", "armeabi-v7a", "x86_64"'
      );
      expect(updatedGradle).toContain("defaultConfig {");
    });

    it("replaces an existing splits block idempotently without duplication", () => {
      const firstPass = setAbiSplits(
        createBaseBuildGradle({ hasExistingSplits: true }),
        { enabled: true }
      );
      const secondPass = setAbiSplits(firstPass, { enabled: true });

      expect(firstPass).toBe(secondPass);
      expect((secondPass.match(/splits\s*\{/gu) || []).length).toBe(1);
      expect(secondPass).toContain("enable true");
      expect(secondPass).toContain(
        'include "arm64-v8a", "armeabi-v7a", "x86_64"'
      );
      expect(secondPass).not.toContain("enable false");
    });

    it("throws an error when android block is missing in build.gradle", () => {
      expect(() => {
        setAbiSplits('apply plugin: "com.android.application"\n', {
          enabled: true,
        });
      }).toThrow(
        "Could not find 'android {' block in android/app/build.gradle"
      );
    });
  });

  describe("withAbiSplits plugin wrapper", () => {
    it("does not modify build.gradle if language is not groovy", async () => {
      const baseConfig: ExpoConfig = { name: "test-app", slug: "test-app" };
      const configured = withAbiSplits(baseConfig, { enabled: true });
      const gradleMod = (
        configured as ExportedConfigWithProps<AndroidConfig.Paths.GradleProjectFile>
      ).mods?.android?.appBuildGradle as unknown as GradleModFunction;

      const initialGradle: AndroidConfig.Paths.GradleProjectFile = {
        contents: createBaseBuildGradle(),
        language: "kt" as unknown as "groovy",
        path: "android/app/build.gradle.kts",
      };

      const modResult = await gradleMod({ modResults: initialGradle });
      expect(modResult.modResults.contents).toBe(initialGradle.contents);
    });

    it("gates default enablement on production env and honors enabled: false", async () => {
      const baseConfig: ExpoConfig = { name: "test-app", slug: "test-app" };
      const initialGradle: AndroidConfig.Paths.GradleProjectFile = {
        contents: createBaseBuildGradle(),
        language: "groovy",
        path: "android/app/build.gradle",
      };

      const defaultMod = (
        withAbiSplits(
          baseConfig
        ) as ExportedConfigWithProps<AndroidConfig.Paths.GradleProjectFile>
      ).mods?.android?.appBuildGradle as unknown as GradleModFunction;
      const defaultResult = await defaultMod({ modResults: initialGradle });

      if (Env.EXPO_PUBLIC_APP_ENV === "production") {
        expect(defaultResult.modResults.contents).toContain("splits {");
      } else {
        expect(defaultResult.modResults.contents).not.toContain("splits {");
      }

      const disabledMod = (
        withAbiSplits(baseConfig, {
          enabled: false,
        }) as ExportedConfigWithProps<AndroidConfig.Paths.GradleProjectFile>
      ).mods?.android?.appBuildGradle as unknown as GradleModFunction;
      const disabledResult = await disabledMod({ modResults: initialGradle });
      expect(disabledResult.modResults.contents).toBe(initialGradle.contents);
    });
  });
});
