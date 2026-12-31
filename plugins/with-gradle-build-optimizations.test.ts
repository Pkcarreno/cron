import type { ExpoConfig } from "@expo/config";
import type {
  AndroidConfig,
  ExportedConfigWithProps,
} from "@expo/config-plugins";

import {
  setGradleBuildProperties,
  withGradleBuildOptimizations,
} from "./with-gradle-build-optimizations";

type GradlePropertiesModFunction = (props: {
  modResults: AndroidConfig.Properties.PropertiesItem[];
}) => Promise<{ modResults: AndroidConfig.Properties.PropertiesItem[] }>;

const getPropertyValues = (
  properties: AndroidConfig.Properties.PropertiesItem[],
  key: string
): string[] =>
  properties
    .filter(
      (
        item
      ): item is Extract<
        AndroidConfig.Properties.PropertiesItem,
        { type: "property" }
      > => item.type === "property" && item.key === key
    )
    .map((item) => item.value);

describe("withGradleBuildOptimizations config plugin", () => {
  describe("setGradleBuildProperties", () => {
    it("inserts org.gradle.caching and preserves unrelated properties and comments", () => {
      const initialProperties: AndroidConfig.Properties.PropertiesItem[] = [
        { type: "comment", value: "# Base config" },
        { type: "empty" },
        { key: "org.gradle.parallel", type: "property", value: "true" },
        { key: "kotlin.daemon.jvmargs", type: "property", value: "-Xmx4096m" },
      ];

      const updated = setGradleBuildProperties(initialProperties);

      expect(getPropertyValues(updated, "org.gradle.caching")).toEqual([
        "true",
      ]);
      expect(updated[0]).toEqual({ type: "comment", value: "# Base config" });
      expect(updated[1]).toEqual({ type: "empty" });
      expect(getPropertyValues(updated, "org.gradle.parallel")).toEqual([
        "true",
      ]);
      expect(getPropertyValues(updated, "kotlin.daemon.jvmargs")).toEqual([
        "-Xmx4096m",
      ]);
    });

    it("updates org.gradle.caching idempotently without duplicates", () => {
      const initialProperties: AndroidConfig.Properties.PropertiesItem[] = [
        { key: "org.gradle.caching", type: "property", value: "false" },
      ];

      const firstPass = setGradleBuildProperties(initialProperties);
      const secondPass = setGradleBuildProperties(firstPass);

      expect(getPropertyValues(secondPass, "org.gradle.caching")).toEqual([
        "true",
      ]);
      expect(secondPass).toHaveLength(1);
    });

    it("respects isBuildCacheEnabled override", () => {
      const updated = setGradleBuildProperties([], {
        isBuildCacheEnabled: false,
      });

      expect(getPropertyValues(updated, "org.gradle.caching")).toEqual([
        "false",
      ]);
    });
  });

  describe("withGradleBuildOptimizations plugin wrapper", () => {
    it("registers gradleProperties mod and updates modResults", async () => {
      const baseConfig: ExpoConfig = {
        name: "test-app",
        slug: "test-app",
      };

      const configured = withGradleBuildOptimizations(baseConfig);
      const gradlePropertiesMod = (
        configured as ExportedConfigWithProps<
          AndroidConfig.Properties.PropertiesItem[]
        >
      ).mods?.android
        ?.gradleProperties as unknown as GradlePropertiesModFunction;

      expect(gradlePropertiesMod).toBeDefined();

      const result = await gradlePropertiesMod({
        modResults: [
          {
            key: "reactNativeArchitectures",
            type: "property",
            value: "arm64-v8a",
          },
        ],
      });

      expect(
        getPropertyValues(result.modResults, "org.gradle.caching")
      ).toEqual(["true"]);
      expect(
        getPropertyValues(result.modResults, "reactNativeArchitectures")
      ).toEqual(["arm64-v8a"]);
      expect(
        getPropertyValues(result.modResults, "kotlin.daemon.jvmargs")
      ).toEqual([]);
    });
  });
});
