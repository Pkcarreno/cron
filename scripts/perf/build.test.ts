import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  DEFAULT_LOCAL_ARCHITECTURE,
  detectDeviceArchitecture,
  isPathInsideDirectory,
  parseBuildArgs,
  parseBuildCliArgs,
  runBuild,
  sanitizeTmpDir,
  shouldRunPrebuild,
} from "./build";
import type {
  CommandExecutionOptions,
  CommandExecutor,
  CommandResult,
} from "./types";

interface RecordedCall {
  args: string[];
  command: string;
  options?: CommandExecutionOptions;
}

const createMockExecutor =
  (
    responses: Record<string, Partial<CommandResult>>,
    recordedCalls?: RecordedCall[]
  ): CommandExecutor =>
  (
    command: string,
    args: string[] = [],
    options?: CommandExecutionOptions
  ): Promise<CommandResult> => {
    if (recordedCalls) {
      recordedCalls.push({ args, command, options });
    }
    const fullCmd = [command, ...args].join(" ");
    for (const [key, val] of Object.entries(responses)) {
      if (fullCmd.includes(key)) {
        return Promise.resolve({
          exitCode: val.exitCode ?? 0,
          stderr: val.stderr ?? "",
          stdout: val.stdout ?? "",
        });
      }
    }
    return Promise.resolve({
      exitCode: 1,
      stderr: `Unhandled command: ${fullCmd}`,
      stdout: "",
    });
  };

const throwingExecutor: CommandExecutor = () =>
  Promise.reject(new Error("Process spawn failure"));

describe("Performance Build Runner (scripts/perf/build)", () => {
  let tempTestDirectory: string;

  beforeEach(() => {
    tempTestDirectory = fs.mkdtempSync(
      path.join(os.tmpdir(), "cron-perf-build-test-")
    );
  });

  afterEach(() => {
    if (fs.existsSync(tempTestDirectory)) {
      fs.rmSync(tempTestDirectory, { force: true, recursive: true });
    }
  });

  describe("parseBuildCliArgs", () => {
    it("parses space and equals forms across build flags and alias", () => {
      expect(parseBuildCliArgs([])).toEqual({});
      expect(parseBuildArgs(["--clean"])).toEqual({ shouldClean: true });
      expect(
        parseBuildCliArgs([
          "--commit=faeb08d",
          "--output",
          "custom/out",
          "--clean",
          "--profile=preview",
          "--type=apk",
          "--source-artifact=/tmp/prebuilt.apk",
          "--engine=eas",
          "--arch",
          "x86_64",
          "--device=emulator-5554",
          "--max-workers",
          "3",
        ])
      ).toEqual({
        architecture: "x86_64",
        buildType: "apk",
        customCommit: "faeb08d",
        deviceId: "emulator-5554",
        engine: "eas",
        maxWorkers: 3,
        outputDirectory: "custom/out",
        profile: "preview",
        shouldClean: true,
        sourceArtifactPath: "/tmp/prebuilt.apk",
      });
      expect(parseBuildCliArgs(["--gradle"])).toEqual({ engine: "gradle" });
    });

    it("ignores invalid flag values and records help and unknown flags", () => {
      expect(parseBuildCliArgs(["--max-workers=0"])).toEqual({});
      expect(parseBuildCliArgs(["--engine=invalid"])).toEqual({});
      expect(parseBuildCliArgs(["--help"])).toEqual({ shouldShowHelp: true });
      expect(parseBuildCliArgs(["-h"])).toEqual({ shouldShowHelp: true });
      expect(parseBuildCliArgs(["--bogus", "--bad=1"])).toEqual({
        unknownFlags: ["--bogus", "--bad=1"],
      });
    });
  });

  describe("Gradle build helpers", () => {
    it("detects connected device ABI via ADB and ignores unsupported values or failures", async () => {
      const calls: RecordedCall[] = [];
      const executor = createMockExecutor(
        { "getprop ro.product.cpu.abi": { exitCode: 0, stdout: "x86_64\n" } },
        calls
      );

      expect(await detectDeviceArchitecture(executor, "emulator-5554")).toBe(
        "x86_64"
      );
      expect(calls[0]).toEqual({
        args: ["-s", "emulator-5554", "shell", "getprop", "ro.product.cpu.abi"],
        command: "adb",
        options: undefined,
      });

      const unsupportedExecutor = createMockExecutor({
        "getprop ro.product.cpu.abi": { exitCode: 0, stdout: "mips\n" },
      });
      expect(
        await detectDeviceArchitecture(unsupportedExecutor)
      ).toBeUndefined();
      expect(await detectDeviceArchitecture(throwingExecutor)).toBeUndefined();
    });

    it("reuses android/ only when gradlew and matching applicationId exist", () => {
      const androidDir = path.join(tempTestDirectory, "android");
      expect(
        shouldRunPrebuild(androidDir, "com.pkcarreno.cron.preview", false)
      ).toBe(true);

      fs.mkdirSync(path.join(androidDir, "app"), { recursive: true });
      fs.writeFileSync(path.join(androidDir, "gradlew"), "#!/bin/sh\n");
      fs.writeFileSync(
        path.join(androidDir, "app", "build.gradle"),
        "defaultConfig { applicationId 'com.pkcarreno.cron.preview' }"
      );

      expect(
        shouldRunPrebuild(androidDir, "com.pkcarreno.cron.preview", false)
      ).toBe(false);
      expect(
        shouldRunPrebuild(androidDir, "com.pkcarreno.cron.development", false)
      ).toBe(true);
      expect(
        shouldRunPrebuild(androidDir, "com.pkcarreno.cron.preview", true)
      ).toBe(true);
    });
  });

  describe("path safety and TMPDIR recursion guard", () => {
    const originalTmpDir = process.env.TMPDIR;

    afterEach(() => {
      if (originalTmpDir === undefined) {
        delete process.env.TMPDIR;
      } else {
        process.env.TMPDIR = originalTmpDir;
      }
    });

    it("distinguishes inside paths from sibling prefixes and external directories", () => {
      expect(isPathInsideDirectory("/home/user/cron", "/home/user/cron")).toBe(
        true
      );
      expect(
        isPathInsideDirectory("/home/user/cron", "/home/user/cron/.tmp")
      ).toBe(true);
      expect(
        isPathInsideDirectory("/home/user/cron", "/home/user/cron-tmp")
      ).toBe(false);
      expect(isPathInsideDirectory("/home/user/cron", "/tmp")).toBe(false);
    });

    it("leaves external TMPDIR untouched and ignores undefined TMPDIR", () => {
      const externalDir = path.resolve(process.cwd(), "..", "cron-tmp");
      process.env.TMPDIR = externalDir;
      sanitizeTmpDir();
      expect(process.env.TMPDIR).toBe(externalDir);

      delete process.env.TMPDIR;
      sanitizeTmpDir();
      expect(process.env.TMPDIR).toBeUndefined();
    });

    it("redirects TMPDIR to os.tmpdir when pointing inside repository", () => {
      const messages: string[] = [];
      process.env.TMPDIR = path.resolve(process.cwd(), ".tmp");
      sanitizeTmpDir((msg) => messages.push(msg));
      expect(process.env.TMPDIR).toBe(os.tmpdir());
      expect(
        messages.some((msg) => msg.includes("TMPDIR points inside repository"))
      ).toBe(true);
    });
  });

  describe("runBuild", () => {
    it("runs EAS preview APK build with commit tagging and clean flag", async () => {
      const calls: RecordedCall[] = [];
      const outputDir = path.join(tempTestDirectory, "outputs");
      const executor = createMockExecutor(
        {
          "eas build": { exitCode: 0, stdout: "Build completed successfully" },
          "git rev-parse": { exitCode: 0, stdout: "9c3f4e1\n" },
        },
        calls
      );

      const result = await runBuild({
        engine: "eas",
        executor,
        outputDirectory: outputDir,
        reporter: () => {},
        shouldClean: true,
      });

      expect(result.isSuccess).toBe(true);
      expect(result.commit).toBe("9c3f4e1");
      expect(result.artifactPath).toBe(
        path.join(outputDir, "cron-9c3f4e1.apk")
      );
      expect(calls[1].command).toBe("eas");
      expect(calls[1].args).toEqual([
        "build",
        "--profile",
        "preview",
        "--platform",
        "android",
        "--local",
        "--clear-cache",
        "--output",
        path.join(outputDir, "cron-9c3f4e1.apk"),
      ]);
    });

    it("returns failure when sourceArtifactPath does not exist on disk", async () => {
      const messages: string[] = [];
      const executor = createMockExecutor({
        "git rev-parse": { exitCode: 0, stdout: "fail123\n" },
      });

      const result = await runBuild({
        executor,
        outputDirectory: tempTestDirectory,
        reporter: (msg) => messages.push(msg),
        sourceArtifactPath: "/path/that/does/not/exist.apk",
      });

      expect(result.isSuccess).toBe(false);
      expect(
        messages.some((msg) => msg.includes("Source artifact not found"))
      ).toBe(true);
    });

    it("runs cached single-ABI Gradle build by default with ADB ABI detection", async () => {
      const calls: RecordedCall[] = [];
      const outputDir = path.join(tempTestDirectory, "outputs");
      const apkDir = path.join(
        tempTestDirectory,
        "android",
        "app",
        "build",
        "outputs",
        "apk",
        "release"
      );

      const executor: CommandExecutor = (command, args, options) => {
        const normalizedArgs = args ?? [];
        calls.push({ args: normalizedArgs, command, options });
        const fullCmd = [command, ...normalizedArgs].join(" ");
        if (fullCmd.includes("git rev-parse")) {
          return Promise.resolve({
            exitCode: 0,
            stderr: "",
            stdout: "abc1234\n",
          });
        }
        if (fullCmd.includes("ro.product.cpu.abi")) {
          return Promise.resolve({
            exitCode: 0,
            stderr: "",
            stdout: "x86_64\n",
          });
        }
        if (fullCmd.includes("expo prebuild")) {
          return Promise.resolve({ exitCode: 0, stderr: "", stdout: "OK" });
        }
        if (fullCmd.includes("gradlew")) {
          fs.mkdirSync(apkDir, { recursive: true });
          fs.writeFileSync(path.join(apkDir, "app-release.apk"), "GRADLE_APK");
          return Promise.resolve({ exitCode: 0, stderr: "", stdout: "OK" });
        }
        return Promise.resolve({ exitCode: 1, stderr: fullCmd, stdout: "" });
      };

      const result = await runBuild({
        executor,
        maxWorkers: 3,
        outputDirectory: outputDir,
        projectRoot: tempTestDirectory,
        reporter: () => {},
      });

      expect(result.isSuccess).toBe(true);
      expect(fs.readFileSync(result.artifactPath, "utf-8")).toBe("GRADLE_APK");

      const prebuildCall = calls.find((call) => call.command === "pnpm");
      expect(prebuildCall?.options?.env).toEqual({
        EXPO_ANDROID_BUILD_ARCHS: "x86_64",
        EXPO_PUBLIC_APP_ENV: "preview",
      });

      const gradleCall = calls.find((call) => call.command.endsWith("gradlew"));
      expect(gradleCall?.args).toEqual([
        "-p",
        path.join(tempTestDirectory, "android"),
        "assembleRelease",
        "--build-cache",
        "--max-workers=3",
        "-PreactNativeArchitectures=x86_64",
      ]);
    });

    it("falls back to DEFAULT_LOCAL_ARCHITECTURE when ADB detects no device", async () => {
      const calls: RecordedCall[] = [];
      const apkDir = path.join(
        tempTestDirectory,
        "android",
        "app",
        "build",
        "outputs",
        "apk",
        "release"
      );
      fs.mkdirSync(path.join(tempTestDirectory, "android", "app"), {
        recursive: true,
      });
      fs.writeFileSync(
        path.join(tempTestDirectory, "android", "gradlew"),
        "#!/bin/sh\n"
      );
      fs.writeFileSync(
        path.join(tempTestDirectory, "android", "app", "build.gradle"),
        "defaultConfig { applicationId 'com.pkcarreno.cron.preview' }"
      );
      fs.mkdirSync(apkDir, { recursive: true });
      fs.writeFileSync(path.join(apkDir, "app-release.apk"), "REUSED_APK");

      const executor = createMockExecutor(
        {
          "git rev-parse": { exitCode: 0, stdout: "def5678\n" },
          gradlew: { exitCode: 0, stdout: "OK" },
          "ro.product.cpu.abi": { exitCode: 1, stderr: "no devices" },
        },
        calls
      );

      const result = await runBuild({
        executor,
        outputDirectory: path.join(tempTestDirectory, "out"),
        projectRoot: tempTestDirectory,
        reporter: () => {},
      });

      expect(result.isSuccess).toBe(true);
      expect(calls.some((call) => call.command === "pnpm")).toBe(false);
      const gradleCall = calls.find((call) => call.command.endsWith("gradlew"));
      expect(gradleCall?.args).toContain(
        `-PreactNativeArchitectures=${DEFAULT_LOCAL_ARCHITECTURE}`
      );
    });

    it("returns failure on prebuild failure, Gradle failure, or missing APK", async () => {
      const messages: string[] = [];
      const prebuildFail = await runBuild({
        architecture: "arm64-v8a",
        executor: createMockExecutor({
          "expo prebuild": { exitCode: 1, stderr: "prebuild boom" },
          "git rev-parse": { exitCode: 0, stdout: "err1\n" },
        }),
        outputDirectory: path.join(tempTestDirectory, "out"),
        projectRoot: tempTestDirectory,
        reporter: (msg) => messages.push(msg),
      });
      expect(prebuildFail.isSuccess).toBe(false);
      expect(messages.some((msg) => msg.includes("prebuild boom"))).toBe(true);

      const gradleFail = await runBuild({
        architecture: "arm64-v8a",
        executor: createMockExecutor({
          "expo prebuild": { exitCode: 0, stdout: "OK" },
          "git rev-parse": { exitCode: 0, stdout: "err2\n" },
          gradlew: { exitCode: 1, stderr: "compile boom" },
        }),
        outputDirectory: path.join(tempTestDirectory, "out"),
        projectRoot: tempTestDirectory,
        reporter: (msg) => messages.push(msg),
      });
      expect(gradleFail.isSuccess).toBe(false);
      expect(messages.some((msg) => msg.includes("compile boom"))).toBe(true);

      const missingApk = await runBuild({
        architecture: "arm64-v8a",
        executor: createMockExecutor({
          "expo prebuild": { exitCode: 0, stdout: "OK" },
          "git rev-parse": { exitCode: 0, stdout: "err3\n" },
          gradlew: { exitCode: 0, stdout: "OK" },
        }),
        outputDirectory: path.join(tempTestDirectory, "out"),
        projectRoot: tempTestDirectory,
        reporter: (msg) => messages.push(msg),
      });
      expect(missingApk.isSuccess).toBe(false);
      expect(
        messages.some((msg) => msg.includes("no artifact was found"))
      ).toBe(true);
    });
  });
});
