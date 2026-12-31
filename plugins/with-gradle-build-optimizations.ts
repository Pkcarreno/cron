import type { ExpoConfig } from "@expo/config";
import { withGradleProperties } from "@expo/config-plugins";
import type { AndroidConfig } from "@expo/config-plugins";

/**
 * Options for the Gradle build optimizations config plugin.
 */
export interface WithGradleBuildOptimizationsOptions {
  /** Enables Gradle local task output caching via `org.gradle.caching`. Defaults to true. */
  isBuildCacheEnabled?: boolean;
}

const upsertGradleProperty = (
  properties: AndroidConfig.Properties.PropertiesItem[],
  key: string,
  value: string
): AndroidConfig.Properties.PropertiesItem[] => {
  let hasMatch = false;
  const updatedProperties = properties.map((item) => {
    if (item.type === "property" && item.key === key) {
      hasMatch = true;
      return {
        key,
        type: "property" as const,
        value,
      };
    }
    return item;
  });

  if (!hasMatch) {
    updatedProperties.push({
      key,
      type: "property",
      value,
    });
  }

  return updatedProperties;
};

/**
 * Enables Gradle build caching in parsed Gradle properties.
 *
 * Enabling `org.gradle.caching` lets Gradle reuse task outputs across worktrees and CI
 * via `~/.gradle/caches/build-cache-1`. Machine-specific JVM heap limits such as
 * `org.gradle.jvmargs` and `kotlin.daemon.jvmargs` must stay in user-local
 * `~/.gradle/gradle.properties` so high-memory machines remain unrestricted.
 *
 * @param properties - Parsed entries from `android/gradle.properties`.
 * @param options - Build cache configuration overrides.
 * @returns Updated Gradle properties list without duplicate keys.
 */
export const setGradleBuildProperties = (
  properties: AndroidConfig.Properties.PropertiesItem[],
  options?: WithGradleBuildOptimizationsOptions
): AndroidConfig.Properties.PropertiesItem[] => {
  const isBuildCacheEnabled = options?.isBuildCacheEnabled ?? true;

  return upsertGradleProperty(
    properties,
    "org.gradle.caching",
    String(isBuildCacheEnabled)
  );
};

/**
 * Configures Gradle build cache during Expo prebuild.
 *
 * @param config - The Expo project configuration object.
 * @param options - Optional build cache override.
 * @returns Modified Expo configuration with the Gradle properties mod registered.
 */
export const withGradleBuildOptimizations = (
  config: ExpoConfig,
  options?: WithGradleBuildOptimizationsOptions
): ExpoConfig =>
  withGradleProperties(config, (gradleConfig) => {
    gradleConfig.modResults = setGradleBuildProperties(
      gradleConfig.modResults,
      options
    );
    return gradleConfig;
  });

export default withGradleBuildOptimizations;
