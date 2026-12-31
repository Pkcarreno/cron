import fs from "node:fs";
import path from "node:path";

import {
  measureBenchmark,
  parseCliArguments,
  parseCpuMetrics,
  parseGfxInfo,
  parseMeasureCliArgs,
  runMeasure,
} from "./measure";
import type { CommandExecutor, CommandResult } from "./types";

const createMockExecutor =
  (
    responses: Record<string, Partial<CommandResult>> = {},
    commandLog: string[] = []
  ): CommandExecutor =>
  (command: string, args: string[] = []) => {
    const fullCmd = [command, ...args].join(" ");
    commandLog.push(fullCmd);

    for (const [pattern, res] of Object.entries(responses)) {
      if (fullCmd.includes(pattern)) {
        return Promise.resolve({
          exitCode: res.exitCode ?? 0,
          stderr: res.stderr ?? "",
          stdout: res.stdout ?? "",
        });
      }
    }

    return Promise.resolve({
      exitCode: 0,
      stderr: "",
      stdout: "",
    });
  };

describe("Performance Measurement Runner (scripts/perf/measure)", () => {
  const testOutputDir = path.resolve(process.cwd(), "benchmark/test-results");

  afterEach(() => {
    if (fs.existsSync(testOutputDir)) {
      fs.rmSync(testOutputDir, { force: true, recursive: true });
    }
  });

  describe("Metric Parsers", () => {
    it("extracts frame percentiles and jank percentage from dumpsys gfxinfo output", () => {
      const sampleOutput = `
** GRAPHICS INFO (TOTAL) **
Total frames rendered: 2450
Janky frames: 32 (1.31%)
50th percentile: 5ms
90th percentile: 8ms
95th percentile: 11ms
99th percentile: 14ms
Number Slow UI thread: 4
`;
      const metrics = parseGfxInfo(sampleOutput);

      expect(metrics.frameTime.p50Ms).toBe(5);
      expect(metrics.frameTime.p90Ms).toBe(8);
      expect(metrics.frameTime.p99Ms).toBe(14);
      expect(metrics.jankPercentage).toBe(1.31);
    });

    it("returns zeros when gfxinfo output lacks percentile indicators", () => {
      expect(parseGfxInfo("No graphics information found.")).toEqual({
        frameTime: { p50Ms: 0, p90Ms: 0, p99Ms: 0 },
        jankPercentage: 0,
      });
    });

    it("aggregates UI thread CPU with both mqt_js and mqt_v_js thread names", () => {
      const mqtJsMetrics = parseCpuMetrics({
        iterations: [
          {
            measures: [
              {
                cpu: {
                  perName: { "UI Thread": 10, mqt_js: 6, other_worker: 2 },
                },
              },
              {
                cpu: {
                  perName: { "UI Thread": 20, mqt_js: 12, other_worker: 4 },
                },
              },
            ],
          },
        ],
      });
      expect(mqtJsMetrics.uiThreadCpuPercent).toBe(15);
      expect(mqtJsMetrics.jsThreadCpuPercent).toBe(9);
      expect(mqtJsMetrics.totalCpuPercent).toBe(27);

      const bridgelessMetrics = parseCpuMetrics({
        iterations: [
          {
            measures: [{ cpu: { perName: { "UI Thread": 12, mqt_v_js: 8 } } }],
          },
        ],
      });
      expect(bridgelessMetrics.jsThreadCpuPercent).toBe(8);
      expect(bridgelessMetrics.uiThreadCpuPercent).toBe(12);
    });

    it("handles empty CPU measures without NaN errors", () => {
      expect(parseCpuMetrics({ iterations: [] })).toEqual({
        jsThreadCpuPercent: 0,
        totalCpuPercent: 0,
        uiThreadCpuPercent: 0,
      });
    });
  });

  describe("measureBenchmark", () => {
    const mockGfxInfoOutput = `
** GRAPHICS INFO (TOTAL) **
Total frames rendered: 1200
Janky frames: 12 (1.00%)
50th percentile: 6ms
90th percentile: 8ms
99th percentile: 13ms
`;

    const mockFlashlightJson = JSON.stringify({
      iterations: [
        {
          measures: [{ cpu: { perName: { "UI Thread": 14, mqt_js: 8.5 } } }],
        },
      ],
    });

    it("writes structured BenchmarkResult JSON and restores airplane mode on completion", async () => {
      const commandLog: string[] = [];
      const executor = createMockExecutor(
        {
          "dumpsys gfxinfo": { stdout: mockGfxInfoOutput },
          "getprop ro.product.model": { stdout: "Pixel 8 Pro\n" },
        },
        commandLog
      );

      const customExecutor: CommandExecutor = (command, args = []) => {
        const fullCmd = [command, ...args].join(" ");
        if (fullCmd.includes("flashlight test")) {
          const resultsPathIndex = args.indexOf("--resultsFilePath");
          const targetPath = args[resultsPathIndex + 1];
          if (resultsPathIndex !== -1 && targetPath) {
            fs.mkdirSync(path.dirname(targetPath), { recursive: true });
            fs.writeFileSync(targetPath, mockFlashlightJson);
          }
        }
        return executor(command, args);
      };

      const result = await measureBenchmark({
        cooldownSleepMs: 5000,
        customCommit: "testcommit123",
        deviceId: "emulator-5554",
        executor: customExecutor,
        iterationCount: 10,
        outputDirectory: testOutputDir,
        packageId: "com.pkcarreno.cron.preview",
        refreshRateHz: 60,
        reporter: jest.fn(),
        scenarioPath: ".maestro/perf/thumbwheel-scroll.yaml",
        shouldWarmup: true,
        sleepFn: jest.fn(() => Promise.resolve()),
      });

      expect(result.metrics.frameTime.p90Ms).toBe(8);
      expect(result.metrics.cpu.jsThreadCpuPercent).toBe(8.5);

      const expectedJsonFile = path.join(
        testOutputDir,
        "thumbwheel-scroll-testcommit123.json"
      );
      expect(fs.existsSync(expectedJsonFile)).toBe(true);
      expect(commandLog).toContain(
        "adb -s emulator-5554 shell cmd connectivity airplane-mode disable"
      );
    });

    it("restores airplane mode even when benchmark execution throws", async () => {
      const commandLog: string[] = [];
      const failingExecutor: CommandExecutor = (command, args = []) => {
        const full = [command, ...args].join(" ");
        commandLog.push(full);
        if (full.includes("flashlight test")) {
          return Promise.resolve({
            exitCode: 1,
            stderr: "Flashlight process crash",
            stdout: "",
          });
        }
        return Promise.resolve({ exitCode: 0, stderr: "", stdout: "" });
      };

      await expect(
        measureBenchmark({
          customCommit: "failcommit",
          deviceId: "emulator-5554",
          executor: failingExecutor,
          outputDirectory: testOutputDir,
          reporter: jest.fn(),
          scenarioPath: ".maestro/perf/thumbwheel-scroll.yaml",
          sleepFn: jest.fn(() => Promise.resolve()),
        })
      ).rejects.toThrow("Flashlight execution failed");

      expect(commandLog).toContain(
        "adb -s emulator-5554 shell cmd connectivity airplane-mode disable"
      );
    });

    it("falls back to native telemetry when atrace is unavailable or Flashlight is skipped", async () => {
      const atraceLog: string[] = [];
      const atraceMessages: string[] = [];
      const atraceFailingExecutor: CommandExecutor = (command, args = []) => {
        const full = [command, ...args].join(" ");
        atraceLog.push(full);
        if (full.includes("flashlight test")) {
          return Promise.resolve({
            exitCode: 1,
            stderr:
              "Error: Did not find trace folder. Unable to find Atrace output file",
            stdout: "",
          });
        }
        if (full.includes("dumpsys gfxinfo")) {
          return Promise.resolve({
            exitCode: 0,
            stderr: "",
            stdout: mockGfxInfoOutput,
          });
        }
        if (full.includes("pidof")) {
          return Promise.resolve({
            exitCode: 0,
            stderr: "",
            stdout: "12345\n",
          });
        }
        if (full.includes("top -b -n 1")) {
          return Promise.resolve({
            exitCode: 0,
            stderr: "",
            stdout:
              "12345 u0 0 0 100M 50M 20M S 5.5 1.0 0:01 no.cron.preview com.pkcarreno.cron.preview\n12346 u0 0 0 100M 50M 20M S 4.0 1.0 0:01 mqt_v_js com.pkcarreno.cron.preview\n",
          });
        }
        return Promise.resolve({
          exitCode: 0,
          stderr: "",
          stdout: "fallback123\n",
        });
      };

      const atraceResult = await measureBenchmark({
        customCommit: "fallback123",
        executor: atraceFailingExecutor,
        iterationCount: 2,
        outputDirectory: testOutputDir,
        reporter: (msg) => atraceMessages.push(msg),
        scenarioPath: ".maestro/perf/thumbwheel-scroll.yaml",
        shouldSkipStabilization: true,
        sleepFn: () => Promise.resolve(),
      });

      expect(atraceResult.metrics.cpu.uiThreadCpuPercent).toBe(5.5);
      expect(atraceResult.metrics.cpu.jsThreadCpuPercent).toBe(4);
      expect(
        atraceMessages.some((msg) =>
          msg.includes("Flashlight atrace profiler is unavailable")
        )
      ).toBe(true);

      const skipLog: string[] = [];
      const skipResult = await runMeasure({
        customCommit: "native123",
        executor: (command, args = []) => {
          const full = [command, ...args].join(" ");
          skipLog.push(full);
          if (full.includes("dumpsys gfxinfo")) {
            return Promise.resolve({
              exitCode: 0,
              stderr: "",
              stdout: mockGfxInfoOutput,
            });
          }
          if (full.includes("pidof")) {
            return Promise.resolve({
              exitCode: 0,
              stderr: "",
              stdout: "12345\n",
            });
          }
          if (full.includes("top -b -n 1")) {
            return Promise.resolve({
              exitCode: 0,
              stderr: "",
              stdout:
                "12345 u0 0 0 100M 50M 20M S 6.0 1.0 0:01 no.cron.preview com.pkcarreno.cron.preview\n12346 u0 0 0 100M 50M 20M S 3.5 1.0 0:01 mqt_v_js com.pkcarreno.cron.preview\n",
            });
          }
          return Promise.resolve({ exitCode: 0, stderr: "", stdout: "" });
        },
        iterationCount: 2,
        outputDirectory: testOutputDir,
        reporter: jest.fn(),
        scenarioPath: ".maestro/perf/thumbwheel-scroll.yaml",
        shouldStabilize: false,
        shouldUseFlashlight: false,
        sleepFn: () => Promise.resolve(),
      });

      expect(skipLog.some((cmd) => cmd.startsWith("flashlight "))).toBe(false);
      expect(skipResult.metrics.cpu.uiThreadCpuPercent).toBe(6);
      expect(skipResult.metrics.cpu.jsThreadCpuPercent).toBe(3.5);
    });
  });

  describe("CLI Argument Parser", () => {
    it("parses positional scenario names and comprehensive CLI flags", () => {
      expect(parseCliArguments(["menu-tabs-swipe"]).scenarioPath).toBe(
        path.join(".maestro/perf", "menu-tabs-swipe.yaml")
      );

      const options = parseMeasureCliArgs([
        "--scenario",
        ".maestro/perf/timer-workout-run.yaml",
        "--package",
        "com.pkcarreno.cron.custom",
        "--device",
        "device-serial-99",
        "--commit",
        "abc1234",
        "--output",
        "custom/results",
        "--refresh-rate",
        "120",
        "--iterations",
        "5",
        "--duration",
        "15000",
        "--skip-stabilization",
        "--no-warmup",
        "--skip-flashlight",
        "--no-art-compile",
      ]);

      expect(options).toMatchObject({
        customCommit: "abc1234",
        deviceId: "device-serial-99",
        durationMs: 15_000,
        iterationCount: 5,
        outputDirectory: "custom/results",
        packageId: "com.pkcarreno.cron.custom",
        refreshRateHz: 120,
        scenarioPath: ".maestro/perf/timer-workout-run.yaml",
        shouldCompileArt: false,
        shouldStabilize: false,
        shouldUseFlashlight: false,
        shouldWarmup: false,
      });
    });

    it("parses --help, -h, and records unknown flags without changing scenario default", () => {
      expect(parseMeasureCliArgs(["--help"])).toMatchObject({
        shouldShowHelp: true,
      });
      expect(parseMeasureCliArgs(["-h"])).toMatchObject({
        shouldShowHelp: true,
      });
      expect(parseMeasureCliArgs(["--bogus", "--other=1"])).toMatchObject({
        scenarioPath: ".maestro/perf/thumbwheel-scroll.yaml",
        unknownFlags: ["--bogus", "--other=1"],
      });
    });
  });
});
