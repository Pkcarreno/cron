import os from "node:os";

import type { Config } from "jest";

const BYTES_PER_GIB = 1024 ** 3;
const GIB_PER_WORKER = 3;

export const NODE_PROJECT_TEST_MATCH = [
  "<rootDir>/app.config.test.ts",
  "<rootDir>/jest.config.test.ts",
  "<rootDir>/.maestro/**/*.test.ts",
  "<rootDir>/plugins/**/*.test.ts",
  "<rootDir>/scripts/**/*.test.ts",
  "<rootDir>/helpers/timer/factory.test.ts",
  "<rootDir>/helpers/timer/milestone-scheduler.test.ts",
  "<rootDir>/helpers/timer/schemas.test.ts",
  "<rootDir>/helpers/timer/strategies/**/*.test.ts",
  "<rootDir>/helpers/timer/utils/**/*.test.ts",
];

const NODE_PROJECT_IGNORE_PATTERNS = [
  "<rootDir>/app\\.config\\.test\\.ts$",
  "<rootDir>/jest\\.config\\.test\\.ts$",
  "<rootDir>/\\.maestro/.*\\.test\\.ts$",
  "<rootDir>/plugins/.*\\.test\\.ts$",
  "<rootDir>/scripts/.*\\.test\\.ts$",
  "<rootDir>/helpers/timer/factory\\.test\\.ts$",
  "<rootDir>/helpers/timer/milestone-scheduler\\.test\\.ts$",
  "<rootDir>/helpers/timer/schemas\\.test\\.ts$",
  "<rootDir>/helpers/timer/strategies/.*\\.test\\.ts$",
  "<rootDir>/helpers/timer/utils/.*\\.test\\.ts$",
];

export interface MaxWorkersResolutionOptions {
  cpuCount?: number;
  envValue?: string;
  totalMemoryBytes?: number;
}

/**
 * Scales Jest workers from host RAM and CPU count, with optional JEST_MAX_WORKERS override.
 *
 * Protects constrained hosts from swap thrashing while letting high-memory machines
 * use all available CPUs without artificial ceilings.
 *
 * @param options - Optional host metrics and environment overrides for deterministic testing.
 * @returns Jest `maxWorkers` value (positive integer or percentage string).
 */
export const resolveMaxWorkers = (
  options: MaxWorkersResolutionOptions = {}
): number | string => {
  const rawEnvValue = (
    options.envValue ?? process.env.JEST_MAX_WORKERS
  )?.trim();
  if (rawEnvValue) {
    if (/^\d+%$/u.test(rawEnvValue)) {
      return rawEnvValue;
    }
    const parsedInt = Number(rawEnvValue);
    if (Number.isInteger(parsedInt) && parsedInt > 0) {
      return parsedInt;
    }
  }

  const cpuCount = options.cpuCount ?? os.availableParallelism();
  const totalMemoryBytes = options.totalMemoryBytes ?? os.totalmem();

  const cpuCap = Math.max(1, cpuCount - 1);
  const ramCap = Math.max(
    1,
    Math.floor(totalMemoryBytes / (GIB_PER_WORKER * BYTES_PER_GIB))
  );

  return Math.min(cpuCap, ramCap);
};

const config: Config = {
  maxWorkers: resolveMaxWorkers(),
  projects: [
    {
      displayName: "node",
      moduleNameMapper: {
        "^@/(.*)$": "<rootDir>/$1",
      },
      testEnvironment: "node",
      testMatch: NODE_PROJECT_TEST_MATCH,
      testPathIgnorePatterns: [
        "/node_modules/",
        "/.agents/",
        "<rootDir>/.worktrees/",
      ],
      transform: {
        "^.+\\.[jt]sx?$": "<rootDir>/scripts/jest-esbuild-transformer.cjs",
      },
    },
    {
      displayName: "react-native",
      preset: "jest-expo",
      setupFilesAfterEnv: ["<rootDir>/jest.setup.ts"],
      testPathIgnorePatterns: [
        "/node_modules/",
        "/.agents/",
        "<rootDir>/.worktrees/",
        ...NODE_PROJECT_IGNORE_PATTERNS,
      ],
      transformIgnorePatterns: [
        "node_modules/(?!(.pnpm|react-native|@react-native|@react-native-community|expo|@expo|@expo-google-fonts|react-navigation|@react-navigation|@sentry/react-native|native-base|standard-navigation|jotai))",
        "/node_modules/react-native-reanimated/plugin/",
        "/node_modules/@react-native/babel-preset/",
      ],
    },
  ],
  workerIdleMemoryLimit: "768MB",
};

export default config;
