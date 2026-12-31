import type { ConfigContext } from "@expo/config";

import appConfig, {
  DEFAULT_ANDROID_BUILD_ARCHS,
  resolveAndroidBuildArchs,
} from "./app.config";
import Env from "./env";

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
  it("defaults to arm64-v8a, armeabi-v7a, and x86_64 without obsolete x86", () => {
    expect(resolveAndroidBuildArchs(undefined)).toEqual([
      ...DEFAULT_ANDROID_BUILD_ARCHS,
    ]);
    expect(resolveAndroidBuildArchs("   ")).toEqual([
      ...DEFAULT_ANDROID_BUILD_ARCHS,
    ]);
  });

  it("parses single ABI and comma-separated ABI overrides", () => {
    expect(resolveAndroidBuildArchs("arm64-v8a")).toEqual(["arm64-v8a"]);
    expect(resolveAndroidBuildArchs("arm64-v8a, x86_64")).toEqual([
      "arm64-v8a",
      "x86_64",
    ]);
  });

  it("deduplicates entries, drops invalid ABIs, and falls back when none remain", () => {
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

  it("registers with-abi-splits plugin with expected configuration", () => {
    const evaluatedConfig = appConfig(createConfigContext());

    expect(evaluatedConfig.plugins).toBeDefined();

    const abiSplitsPluginEntry = evaluatedConfig.plugins?.find((plugin) => {
      if (Array.isArray(plugin)) {
        return plugin[0] === "./plugins/with-abi-splits";
      }
      return plugin === "./plugins/with-abi-splits";
    });

    expect(abiSplitsPluginEntry).toBeDefined();
    expect(abiSplitsPluginEntry).toEqual([
      "./plugins/with-abi-splits",
      {
        architectures: ["arm64-v8a", "armeabi-v7a", "x86_64"],
        enabled: Env.EXPO_PUBLIC_APP_ENV === "production",
        universalApk: true,
      },
    ]);
  });

  it("configures expo-build-properties android.buildArchs without x86 by default", () => {
    delete process.env.EXPO_ANDROID_BUILD_ARCHS;
    const evaluatedConfig = appConfig(createConfigContext());

    const buildPropertiesEntry = evaluatedConfig.plugins?.find(
      (plugin) => Array.isArray(plugin) && plugin[0] === "expo-build-properties"
    ) as [string, { android?: { buildArchs?: string[] } }] | undefined;

    expect(buildPropertiesEntry?.[1].android?.buildArchs).toEqual([
      "arm64-v8a",
      "armeabi-v7a",
      "x86_64",
    ]);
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

  it("registers with-gradle-build-optimizations plugin", () => {
    const evaluatedConfig = appConfig(createConfigContext());

    expect(evaluatedConfig.plugins).toContain(
      "./plugins/with-gradle-build-optimizations"
    );
  });
});
