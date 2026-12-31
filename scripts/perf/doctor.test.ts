import {
  DoctorExitCode,
  checkConnectedDevice,
  parseDoctorCliArgs,
  parseRefreshRate,
  runDoctor,
} from "./doctor";
import type { CommandExecutor } from "./types";

const createMockExecutor =
  (
    responses: Record<
      string,
      { exitCode: number; stderr: string; stdout: string }
    >
  ): CommandExecutor =>
  (command: string, args: string[] = []) => {
    const fullCmd = [command, ...args].join(" ");
    for (const [key, val] of Object.entries(responses)) {
      if (fullCmd.includes(key)) {
        return Promise.resolve(val);
      }
    }
    return Promise.resolve({
      exitCode: 1,
      stderr: `Command not found: ${fullCmd}`,
      stdout: "",
    });
  };

describe("Performance Doctor (scripts/perf/doctor)", () => {
  describe("checkConnectedDevice", () => {
    it("picks active connected device when an offline device is also listed", async () => {
      const executor = createMockExecutor({
        "adb devices": {
          exitCode: 0,
          stderr: "",
          stdout:
            "List of devices attached\nstale-device\toffline\nemulator-5554\tdevice\n\n",
        },
      });

      const result = await checkConnectedDevice(executor);
      expect(result.isOk).toBe(true);
      expect(result.deviceId).toBe("emulator-5554");
    });

    it("reports actionable errors for unauthorized, offline, or missing devices", async () => {
      const unauthorized = await checkConnectedDevice(
        createMockExecutor({
          "adb devices": {
            exitCode: 0,
            stderr: "",
            stdout: "List of devices attached\nemulator-5554\tunauthorized\n",
          },
        })
      );
      expect(unauthorized.isOk).toBe(false);
      expect(unauthorized.remediation).toContain("USB debugging");

      const offline = await checkConnectedDevice(
        createMockExecutor({
          "adb devices": {
            exitCode: 0,
            stderr: "",
            stdout: "List of devices attached\nemulator-5554\toffline\n",
          },
        })
      );
      expect(offline.isOk).toBe(false);
      expect(offline.remediation).toContain("kill-server");

      const missing = await checkConnectedDevice(
        createMockExecutor({
          "adb devices": {
            exitCode: 0,
            stderr: "",
            stdout: "List of devices attached\n\n",
          },
        })
      );
      expect(missing.isOk).toBe(false);
      expect(missing.remediation).toContain("emulator");
    });
  });

  describe("parseRefreshRate", () => {
    it("targets active mode indicators over earlier supported modes", () => {
      const dumpsys = `
        supportedModes:
          DisplayMode{id=1, width=1080, height=2400, fps=60.0}
          DisplayMode{id=2, width=1080, height=2400, fps=120.0}
        mActiveModeId=2
        DisplayMode{id=2, width=1080, height=2400, fps=120.0} (active)
      `;
      const parsed = parseRefreshRate(dumpsys);
      expect(parsed?.rateHz).toBe(120);
      expect(parsed?.isVariable).toBe(false);
    });

    it("targets mBaseDisplayInfo when present in dumpsys display output", () => {
      const dumpsys = `
        supportedModes=[DisplayMode{id=1, fps=60.0}, DisplayMode{id=2, fps=120.0}]
        mBaseDisplayInfo=DisplayInfo{"Built-in Screen", 120.0 fps}
      `;
      const parsed = parseRefreshRate(dumpsys);
      expect(parsed?.rateHz).toBe(120);
      expect(parsed?.isVariable).toBe(false);
    });

    it("distinguishes variable refresh rate from locked min/peak settings", () => {
      const variable = parseRefreshRate("", { min: "60.0", peak: "120.0" });
      expect(variable?.isVariable).toBe(true);
      expect(variable?.rateHz).toBe(120);

      const locked = parseRefreshRate("", { min: "60.0", peak: "60.0" });
      expect(locked?.isLocked).toBe(true);
      expect(locked?.isVariable).toBe(false);
      expect(locked?.rateHz).toBe(60);
    });
  });

  describe("runDoctor", () => {
    const validPassingResponses = {
      "adb devices": {
        exitCode: 0,
        stderr: "",
        stdout: "List of devices attached\nemulator-5554\tdevice\n",
      },
      "adb version": {
        exitCode: 0,
        stderr: "",
        stdout: "Android Debug Bridge version 1.0.41",
      },
      "dumpsys display": {
        exitCode: 0,
        stderr: "",
        stdout: "60.0 fps",
      },
      "flashlight --version": {
        exitCode: 0,
        stderr: "",
        stdout: "0.9.0",
      },
      "maestro --version": {
        exitCode: 0,
        stderr: "",
        stdout: "1.39.0",
      },
      "settings get system min_refresh_rate": {
        exitCode: 0,
        stderr: "",
        stdout: "60.0",
      },
      "settings get system peak_refresh_rate": {
        exitCode: 0,
        stderr: "",
        stdout: "60.0",
      },
    };

    it("returns exitCode 0 when all checks pass", async () => {
      const outcome = await runDoctor({
        executor: createMockExecutor(validPassingResponses),
        reporter: jest.fn(),
      });

      expect(outcome.isSuccess).toBe(true);
      expect(outcome.exitCode).toBe(DoctorExitCode.SUCCESS);
      expect(outcome.results).toHaveLength(5);
    });

    it("returns exitCode 1, 2, or 3 according to failure priority", async () => {
      const missingCli = await runDoctor({
        executor: createMockExecutor({
          ...validPassingResponses,
          "maestro --version": {
            exitCode: 127,
            stderr: "maestro: not found",
            stdout: "",
          },
        }),
        reporter: jest.fn(),
      });
      expect(missingCli.exitCode).toBe(DoctorExitCode.MISSING_CLI_TOOL);

      const missingDevice = await runDoctor({
        executor: createMockExecutor({
          ...validPassingResponses,
          "adb devices": {
            exitCode: 0,
            stderr: "",
            stdout: "List of devices attached\n\n",
          },
        }),
        reporter: jest.fn(),
      });
      expect(missingDevice.exitCode).toBe(DoctorExitCode.DEVICE_ERROR);

      const badRefresh = await runDoctor({
        executor: createMockExecutor({
          ...validPassingResponses,
          "settings get system min_refresh_rate": {
            exitCode: 0,
            stderr: "",
            stdout: "60.0",
          },
          "settings get system peak_refresh_rate": {
            exitCode: 0,
            stderr: "",
            stdout: "120.0",
          },
        }),
        reporter: jest.fn(),
      });
      expect(badRefresh.exitCode).toBe(DoctorExitCode.REFRESH_RATE_ERROR);
    });

    it("parses --help, -h, and unknown flags", () => {
      expect(parseDoctorCliArgs(["--help"])).toEqual({ shouldShowHelp: true });
      expect(parseDoctorCliArgs(["-h"])).toEqual({ shouldShowHelp: true });
      expect(parseDoctorCliArgs(["--unknown", "-x"])).toEqual({
        unknownFlags: ["--unknown", "-x"],
      });
    });
  });
});
