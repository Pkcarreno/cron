import type { ConfigContext } from "@expo/config";

import appConfig, {
  DEFAULT_ANDROID_BUILD_ARCHS,
  resolveAndroidBuildArchs,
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

describe("appConfig", () => {
  const originalBuildArchs = process.env.EXPO_ANDROID_BUILD_ARCHS;

  afterEach(() => {
    if (originalBuildArchs === undefined) {
      delete process.env.EXPO_ANDROID_BUILD_ARCHS;
    } else {
      process.env.EXPO_ANDROID_BUILD_ARCHS = originalBuildArchs;
    }
  });

  it("respects EXPO_ANDROID_BUILD_ARCHS environment override", () => {
    process.env.EXPO_ANDROID_BUILD_ARCHS = "arm64-v8a";
    const evaluatedConfig = appConfig(createConfigContext());

    const buildPropertiesEntry = evaluatedConfig.plugins?.find(
      (plugin) => Array.isArray(plugin) && plugin[0] === "expo-build-properties"
    ) as [string, { android?: { buildArchs?: string[] } }] | undefined;

    expect(buildPropertiesEntry?.[1].android?.buildArchs).toEqual([
      "arm64-v8a",
    ]);
  });
});
