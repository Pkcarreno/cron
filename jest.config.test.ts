import config, { resolveMaxWorkers } from "./jest.config";

const GIB = 1024 ** 3;

describe("jest.config", () => {
  const originalJestMaxWorkers = process.env.JEST_MAX_WORKERS;

  beforeEach(() => {
    delete process.env.JEST_MAX_WORKERS;
  });

  afterEach(() => {
    if (originalJestMaxWorkers === undefined) {
      delete process.env.JEST_MAX_WORKERS;
    } else {
      process.env.JEST_MAX_WORKERS = originalJestMaxWorkers;
    }
  });

  describe("resolveMaxWorkers", () => {
    it("scales workers from host RAM and CPU count across hardware profiles", () => {
      expect(
        resolveMaxWorkers({ cpuCount: 16, totalMemoryBytes: 14 * GIB })
      ).toBe(4);
      expect(
        resolveMaxWorkers({ cpuCount: 4, totalMemoryBytes: 16 * GIB })
      ).toBe(3);
      expect(
        resolveMaxWorkers({ cpuCount: 16, totalMemoryBytes: 32 * GIB })
      ).toBe(10);
      expect(
        resolveMaxWorkers({ cpuCount: 16, totalMemoryBytes: 64 * GIB })
      ).toBe(15);
      expect(
        resolveMaxWorkers({ cpuCount: 2, totalMemoryBytes: 2 * GIB })
      ).toBe(1);
      expect(
        resolveMaxWorkers({ cpuCount: 1, totalMemoryBytes: 16 * GIB })
      ).toBe(1);
    });

    it("accepts valid integer and percentage JEST_MAX_WORKERS overrides", () => {
      expect(
        resolveMaxWorkers({
          cpuCount: 16,
          envValue: "2",
          totalMemoryBytes: 64 * GIB,
        })
      ).toBe(2);
      expect(
        resolveMaxWorkers({
          cpuCount: 16,
          envValue: "50%",
          totalMemoryBytes: 64 * GIB,
        })
      ).toBe("50%");
    });

    it("falls back to host scaling when JEST_MAX_WORKERS is invalid", () => {
      expect(
        resolveMaxWorkers({
          cpuCount: 16,
          envValue: "0",
          totalMemoryBytes: 32 * GIB,
        })
      ).toBe(10);
      expect(
        resolveMaxWorkers({
          cpuCount: 16,
          envValue: "-1",
          totalMemoryBytes: 32 * GIB,
        })
      ).toBe(10);
      expect(
        resolveMaxWorkers({
          cpuCount: 16,
          envValue: "abc",
          totalMemoryBytes: 32 * GIB,
        })
      ).toBe(10);
    });
  });

  it("configures node and react-native projects with 768MB idle memory recycling ceiling", () => {
    expect(config.workerIdleMemoryLimit).toBe("768MB");
    expect(config.projects).toHaveLength(2);

    const [nodeProject, reactNativeProject] = config.projects as {
      displayName?: string;
      preset?: string;
      testEnvironment?: string;
    }[];

    expect(nodeProject?.displayName).toBe("node");
    expect(nodeProject?.testEnvironment).toBe("node");
    expect(reactNativeProject?.displayName).toBe("react-native");
    expect(reactNativeProject?.preset).toBe("jest-expo");
  });
});
