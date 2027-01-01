import type { ConfigContext } from "@expo/config";

import appConfig, {
  DEFAULT_ANDROID_BUILD_ARCHS,
  resolveAndroidBuildArchs,
  resolveAndroidUniversalApk,
} from "./app.config";

const createConfigContext = (): ConfigContext => ({
  config: {
    name: "cron",
    slug: "cron",
  },
  packageJsonPath: "/mock/root/package.json",
  projectRoot: "/mock/root",
  staticConfigPath: null,
});

describe("resolveAndroidBuildArchs", () => {
  it("falls back to DEFAULT_ANDROID_BUILD_ARCHS when input is undefined or blank", () => {
    expect(resolveAndroidBuildArchs(undefined)).toEqual([
      ...DEFAULT_ANDROID_BUILD_ARCHS,
    ]);
    expect(resolveAndroidBuildArchs("   ")).toEqual([
      ...DEFAULT_ANDROID_BUILD_ARCHS,
    ]);
  });

  it("parses, deduplicates, drops invalid ABIs, and falls back when none remain", () => {
    expect(resolveAndroidBuildArchs("arm64-v8a")).toEqual(["arm64-v8a"]);
    expect(resolveAndroidBuildArchs("arm64-v8a, x86_64")).toEqual([
      "arm64-v8a",
      "x86_64",
    ]);
    expect(
      resolveAndroidBuildArchs("arm64-v8a, invalid-abi, arm64-v8a, x86_64")
    ).toEqual(["arm64-v8a", "x86_64"]);
    expect(resolveAndroidBuildArchs("mips, riscv64")).toEqual([
      ...DEFAULT_ANDROID_BUILD_ARCHS,
    ]);
  });
});

describe("resolveAndroidUniversalApk", () => {
  it("defaults to true and disables universal APK only for false or 0", () => {
    expect(resolveAndroidUniversalApk(undefined)).toBe(true);
    expect(resolveAndroidUniversalApk("")).toBe(true);
    expect(resolveAndroidUniversalApk("true")).toBe(true);
    expect(resolveAndroidUniversalApk("1")).toBe(true);
    expect(resolveAndroidUniversalApk("false")).toBe(false);
    expect(resolveAndroidUniversalApk("FALSE")).toBe(false);
    expect(resolveAndroidUniversalApk("0")).toBe(false);
  });
});

describe("appConfig", () => {
  const originalBuildArchs = process.env.EXPO_ANDROID_BUILD_ARCHS;
  const originalUniversalApk = process.env.EXPO_ANDROID_UNIVERSAL_APK;

  afterEach(() => {
    if (originalBuildArchs === undefined) {
      delete process.env.EXPO_ANDROID_BUILD_ARCHS;
    } else {
      process.env.EXPO_ANDROID_BUILD_ARCHS = originalBuildArchs;
    }
    if (originalUniversalApk === undefined) {
      delete process.env.EXPO_ANDROID_UNIVERSAL_APK;
    } else {
      process.env.EXPO_ANDROID_UNIVERSAL_APK = originalUniversalApk;
    }
  });

  it("propagates EXPO_ANDROID_BUILD_ARCHS and EXPO_ANDROID_UNIVERSAL_APK to native plugins", () => {
    process.env.EXPO_ANDROID_BUILD_ARCHS = "arm64-v8a";
    process.env.EXPO_ANDROID_UNIVERSAL_APK = "false";
    const evaluatedConfig = appConfig(createConfigContext());

    const buildPropertiesEntry = evaluatedConfig.plugins?.find(
      (plugin) => Array.isArray(plugin) && plugin[0] === "expo-build-properties"
    ) as [string, { android?: { buildArchs?: string[] } }] | undefined;

    const abiSplitsEntry = evaluatedConfig.plugins?.find(
      (plugin) =>
        Array.isArray(plugin) && plugin[0] === "./plugins/with-abi-splits"
    ) as
      | [string, { architectures?: string[]; universalApk?: boolean }]
      | undefined;

    expect(buildPropertiesEntry?.[1].android?.buildArchs).toEqual([
      "arm64-v8a",
    ]);
    expect(abiSplitsEntry?.[1].architectures).toEqual(["arm64-v8a"]);
    expect(abiSplitsEntry?.[1].universalApk).toBe(false);
  });
});
