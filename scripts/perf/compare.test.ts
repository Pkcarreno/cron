import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import {
  CompareExitCode,
  calculateMetricDelta,
  formatComparisonReport,
  generateComparisonReport,
  loadBenchmarkResult,
  parseCompareCliArgs,
  runCompare,
} from "./compare";
import type { BenchmarkResult } from "./types";

const createValidBenchmark = (
  overrides?: Partial<BenchmarkResult>
): BenchmarkResult => ({
  commit: "a1b2c3d",
  device: {
    model: "Pixel 8 Pro",
    refreshRateHz: 120,
  },
  durationMs: 10_000,
  hasWarmupExecuted: true,
  iterationCount: 3,
  metrics: {
    cpu: {
      jsThreadCpuPercent: 4.5,
      totalCpuPercent: 25,
      uiThreadCpuPercent: 18,
    },
    frameTime: {
      p50Ms: 5.2,
      p90Ms: 7.1,
      p99Ms: 8,
    },
    jankPercentage: 0.8,
  },
  packageId: "com.pkcarreno.cron.preview",
  scenario: "thumbwheel-continuous-scroll",
  timestamp: "2026-10-28T12:00:00Z",
  ...overrides,
});

describe("Performance Comparison Delta Reporter (scripts/perf/compare)", () => {
  let tempDirectory: string;

  beforeEach(async () => {
    tempDirectory = await fs.mkdtemp(
      path.join(os.tmpdir(), "cron-compare-test-")
    );
  });

  afterEach(async () => {
    await fs.rm(tempDirectory, { force: true, recursive: true });
  });

  describe("calculateMetricDelta", () => {
    it("computes delta and deltaPercent for improvements and regressions", () => {
      expect(calculateMetricDelta(10, 8)).toEqual({
        baseline: 10,
        candidate: 8,
        delta: -2,
        deltaPercent: -20,
      });
      expect(calculateMetricDelta(10, 12)).toEqual({
        baseline: 10,
        candidate: 12,
        delta: 2,
        deltaPercent: 20,
      });
    });

    it("handles zero baseline safely without division by zero", () => {
      expect(calculateMetricDelta(0, 5)).toEqual({
        baseline: 0,
        candidate: 5,
        delta: 5,
        deltaPercent: 100,
      });
      expect(calculateMetricDelta(0, 0)).toEqual({
        baseline: 0,
        candidate: 0,
        delta: 0,
        deltaPercent: 0,
      });
    });
  });

  describe("generateComparisonReport", () => {
    it("flags frame budget violations on 120 Hz and 60 Hz displays", () => {
      const base120 = createValidBenchmark();
      const report120 = generateComparisonReport(
        base120,
        createValidBenchmark({
          metrics: {
            ...base120.metrics,
            frameTime: { p50Ms: 6, p90Ms: 9.1, p99Ms: 11 },
          },
        })
      );
      expect(report120.isPassingBudgets).toBe(false);
      expect(report120.violations.some((v) => v.type === "FRAME_BUDGET")).toBe(
        true
      );
      expect(report120.violations[0]?.limit).toBe(8.33);

      const base60 = createValidBenchmark({
        device: { model: "Pixel 4", refreshRateHz: 60 },
      });
      const report60 = generateComparisonReport(
        base60,
        createValidBenchmark({
          device: { model: "Pixel 4", refreshRateHz: 60 },
          metrics: {
            ...base60.metrics,
            frameTime: { p50Ms: 12, p90Ms: 18.2, p99Ms: 16 },
          },
        })
      );
      expect(report60.isPassingBudgets).toBe(false);
      expect(report60.violations[0]?.limit).toBe(16.67);
    });

    it("flags simultaneous jank and JS CPU violations and supports custom thresholds", () => {
      const baseline = createValidBenchmark();
      const candidate = createValidBenchmark({
        metrics: {
          cpu: {
            jsThreadCpuPercent: 22,
            totalCpuPercent: 40,
            uiThreadCpuPercent: 25,
          },
          frameTime: { p50Ms: 7, p90Ms: 10.5, p99Ms: 8 },
          jankPercentage: 3.5,
        },
      });

      const report = generateComparisonReport(baseline, candidate);
      expect(report.isPassingBudgets).toBe(false);
      expect(report.violations.map((v) => v.type)).toEqual([
        "FRAME_BUDGET",
        "JANK_RATE",
        "JS_THREAD_CPU",
      ]);

      const customCandidate = createValidBenchmark({
        metrics: { ...baseline.metrics, jankPercentage: 1.5 },
      });
      expect(
        generateComparisonReport(baseline, customCandidate).isPassingBudgets
      ).toBe(true);
      expect(
        generateComparisonReport(baseline, customCandidate, {
          jankRateMaxPercent: 1,
        }).violations[0]?.type
      ).toBe("JANK_RATE");
    });
  });

  describe("formatComparisonReport", () => {
    it("formats visible warning section when budget violations exist", () => {
      const baseline = createValidBenchmark();
      const candidate = createValidBenchmark({
        metrics: {
          ...baseline.metrics,
          cpu: { ...baseline.metrics.cpu, jsThreadCpuPercent: 19 },
          frameTime: { p50Ms: 6, p90Ms: 9.8, p99Ms: 12 },
          jankPercentage: 3.2,
        },
      });

      const output = formatComparisonReport(
        generateComparisonReport(baseline, candidate)
      );

      expect(output).toContain("Budget Gate Warnings");
      expect(output).toContain("[WARNING] FRAME_BUDGET");
      expect(output).toContain("[WARNING] JANK_RATE");
      expect(output).toContain("[WARNING] JS_THREAD_CPU");
    });
  });

  describe("loadBenchmarkResult", () => {
    it("loads and parses valid JSON benchmark file", async () => {
      const filePath = path.join(tempDirectory, "valid-benchmark.json");
      await fs.writeFile(
        filePath,
        JSON.stringify(createValidBenchmark(), null, 2),
        "utf-8"
      );

      const loaded = await loadBenchmarkResult(filePath);
      expect(loaded.commit).toBe("a1b2c3d");
      expect(loaded.metrics.frameTime.p90Ms).toBe(7.1);
    });

    it("throws clear errors for missing, malformed, or incomplete JSON files", async () => {
      await expect(
        loadBenchmarkResult(path.join(tempDirectory, "missing.json"))
      ).rejects.toThrow("Benchmark file not found");

      const malformedPath = path.join(tempDirectory, "corrupted.json");
      await fs.writeFile(malformedPath, "{ invalid json content ...", "utf-8");
      await expect(loadBenchmarkResult(malformedPath)).rejects.toThrow(
        "Failed to parse benchmark JSON"
      );

      const incompletePath = path.join(tempDirectory, "incomplete.json");
      await fs.writeFile(
        incompletePath,
        JSON.stringify({ commit: "abc", scenario: "test" }),
        "utf-8"
      );
      await expect(loadBenchmarkResult(incompletePath)).rejects.toThrow(
        "Malformed benchmark result"
      );
    });
  });

  describe("runCompare", () => {
    it("returns exitCode 0 in soft mode and exitCode 2 in strict mode on budget violations", async () => {
      const basePath = path.join(tempDirectory, "baseline.json");
      const candPath = path.join(tempDirectory, "candidate.json");
      await fs.writeFile(
        basePath,
        JSON.stringify(createValidBenchmark()),
        "utf-8"
      );
      await fs.writeFile(
        candPath,
        JSON.stringify(
          createValidBenchmark({
            metrics: {
              ...createValidBenchmark().metrics,
              jankPercentage: 4.5,
            },
          })
        ),
        "utf-8"
      );

      const softResult = await runCompare(basePath, candPath, {
        reporter: jest.fn(),
      });
      expect(softResult.exitCode).toBe(CompareExitCode.SUCCESS);
      expect(softResult.report?.isPassingBudgets).toBe(false);

      const strictResult = await runCompare(basePath, candPath, {
        reporter: jest.fn(),
        shouldFailOnBudgetViolation: true,
      });
      expect(strictResult.exitCode).toBe(CompareExitCode.BUDGET_VIOLATION);
      expect(strictResult.isSuccess).toBe(false);
    });

    it("returns exitCode 1 when baseline or candidate file fails to load", async () => {
      const basePath = path.join(tempDirectory, "missing.json");
      const candPath = path.join(tempDirectory, "corrupt.json");
      await fs.writeFile(candPath, "{ not valid json", "utf-8");

      const missingResult = await runCompare(basePath, candPath, {
        reporter: jest.fn(),
      });
      expect(missingResult.exitCode).toBe(CompareExitCode.INVALID_INPUT);
      expect(missingResult.error).toContain("Benchmark file not found");

      await fs.writeFile(
        basePath,
        JSON.stringify(createValidBenchmark()),
        "utf-8"
      );
      const corruptResult = await runCompare(basePath, candPath, {
        reporter: jest.fn(),
      });
      expect(corruptResult.exitCode).toBe(CompareExitCode.INVALID_INPUT);
      expect(corruptResult.error).toContain("Failed to parse benchmark JSON");
    });
  });

  describe("parseCompareCliArgs", () => {
    it("parses positional paths, --fail-on-violation, --help, and custom threshold flags", () => {
      const parsed = parseCompareCliArgs([
        "base.json",
        "cand.json",
        "--fail-on-violation",
        "--threshold-jank",
        "1.5",
        "--threshold-js-cpu",
        "12",
        "--threshold-frame-120",
        "8",
        "--threshold-frame-60",
        "16",
      ]);

      expect(parsed.baselinePath).toBe("base.json");
      expect(parsed.candidatePath).toBe("cand.json");
      expect(parsed.options.shouldFailOnBudgetViolation).toBe(true);
      expect(parsed.options.customThresholds?.jankRateMaxPercent).toBe(1.5);
      expect(parsed.options.customThresholds?.jsThreadCpuMaxPercent).toBe(12);
      expect(parsed.options.customThresholds?.frameBudgetMs?.["120"]).toBe(8);
      expect(parsed.options.customThresholds?.frameBudgetMs?.["60"]).toBe(16);
      expect(parseCompareCliArgs(["--help"]).shouldShowHelp).toBe(true);
    });
  });
});
