import type { ExpoConfig } from "@expo/config";
import { withGradleProperties } from "@expo/config-plugins";
import type { AndroidConfig } from "@expo/config-plugins";

/**
 * Default JVM heap cap for the Kotlin compiler daemon.
 * Bounds memory usage alongside Gradle and CMake on 14 GiB hosts.
 */
export const DEFAULT_KOTLIN_DAEMON_JVM_ARGS = "-Xmx1536m";

/**
 * Options for the Gradle build optimizations config plugin.
 */
export interface WithGradleBuildOptimizationsOptions {
  /** Enables Gradle local task output caching via `org.gradle.caching`. Defaults to true. */
  isBuildCacheEnabled?: boolean;
  /** Overrides `kotlin.daemon.jvmargs`. A blank string leaves the property unchanged. */
  kotlinDaemonJvmArgs?: string;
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
 * Applies build cache and Kotlin daemon heap settings to parsed Gradle properties.
 *
 * Enabling `org.gradle.caching` lets Gradle reuse task outputs across worktrees and CI
 * via `~/.gradle/caches/build-cache-1`. Capping `kotlin.daemon.jvmargs` limits compiler
 * heap pressure during React Native native builds.
 *
 * @param properties - Parsed entries from `android/gradle.properties`.
 * @param options - Cache and Kotlin daemon configuration overrides.
 * @returns Updated Gradle properties list without duplicate keys.
 */
export const setGradleBuildProperties = (
  properties: AndroidConfig.Properties.PropertiesItem[],
  options?: WithGradleBuildOptimizationsOptions
): AndroidConfig.Properties.PropertiesItem[] => {
  const isBuildCacheEnabled = options?.isBuildCacheEnabled ?? true;
  const rawKotlinDaemonJvmArgs =
    options?.kotlinDaemonJvmArgs ?? DEFAULT_KOTLIN_DAEMON_JVM_ARGS;
  const trimmedKotlinDaemonJvmArgs = rawKotlinDaemonJvmArgs.trim();

  let updatedProperties = upsertGradleProperty(
    properties,
    "org.gradle.caching",
    String(isBuildCacheEnabled)
  );

  if (trimmedKotlinDaemonJvmArgs.length > 0) {
    updatedProperties = upsertGradleProperty(
      updatedProperties,
      "kotlin.daemon.jvmargs",
      trimmedKotlinDaemonJvmArgs
    );
  }

  return updatedProperties;
};

/**
 * Configures Gradle build cache and Kotlin daemon JVM arguments during Expo prebuild.
 *
 * @param config - The Expo project configuration object.
 * @param options - Optional cache and Kotlin daemon heap overrides.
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
