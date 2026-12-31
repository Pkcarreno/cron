import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  DEFAULT_LOCAL_ARCHITECTURE,
  detectDeviceArchitecture,
  isPathInsideDirectory,
  parseBuildArgs,
  parseBuildCliArgs,
  resolveGradleArtifactCandidates,
  resolveGradleTask,
  runBuild,
  sanitizeTmpDir,
  shouldRunPrebuild,
} from "./build";
import type {
  CommandExecutionOptions,
  CommandExecutor,
  CommandResult,
} from "./types";
import { isDirectScriptExecution, resolveGitCommitSha } from "./utils";

const resolveCommitSha = resolveGitCommitSha;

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

  describe("resolveCommitSha / resolveGitCommitSha", () => {
    it("retrieves short git commit SHA from git rev-parse", async () => {
      const calls: RecordedCall[] = [];
      const executor = createMockExecutor(
        {
          "git rev-parse --short HEAD": {
            exitCode: 0,
            stdout: "faeb08d\n",
          },
        },
        calls
      );

      const commit = await resolveGitCommitSha(executor);

      expect(commit).toBe("faeb08d");
      expect(calls).toHaveLength(1);
      expect(calls[0]).toEqual({
        args: ["rev-parse", "--short", "HEAD"],
        command: "git",
        options: undefined,
      });
    });

    it("uses custom commit override without running git", async () => {
      const calls: RecordedCall[] = [];
      const executor = createMockExecutor({}, calls);

      const commit = await resolveCommitSha(executor, "custom-sha-123");

      expect(commit).toBe("custom-sha-123");
      expect(calls).toHaveLength(0);
    });

    it("throws descriptive error when git rev-parse exits with failure", async () => {
      const executor = createMockExecutor({
        "git rev-parse": {
          exitCode: 128,
          stderr: "fatal: not a git repository",
        },
      });

      await expect(resolveCommitSha(executor)).rejects.toThrow(
        /Failed to resolve git commit SHA: fatal: not a git repository/u
      );
    });

    it("throws error when git returns empty commit output", async () => {
      const executor = createMockExecutor({
        "git rev-parse": {
          exitCode: 0,
          stdout: "   \n",
        },
      });

      await expect(resolveCommitSha(executor)).rejects.toThrow(
        /empty stdout returned by git/u
      );
    });
  });

  describe("parseBuildCliArgs", () => {
    it("returns default empty options for empty arguments", () => {
      const options = parseBuildCliArgs([]);
      expect(options).toEqual({});
    });

    it("parses --commit flag with space and equals separator", () => {
      expect(parseBuildCliArgs(["--commit", "a1b2c3d"])).toEqual({
        customCommit: "a1b2c3d",
      });
      expect(parseBuildCliArgs(["--commit=a1b2c3d"])).toEqual({
        customCommit: "a1b2c3d",
      });
    });

    it("parses --output directory flag with space and equals separator", () => {
      expect(parseBuildCliArgs(["--output", "custom/outputs"])).toEqual({
        outputDirectory: "custom/outputs",
      });
      expect(parseBuildCliArgs(["--output=custom/outputs"])).toEqual({
        outputDirectory: "custom/outputs",
      });
    });

    it("parses --clean flag", () => {
      expect(parseBuildCliArgs(["--clean"])).toEqual({
        shouldClean: true,
      });
      expect(parseBuildArgs(["--clean"])).toEqual({
        shouldClean: true,
      });
    });

    it("parses --profile flag", () => {
      expect(parseBuildCliArgs(["--profile", "development"])).toEqual({
        profile: "development",
      });
      expect(parseBuildCliArgs(["--profile=production"])).toEqual({
        profile: "production",
      });
    });

    it("parses --build-type flag", () => {
      expect(parseBuildCliArgs(["--build-type", "bundle"])).toEqual({
        buildType: "bundle",
      });
      expect(parseBuildCliArgs(["--type=apk"])).toEqual({
        buildType: "apk",
      });
    });

    it("parses --source-artifact flag", () => {
      expect(
        parseBuildCliArgs(["--source-artifact", "/tmp/prebuilt.apk"])
      ).toEqual({
        sourceArtifactPath: "/tmp/prebuilt.apk",
      });
      expect(
        parseBuildCliArgs(["--source-artifact=/tmp/prebuilt.apk"])
      ).toEqual({
        sourceArtifactPath: "/tmp/prebuilt.apk",
      });
    });

    it("combines multiple CLI flags into single options object", () => {
      const options = parseBuildCliArgs([
        "--commit",
        "faeb08d",
        "--output",
        "custom/out",
        "--clean",
        "--profile",
        "preview",
      ]);

      expect(options).toEqual({
        customCommit: "faeb08d",
        outputDirectory: "custom/out",
        profile: "preview",
        shouldClean: true,
      });
    });

    it("parses engine, architecture, device, and max-workers flags", () => {
      expect(parseBuildCliArgs(["--eas"])).toEqual({ engine: "eas" });
      expect(parseBuildCliArgs(["--gradle"])).toEqual({ engine: "gradle" });
      expect(
        parseBuildCliArgs([
          "--engine=eas",
          "--arch",
          "x86_64",
          "--device=emulator-5554",
          "--max-workers",
          "3",
        ])
      ).toEqual({
        architecture: "x86_64",
        deviceId: "emulator-5554",
        engine: "eas",
        maxWorkers: 3,
      });
      expect(
        parseBuildCliArgs([
          "--engine",
          "gradle",
          "--arch=arm64-v8a",
          "--device",
          "serial-42",
          "--max-workers=2",
        ])
      ).toEqual({
        architecture: "arm64-v8a",
        deviceId: "serial-42",
        engine: "gradle",
        maxWorkers: 2,
      });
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
    it("detects connected device ABI via ADB and ignores unsupported values", async () => {
      const calls: RecordedCall[] = [];
      const executor = createMockExecutor(
        {
          "getprop ro.product.cpu.abi": {
            exitCode: 0,
            stdout: "x86_64\n",
          },
        },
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

    it("resolves Gradle tasks and artifact candidates per profile and build type", () => {
      expect(resolveGradleTask("development", "apk")).toBe("assembleDebug");
      expect(resolveGradleTask("development", "bundle")).toBe("bundleDebug");
      expect(resolveGradleTask("preview", "apk")).toBe("assembleRelease");
      expect(resolveGradleTask("production", "bundle")).toBe("bundleRelease");

      expect(
        resolveGradleArtifactCandidates(
          "/proj/android",
          "production",
          "apk",
          "arm64-v8a"
        )
      ).toEqual([
        "/proj/android/app/build/outputs/apk/release/app-arm64-v8a-release.apk",
        "/proj/android/app/build/outputs/apk/release/app-release.apk",
        "/proj/android/app/build/outputs/apk/release/app-universal-release.apk",
      ]);

      expect(
        resolveGradleArtifactCandidates("/proj/android", "preview", "bundle")
      ).toEqual([
        "/proj/android/app/build/outputs/bundle/release/app-release.aab",
      ]);
    });
  });

  describe("isPathInsideDirectory", () => {
    it("returns true when candidate path is equal to parent directory", () => {
      expect(isPathInsideDirectory("/home/user/cron", "/home/user/cron")).toBe(
        true
      );
    });

    it("returns true when candidate path is a subdirectory inside parent directory", () => {
      expect(
        isPathInsideDirectory("/home/user/cron", "/home/user/cron/.tmp")
      ).toBe(true);
      expect(
        isPathInsideDirectory("/home/user/cron", "/home/user/cron/sub/deep/dir")
      ).toBe(true);
    });

    it("returns false when candidate path shares prefix but is a sibling directory", () => {
      expect(
        isPathInsideDirectory("/home/user/cron", "/home/user/cron-tmp")
      ).toBe(false);
      expect(
        isPathInsideDirectory("/home/user/cron", "/home/user/cron-other")
      ).toBe(false);
    });

    it("returns false when candidate path is completely outside parent directory", () => {
      expect(isPathInsideDirectory("/home/user/cron", "/tmp")).toBe(false);
      expect(
        isPathInsideDirectory("/home/user/cron", "/var/tmp/cron-cache")
      ).toBe(false);
    });
  });

  describe("sanitizeTmpDir", () => {
    const originalTmpDir = process.env.TMPDIR;

    afterEach(() => {
      if (originalTmpDir === undefined) {
        delete process.env.TMPDIR;
      } else {
        process.env.TMPDIR = originalTmpDir;
      }
    });

    it("leaves TMPDIR untouched when pointing to an external directory", () => {
      process.env.TMPDIR = path.resolve(process.cwd(), "..", "cron-tmp");
      sanitizeTmpDir();
      expect(process.env.TMPDIR).toBe(
        path.resolve(process.cwd(), "..", "cron-tmp")
      );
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

    it("handles undefined TMPDIR gracefully without modifying environment", () => {
      delete process.env.TMPDIR;
      sanitizeTmpDir();
      expect(process.env.TMPDIR).toBeUndefined();
    });
  });

  describe("isDirectScriptExecution", () => {
    it("returns true when process argument matches script path", () => {
      const script = "/home/pk/cron/scripts/perf/build.ts";
      const argv = ["node", "/home/pk/cron/scripts/perf/build.ts"];
      expect(isDirectScriptExecution(script, argv)).toBe(true);
    });

    it("returns false when executed via test runner or secondary module", () => {
      const script = "/home/pk/cron/scripts/perf/build.ts";
      const argv = ["node", "/home/pk/cron/node_modules/jest/bin/jest.js"];
      expect(isDirectScriptExecution(script, argv)).toBe(false);
    });

    it("returns false when argv[1] is undefined", () => {
      const script = "/home/pk/cron/scripts/perf/build.ts";
      expect(isDirectScriptExecution(script, ["node"])).toBe(false);
    });
  });

  describe("runBuild", () => {
    it("builds preview APK with default configuration and commit tagging", async () => {
      const calls: RecordedCall[] = [];
      const messages: string[] = [];
      const outputDir = path.join(tempTestDirectory, "outputs");

      const executor = createMockExecutor(
        {
          "eas build": {
            exitCode: 0,
            stdout: "Build completed successfully",
          },
          "git rev-parse": {
            exitCode: 0,
            stdout: "9c3f4e1\n",
          },
        },
        calls
      );

      const result = await runBuild({
        engine: "eas",
        executor,
        outputDirectory: outputDir,
        reporter: (msg) => messages.push(msg),
      });

      expect(result.isSuccess).toBe(true);
      expect(result.commit).toBe("9c3f4e1");
      expect(result.artifactPath).toBe(
        path.join(outputDir, "cron-9c3f4e1.apk")
      );
      expect(fs.existsSync(outputDir)).toBe(true);

      expect(calls).toHaveLength(2);
      expect(calls[0]).toEqual({
        args: ["rev-parse", "--short", "HEAD"],
        command: "git",
        options: undefined,
      });
      expect(calls[1].command).toBe("eas");
      expect(calls[1].args).toEqual([
        "build",
        "--profile",
        "preview",
        "--platform",
        "android",
        "--local",
        "--output",
        path.join(outputDir, "cron-9c3f4e1.apk"),
      ]);

      expect(messages.some((m) => m.includes("9c3f4e1"))).toBe(true);
      expect(messages.some((m) => m.includes("successfully"))).toBe(true);
    });

    it("supports custom commit override without git query", async () => {
      const calls: RecordedCall[] = [];
      const outputDir = path.join(tempTestDirectory, "custom-outputs");

      const executor = createMockExecutor(
        {
          "eas build": { exitCode: 0, stdout: "Build OK" },
        },
        calls
      );

      const result = await runBuild({
        customCommit: "release-v1",
        engine: "eas",
        executor,
        outputDirectory: outputDir,
        reporter: () => {},
      });

      expect(result.isSuccess).toBe(true);
      expect(result.commit).toBe("release-v1");
      expect(result.artifactPath).toBe(
        path.join(outputDir, "cron-release-v1.apk")
      );

      // git was not called
      expect(calls.some((call) => call.command === "git")).toBe(false);
      expect(calls).toHaveLength(1);
    });

    it("creates output directory recursively if it does not exist", async () => {
      const nestedDir = path.join(
        tempTestDirectory,
        "deep",
        "nested",
        "outputs"
      );
      expect(fs.existsSync(nestedDir)).toBe(false);

      const executor = createMockExecutor({
        "eas build": { exitCode: 0, stdout: "OK" },
        "git rev-parse": { exitCode: 0, stdout: "1122334\n" },
      });

      const result = await runBuild({
        engine: "eas",
        executor,
        outputDirectory: nestedDir,
        reporter: () => {},
      });

      expect(result.isSuccess).toBe(true);
      expect(fs.existsSync(nestedDir)).toBe(true);
    });

    it("passes --clear-cache to EAS command when clean option is enabled", async () => {
      const calls: RecordedCall[] = [];
      const outputDir = path.join(tempTestDirectory, "outputs");

      const executor = createMockExecutor(
        {
          "eas build": { exitCode: 0, stdout: "Clean build done" },
          "git rev-parse": { exitCode: 0, stdout: "clean123\n" },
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
      const easCall = calls.find((call) => call.command === "eas");
      expect(easCall).toBeDefined();
      expect(easCall?.args).toContain("--clear-cache");
    });

    it("passes custom profile to EAS command", async () => {
      const calls: RecordedCall[] = [];
      const outputDir = path.join(tempTestDirectory, "outputs");

      const executor = createMockExecutor(
        {
          "eas build": { exitCode: 0, stdout: "Production build OK" },
          "git rev-parse": { exitCode: 0, stdout: "prod456\n" },
        },
        calls
      );

      const result = await runBuild({
        engine: "eas",
        executor,
        outputDirectory: outputDir,
        profile: "production",
        reporter: () => {},
      });

      expect(result.isSuccess).toBe(true);
      const easCall = calls.find((call) => call.command === "eas");
      expect(easCall).toBeDefined();
      expect(easCall?.args).toContain("production");
    });

    it("handles git commit resolution failure gracefully", async () => {
      const messages: string[] = [];
      const executor = createMockExecutor({
        "git rev-parse": {
          exitCode: 1,
          stderr: "Not a git repo",
        },
      });

      const result = await runBuild({
        engine: "eas",
        executor,
        outputDirectory: tempTestDirectory,
        reporter: (msg) => messages.push(msg),
      });

      expect(result.isSuccess).toBe(false);
      expect(result.commit).toBe("");
      expect(
        messages.some((msg) => msg.includes("Failed to resolve git commit"))
      ).toBe(true);
    });

    it("handles EAS build process failure gracefully", async () => {
      const messages: string[] = [];
      const executor = createMockExecutor({
        "eas build": {
          exitCode: 1,
          stderr: "Gradle build failed with errors",
        },
        "git rev-parse": {
          exitCode: 0,
          stdout: "faeb08d\n",
        },
      });

      const result = await runBuild({
        engine: "eas",
        executor,
        outputDirectory: tempTestDirectory,
        reporter: (msg) => messages.push(msg),
      });

      expect(result.isSuccess).toBe(false);
      expect(result.commit).toBe("faeb08d");
      expect(
        messages.some((msg) => msg.includes("Gradle build failed with errors"))
      ).toBe(true);
    });

    it("handles executor unexpected exception thrown during execution", async () => {
      const messages: string[] = [];

      const result = await runBuild({
        engine: "eas",
        executor: throwingExecutor,
        outputDirectory: tempTestDirectory,
        reporter: (msg) => messages.push(msg),
      });

      expect(result.isSuccess).toBe(false);
      expect(
        messages.some((msg) => msg.includes("Process spawn failure"))
      ).toBe(true);
    });

    it("copies source artifact to destination when sourceArtifactPath is provided", async () => {
      const outputDir = path.join(tempTestDirectory, "copied-output");
      const dummySourceApk = path.join(tempTestDirectory, "original.apk");
      fs.writeFileSync(dummySourceApk, "DUMMY_APK_DATA");

      const executor = createMockExecutor({
        "eas build": { exitCode: 0, stdout: "OK" },
        "git rev-parse": { exitCode: 0, stdout: "copy123\n" },
      });

      const result = await runBuild({
        executor,
        outputDirectory: outputDir,
        reporter: () => {},
        sourceArtifactPath: dummySourceApk,
      });

      expect(result.isSuccess).toBe(true);
      expect(fs.existsSync(result.artifactPath)).toBe(true);
      expect(fs.readFileSync(result.artifactPath, "utf-8")).toBe(
        "DUMMY_APK_DATA"
      );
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
      expect(prebuildCall?.args).toEqual([
        "exec",
        "expo",
        "prebuild",
        "--platform",
        "android",
        "--no-install",
      ]);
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
      expect(
        gradleCall?.args.some((arg) => arg.startsWith("--max-workers="))
      ).toBe(false);
    });

    it("passes --clean on prebuild when shouldClean is true and omits ABI flag for --arch all", async () => {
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
      fs.mkdirSync(apkDir, { recursive: true });
      fs.writeFileSync(
        path.join(apkDir, "app-universal-release.apk"),
        "UNIVERSAL_APK"
      );

      const executor = createMockExecutor(
        {
          "expo prebuild": { exitCode: 0, stdout: "OK" },
          "git rev-parse": { exitCode: 0, stdout: "all1234\n" },
          gradlew: { exitCode: 0, stdout: "OK" },
        },
        calls
      );

      const result = await runBuild({
        architecture: "all",
        executor,
        outputDirectory: path.join(tempTestDirectory, "out"),
        profile: "production",
        projectRoot: tempTestDirectory,
        reporter: () => {},
        shouldClean: true,
      });

      expect(result.isSuccess).toBe(true);
      expect(fs.readFileSync(result.artifactPath, "utf-8")).toBe(
        "UNIVERSAL_APK"
      );
      const prebuildCall = calls.find((call) => call.command === "pnpm");
      expect(prebuildCall?.args).toContain("--clean");
      const gradleCall = calls.find((call) => call.command.endsWith("gradlew"));
      expect(
        gradleCall?.args.some((arg) =>
          arg.startsWith("-PreactNativeArchitectures=")
        )
      ).toBe(false);
    });

    it("returns failure on prebuild failure, Gradle failure, or missing APK", async () => {
      const messages: string[] = [];
      const prebuildFailExecutor = createMockExecutor({
        "expo prebuild": { exitCode: 1, stderr: "prebuild boom" },
        "git rev-parse": { exitCode: 0, stdout: "err1\n" },
      });
      const prebuildFail = await runBuild({
        architecture: "arm64-v8a",
        executor: prebuildFailExecutor,
        outputDirectory: path.join(tempTestDirectory, "out"),
        projectRoot: tempTestDirectory,
        reporter: (msg) => messages.push(msg),
      });
      expect(prebuildFail.isSuccess).toBe(false);
      expect(messages.some((msg) => msg.includes("prebuild boom"))).toBe(true);

      const gradleFailExecutor = createMockExecutor({
        "expo prebuild": { exitCode: 0, stdout: "OK" },
        "git rev-parse": { exitCode: 0, stdout: "err2\n" },
        gradlew: { exitCode: 1, stderr: "compile boom" },
      });
      const gradleFail = await runBuild({
        architecture: "arm64-v8a",
        executor: gradleFailExecutor,
        outputDirectory: path.join(tempTestDirectory, "out"),
        projectRoot: tempTestDirectory,
        reporter: (msg) => messages.push(msg),
      });
      expect(gradleFail.isSuccess).toBe(false);
      expect(messages.some((msg) => msg.includes("compile boom"))).toBe(true);

      const missingApkExecutor = createMockExecutor({
        "expo prebuild": { exitCode: 0, stdout: "OK" },
        "git rev-parse": { exitCode: 0, stdout: "err3\n" },
        gradlew: { exitCode: 0, stdout: "OK" },
      });
      const missingApk = await runBuild({
        architecture: "arm64-v8a",
        executor: missingApkExecutor,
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
