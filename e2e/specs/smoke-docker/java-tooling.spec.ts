import { cp, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, type Page, test } from "@playwright/test";
import { codeExecArgs } from "../../../apps/control/src/containers/metadata";
import {
	enableBlockedReason,
	HalSimBridge,
} from "../../../apps/control/src/halsim";
import { dockerRunScript } from "../../../apps/control/src/runs";
import { gamepadFrameToWpilib } from "../../../apps/web/src/lib/gamepad-mapping";
import { keyboardCodesToWpilib } from "../../../apps/web/src/lib/keyboard-mapping";

const repoRoot = resolve(fileURLToPath(new URL("../../..", import.meta.url)));
const dockerPath = process.env.FRC_DOCKER_PATH ?? "docker";
const image =
	process.env.CODE_IMAGE ??
	`${process.env.CODERUNNER_IMAGE_NS ?? "ghcr.io/mathewdunne"}/coderunner-workspace:${process.env.CODERUNNER_TAG ?? "latest"}`;
const javaReadyTimeout = 180_000;

interface DockerResult {
	exitCode: number;
	stdout: string;
	stderr: string;
}

interface WorkspaceContainer {
	name: string;
	root: string;
	url: string;
}

async function docker(
	args: string[],
	options: { allowFailure?: boolean; timeoutMs?: number } = {},
): Promise<DockerResult> {
	const subprocess = Bun.spawn([dockerPath, ...args], {
		cwd: repoRoot,
		stdout: "pipe",
		stderr: "pipe",
	});
	const timeout = setTimeout(
		() => subprocess.kill(),
		options.timeoutMs ?? 180_000,
	);
	const [exitCode, stdout, stderr] = await Promise.all([
		subprocess.exited,
		new Response(subprocess.stdout).text(),
		new Response(subprocess.stderr).text(),
	]);
	clearTimeout(timeout);
	if (exitCode !== 0 && !options.allowFailure) {
		throw new Error(
			`docker ${args.join(" ")} failed (${exitCode})\n${stdout}\n${stderr}`,
		);
	}
	return { exitCode, stdout, stderr };
}

async function waitFor<T>(
	label: string,
	read: () => Promise<T>,
	accept: (value: T) => boolean,
	timeoutMs = 120_000,
	intervalMs = 500,
): Promise<T> {
	const deadline = Date.now() + timeoutMs;
	let lastValue: T;
	do {
		lastValue = await read();
		if (accept(lastValue)) return lastValue;
		await Bun.sleep(intervalMs);
	} while (Date.now() < deadline);
	throw new Error(
		`Timed out waiting for ${label}; last value: ${String(lastValue)}`,
	);
}

/**
 * `initialMachineSettings` also makes the home folder look like one left behind
 * by an older image: a Gradle cache with no CodeRunner stamp.
 */
async function startWorkspace(
	moduleId: string,
	initialMachineSettings?: Record<string, unknown>,
): Promise<WorkspaceContainer> {
	const root = await mkdtemp(join(tmpdir(), `coderunner-${moduleId}-`));
	const project = join(root, "project");
	const config = join(root, "config");
	await mkdir(config);
	await cp(join(repoRoot, "catalog/modules", moduleId), project, {
		recursive: true,
	});
	await Promise.all([
		rm(join(project, "build"), { force: true, recursive: true }),
		rm(join(project, ".gradle"), { force: true, recursive: true }),
		rm(join(project, "src/main/java/first/robot/BuildConstants.java"), {
			force: true,
		}),
	]);
	if (initialMachineSettings) {
		await mkdir(join(config, ".gradle/caches/8.11"), { recursive: true });
		const machineSettingsDirectory = join(config, "data/Machine");
		await mkdir(machineSettingsDirectory, { recursive: true });
		await writeFile(
			join(machineSettingsDirectory, "settings.json"),
			`${JSON.stringify(initialMachineSettings)}\n`,
		);
	}

	const name = `coderunner-java-smoke-${moduleId}-${crypto.randomUUID().slice(0, 8)}`;
	try {
		await docker([
			"run",
			"--detach",
			"--name",
			name,
			"--memory",
			"4096m",
			"--env",
			`PUID=${process.getuid?.() ?? 1000}`,
			"--env",
			`PGID=${process.getgid?.() ?? 1000}`,
			"--publish",
			"127.0.0.1::3000",
			"--publish",
			"127.0.0.1::3300",
			"--volume",
			`${project}:/workspace/project`,
			"--volume",
			`${config}:/config`,
			image,
		]);

		const port = await waitFor(
			`${name} editor port`,
			async () => (await docker(["port", name, "3000/tcp"])).stdout.trim(),
			(value) => /^127\.0\.0\.1:\d+$/.test(value),
		);
		const url = `http://${port}/?folder=/workspace/project`;
		await waitFor(
			`${name} editor HTTP endpoint`,
			async () => {
				try {
					return (await fetch(url)).status;
				} catch {
					return 0;
				}
			},
			(status) => status >= 200 && status < 500,
		);
		return { name, root, url };
	} catch (error) {
		await docker(["rm", "--force", name], { allowFailure: true });
		await rm(root, { recursive: true });
		throw error;
	}
}

async function stopWorkspace(workspace: WorkspaceContainer | undefined) {
	if (!workspace) return;
	await docker(["rm", "--force", workspace.name], { allowFailure: true });
	await rm(workspace.root, { recursive: true });
}

async function openJavaFile(
	page: Page,
	workspace: WorkspaceContainer,
	path: string,
	waitForJavaReady = true,
	dismissWpilibHelp = false,
) {
	await page.goto(workspace.url, { waitUntil: "domcontentloaded" });
	await page.locator(".monaco-workbench").waitFor({ timeout: 120_000 });
	if (dismissWpilibHelp) {
		const helpTab = page.getByRole("tab", { name: /WPILib Help/ });
		await helpTab.waitFor({ timeout: 60_000 });
		await helpTab.getByRole("button", { name: /Close/ }).click();
	}
	await page.keyboard.press("Control+P");
	const quickOpen = page.locator(".quick-input-widget");
	await quickOpen.locator("input").fill(path);
	await quickOpen
		.locator(".monaco-list-row")
		.filter({ hasText: path.split("/").at(-1) ?? path })
		.first()
		.click({ timeout: 30_000 });
	await expect(page.locator(".tabs-container")).toContainText(
		path.split("/").at(-1) ?? path,
		{ timeout: 30_000 },
	);
	if (waitForJavaReady) {
		await expect(page.getByText("Java: Ready", { exact: false })).toBeVisible({
			timeout: javaReadyTimeout,
		});
	}
}

/**
 * Types `Logger.` in a comment-free spot of the open Robot.java, expects
 * `member` in the suggestions, then undoes the edit.
 */
async function expectCompletion(page: Page, member: string) {
	await goToText(page, "counter++;");
	await page.keyboard.press("End");
	// The popup only renders the first few matches, so narrow it to the member.
	const typed = `Logger.${member.slice(0, 6)}`;
	await page.keyboard.type(typed, { delay: 50 });
	const suggestions = page.locator(".suggest-widget");
	await expect(suggestions).toContainText(member, { timeout: 60_000 });
	await page.keyboard.press("Escape");
	for (let i = 0; i < typed.length; i += 1) {
		await page.keyboard.press("Backspace");
	}
	await page.keyboard.press("Control+S");
}

/** Moves the editor cursor to the first match of `text`. */
async function goToText(page: Page, text: string) {
	await page.locator(".monaco-editor .view-lines").first().click();
	await page.keyboard.press("Control+Home");
	await page.keyboard.press("Control+F");
	await page.keyboard.press("Control+A");
	await page.keyboard.type(text);
	await page.keyboard.press("Enter");
	await page.keyboard.press("Escape");
}

async function runCommand(page: Page, label: string) {
	await page.keyboard.press("Control+Shift+P");
	const palette = page.locator(".quick-input-widget");
	await palette.locator("input").fill(`>${label}`);
	await palette
		.locator(".monaco-list-row")
		.filter({ hasText: label })
		.first()
		.click({ timeout: 15_000 });
}

async function toolingLogs(name: string): Promise<string> {
	const serverLogs = await docker(["logs", name], { allowFailure: true });
	const fileLogs = await docker(
		[
			"exec",
			name,
			"bash",
			"-lc",
			"find /config/data/User/workspaceStorage -type f -path '*/redhat.java/*' -size -8M -print0 2>/dev/null | xargs -0 grep -I -h -E 'resolveMainMethod|delegateCommandHandler|Non-Static Commands|Duplicate bundle|duplicate.*bundle' 2>/dev/null || true",
		],
		{ allowFailure: true },
	);
	return `${serverLogs.stdout}\n${serverLogs.stderr}\n${fileLogs.stdout}\n${fileLogs.stderr}`;
}

async function waitForDebugHandler(name: string): Promise<string> {
	return waitFor(
		"Java Debug resolveMainMethod handler registration",
		() => toolingLogs(name),
		(logs) => /Non-Static Commands:[^\n]*resolveMainMethod/.test(logs),
		javaReadyTimeout,
	);
}

async function waitForJavaWorkspaceImport(name: string) {
	await waitFor(
		"JDT LS workspace import",
		async () =>
			(
				await docker(
					[
						"exec",
						name,
						"bash",
						"-lc",
						"log=$(find /config/data/User/workspaceStorage -type f -path '*/redhat.java/jdt_ws/.metadata/.log' -print -quit); test -n \"$log\" && grep -q 'Workspace initialized' \"$log\" && grep -q 'build jobs finished' \"$log\"",
					],
					{ allowFailure: true },
				)
			).exitCode,
		(exitCode) => exitCode === 0,
		javaReadyTimeout,
	);
}

async function wpilibBuildEvidence(name: string): Promise<string> {
	return (
		await docker(
			[
				"exec",
				name,
				"bash",
				"-lc",
				"cat /config/.local/state/VSCodium/*/exthost*/wpilibsuite.vscode-wpilib/WPILib.log 2>/dev/null || true; find /config/.gradle/daemon -type f -name '*.out.log' -exec cat {} + 2>/dev/null || true; test -f /workspace/project/build/classes/java/main/first/Main.class && echo CODERUNNER_ROBOT_CLASS_PRESENT || true; pgrep -af '[o]rg.gradle.wrapper.GradleWrapperMain build' >/dev/null || echo CODERUNNER_WPILIB_BUILD_IDLE",
			],
			{ allowFailure: true },
		)
	).stdout;
}

async function waitForWpilibEditorBuild(name: string): Promise<string> {
	return waitFor(
		"WPILib editor Java 25 build",
		() => wpilibBuildEvidence(name),
		(evidence) =>
			/_commandLine.*\.\/gradlew build.*org\.gradle\.java\.home=\\?"\/usr\/lib\/jvm\/jdk-25\\?"/.test(
				evidence,
			) &&
			/javaHome=\/usr\/lib\/jvm\/jdk-25[^,]*/.test(evidence) &&
			evidence.includes("BUILD SUCCESSFUL") &&
			evidence.includes("CODERUNNER_ROBOT_CLASS_PRESENT") &&
			evidence.includes("CODERUNNER_WPILIB_BUILD_IDLE"),
		240_000,
	);
}

/** The command the control plane uses for Run. */
function runArgs(name: string): string[] {
	return codeExecArgs(name, ["bash", "-lc", dockerRunScript("run")]);
}

/**
 * Runs the starter the way the control plane does and drives it through the
 * real HALSim bridge: logs stream, op modes appear, enabling starts one.
 */
async function expectRobotRuns(workspace: WorkspaceContainer) {
	const port = (
		await docker(["port", workspace.name, "3300/tcp"])
	).stdout.trim();
	const url = `ws://${port}/wpilibws`;
	const id = "ws_0123456789abcdef0123456789abcdef" as const;
	const bridge = new HalSimBridge();
	const run = Bun.spawn([dockerPath, ...runArgs(workspace.name)], {
		stdout: "pipe",
		stderr: "pipe",
	});
	let streamed = "";
	void (async () => {
		const decoder = new TextDecoder();
		for await (const chunk of run.stdout) streamed += decoder.decode(chunk);
	})();
	try {
		await waitFor(
			"streamed robot startup",
			async () => streamed,
			(log) => log.includes("Robot program startup complete"),
			180_000,
		);
		expect(streamed).toContain("BUILD SUCCESSFUL");

		bridge.ensureConnected(id, url);
		const state = await waitFor(
			"op modes",
			async () => bridge.getSnapshot(id).driverStation,
			(ds) => ds.opModes.length > 0,
			15_000,
		);
		expect(state.opModes.map((opMode) => opMode.name).sort()).toEqual([
			"Drive Teleop",
			"Example Auto",
		]);
		expect(
			enableBlockedReason({ ...state, mode: "utility", opModeId: null }),
		).toBe("no-op-modes");
		expect(() =>
			bridge.applyDriverStationPatch(id, url, {
				mode: "utility",
				enabled: true,
			}),
		).toThrow("no op modes");
		bridge.applyDriverStationPatch(id, url, { mode: "auto", enabled: true });
		await waitFor(
			"op mode start",
			async () => streamed,
			(log) => log.includes("Starting OpMode Example Auto"),
			15_000,
		);
	} finally {
		bridge.close();
		await docker(
			[
				"exec",
				"--user",
				"abc",
				"--env",
				"HOME=/config",
				workspace.name,
				"/usr/local/bin/stop-sim.sh",
			],
			{ allowFailure: true },
		);
	}
	// The streaming command must end once the robot has stopped.
	expect(await Promise.race([run.exited, Bun.sleep(15_000)])).toBeDefined();
}

/** Replaces the starter's Main: prints the alliance and every control in use. */
const CONTROLS_ROBOT = `package first;

import java.util.StringJoiner;
import org.wpilib.driverstation.Gamepad;
import org.wpilib.driverstation.MatchState;
import org.wpilib.framework.RobotBase;
import org.wpilib.framework.TimedRobot;

public final class Main {
  public static void main(String... args) {
    RobotBase.startRobot(Controls::new);
  }

  public static class Controls extends TimedRobot {
    private final Gamepad pad = new Gamepad(0);
    private String last = "";

    @Override
    public void robotPeriodic() {
      var used = new StringJoiner(" ", "CONTROLS " + MatchState.getAlliance() + " [", "]");
      axis(used, "leftX", pad.getLeftX());
      axis(used, "leftY", pad.getLeftY());
      axis(used, "rightX", pad.getRightX());
      axis(used, "rightY", pad.getRightY());
      axis(used, "leftTrigger", pad.getLeftTrigger());
      axis(used, "rightTrigger", pad.getRightTrigger());
      button(used, "a", pad.getFaceDownButton());
      button(used, "b", pad.getFaceRightButton());
      button(used, "x", pad.getFaceLeftButton());
      button(used, "y", pad.getFaceUpButton());
      button(used, "back", pad.getBackButton());
      button(used, "guide", pad.getGuideButton());
      button(used, "start", pad.getStartButton());
      button(used, "leftStick", pad.getLeftStickButton());
      button(used, "rightStick", pad.getRightStickButton());
      button(used, "leftBumper", pad.getLeftBumperButton());
      button(used, "rightBumper", pad.getRightBumperButton());
      button(used, "dpadUp", pad.getDpadUpButton());
      button(used, "dpadDown", pad.getDpadDownButton());
      button(used, "dpadLeft", pad.getDpadLeftButton());
      button(used, "dpadRight", pad.getDpadRightButton());
      if (!used.toString().equals(last)) {
        last = used.toString();
        System.out.println(last);
      }
    }

    private static void axis(StringJoiner used, String name, double value) {
      if (value != 0) used.add(name + (value > 0 ? "+" : "-"));
    }

    private static void button(StringJoiner used, String name, boolean pressed) {
      if (pressed) used.add(name);
    }
  }
}
`;

/** What the robot should see, the key that does it, and the browser's input. */
const CONTROLS: [
	expected: string,
	key: string | null,
	browser: { axis?: [number, number]; button?: number },
][] = [
	["leftX-", "KeyA", { axis: [0, -1] }],
	["leftX+", "KeyD", { axis: [0, 1] }],
	["leftY-", "KeyW", { axis: [1, -1] }],
	["leftY+", "KeyS", { axis: [1, 1] }],
	["rightX-", "ArrowLeft", { axis: [2, -1] }],
	["rightX+", "ArrowRight", { axis: [2, 1] }],
	["rightY-", "ArrowUp", { axis: [3, -1] }],
	["rightY+", "ArrowDown", { axis: [3, 1] }],
	["leftTrigger+", "KeyQ", { button: 6 }],
	["rightTrigger+", "KeyO", { button: 7 }],
	["a", "KeyK", { button: 0 }],
	["b", "KeyL", { button: 1 }],
	["x", "KeyJ", { button: 2 }],
	["y", "KeyI", { button: 3 }],
	["back", "KeyR", { button: 8 }],
	["guide", null, { button: 16 }],
	["start", "KeyY", { button: 9 }],
	["leftStick", "KeyF", { button: 10 }],
	["rightStick", "KeyH", { button: 11 }],
	["leftBumper", "KeyE", { button: 4 }],
	["rightBumper", "KeyU", { button: 5 }],
	["dpadUp", "KeyZ", { button: 12 }],
	["dpadDown", "KeyX", { button: 13 }],
	["dpadLeft", "KeyC", { button: 14 }],
	["dpadRight", "KeyV", { button: 15 }],
];

/** Presses every control, one at a time, and checks what robot code reads. */
async function expectControlsReachRobot(workspace: WorkspaceContainer) {
	await writeFile(
		join(workspace.root, "project/src/main/java/first/Main.java"),
		CONTROLS_ROBOT,
	);
	const port = (
		await docker(["port", workspace.name, "3300/tcp"])
	).stdout.trim();
	const url = `ws://${port}/wpilibws`;
	const id = "ws_0123456789abcdef0123456789abcdef" as const;
	const bridge = new HalSimBridge();
	const run = Bun.spawn([dockerPath, ...runArgs(workspace.name)], {
		stdout: "pipe",
		stderr: "ignore",
	});
	let streamed = "";
	void (async () => {
		const decoder = new TextDecoder();
		for await (const chunk of run.stdout) streamed += decoder.decode(chunk);
	})();
	const seen = () => streamed.match(/CONTROLS .*/g)?.at(-1) ?? "";
	try {
		await waitFor(
			"controls robot startup",
			async () => streamed,
			(log) => log.includes("Robot program startup complete"),
			180_000,
		);
		bridge.ensureConnected(id, url);
		const idle = "CONTROLS Optional[BLUE] []";
		await waitFor(
			"the robot to be told its alliance",
			async () => seen(),
			(line) => line === idle,
			15_000,
		);

		for (const [expected, key, browser] of CONTROLS) {
			const axes = [0, 0, 0, 0];
			if (browser.axis) axes[browser.axis[0]] = browser.axis[1];
			const frame = {
				axes,
				buttons: Array.from({ length: 17 }, (_, i) => ({
					pressed: i === browser.button,
					value: i === browser.button ? 1 : 0,
				})),
			};
			const inputs = [
				["gamepad", gamepadFrameToWpilib(frame)],
				...(key ? [["keyboard", keyboardCodesToWpilib([key])] as const] : []),
			] as const;
			for (const [source, state] of inputs) {
				bridge.applyJoystickState(id, url, 0, state);
				await waitFor(
					`${source} ${expected}`,
					async () => seen(),
					(line) => line === `CONTROLS Optional[BLUE] [${expected}]`,
					5_000,
					25,
				);
				bridge.releaseJoystick(id, url, 0);
				await waitFor(
					`${source} ${expected} released`,
					async () => seen(),
					(line) => line === idle,
					5_000,
					25,
				);
			}
		}
	} finally {
		bridge.close();
		await docker(codeExecArgs(workspace.name, ["/usr/local/bin/stop-sim.sh"]), {
			allowFailure: true,
		});
	}
}

test.describe("real workspace Java tooling", () => {
	test.describe.configure({ mode: "serial" });

	test("runs plain Java and imports/builds/simulates a Java 25 robot", async ({
		page,
	}) => {
		test.setTimeout(600_000);
		await docker(["image", "inspect", image]);

		let helloWorkspace: WorkspaceContainer | undefined;
		let robotWorkspace: WorkspaceContainer | undefined;
		try {
			console.log("[java-smoke] starting hello-world workspace");
			helloWorkspace = await startWorkspace("hello-world");
			await openJavaFile(page, helloWorkspace, "src/Main.java");
			const jdtProcess = await docker([
				"exec",
				helloWorkspace.name,
				"bash",
				"-lc",
				"ps -eo args= | grep '[o]rg.eclipse.jdt.ls.core'",
			]);
			expect(jdtProcess.stdout).toMatch(
				/\/usr\/lib\/jvm\/jdk-25(?:[.0-9+_-]+)?\/bin\/java/,
			);
			console.log("[java-smoke] Java ready; launching Run Main");
			await page.keyboard.press("F5");
			await waitFor(
				"hello-world compilation",
				async () =>
					(
						await docker(
							[
								"exec",
								helloWorkspace.name,
								"test",
								"-f",
								"/workspace/project/bin/Main.class",
							],
							{ allowFailure: true },
						)
					).exitCode,
				(exitCode) => exitCode === 0,
			);
			const terminal = page.getByRole("textbox", { name: /Terminal 1/ });
			await terminal.click();
			await runCommand(page, "Terminal: Accessible Buffer");
			await expect(
				page.getByText("Hello, World!", { exact: false }),
			).toBeVisible({
				timeout: 30_000,
			});
			await page.keyboard.press("Escape");

			const helloLogs = await waitForDebugHandler(helloWorkspace.name);
			expect(helloLogs).toMatch(/vscode\.java\.resolveMainMethod/);
			expect(helloLogs).not.toMatch(/No delegateCommandHandler/);

			await stopWorkspace(helloWorkspace);
			helloWorkspace = undefined;

			console.log("[java-smoke] starting robot-starter workspace");
			robotWorkspace = await startWorkspace("robot-starter", {
				"java.jdt.ls.java.home": "/usr/lib/jvm/jdk-21",
				"java.import.gradle.java.home": "/usr/lib/jvm/jdk-17",
				"java.configuration.runtimes": [
					{ name: "JavaSE-17", path: "/usr/lib/jvm/jdk-17", default: true },
					{ name: "JavaSE-21", path: "/usr/lib/jvm/jdk-21" },
				],
				"student.preserved.setting": true,
			});
			await openJavaFile(
				page,
				robotWorkspace,
				"src/main/java/first/robot/Robot.java",
				false,
				true,
			);
			console.log("[java-smoke] robot source open; waiting for Gradle import");
			await waitForJavaWorkspaceImport(robotWorkspace.name);
			const migratedSettings = JSON.parse(
				(
					await docker([
						"exec",
						robotWorkspace.name,
						"cat",
						"/config/data/Machine/settings.json",
					])
				).stdout,
			);
			expect(migratedSettings["java.jdt.ls.java.home"]).toBeUndefined();
			expect(migratedSettings["java.import.gradle.java.home"]).toBe(
				"/usr/lib/jvm/jdk-25",
			);
			expect(migratedSettings["student.preserved.setting"]).toBe(true);
			const staleCache = await docker(
				[
					"exec",
					robotWorkspace.name,
					"test",
					"-e",
					"/config/.gradle/caches/8.11",
				],
				{ allowFailure: true },
			);
			expect(staleCache.exitCode).not.toBe(0);

			console.log("[java-smoke] checking completion on a WPILib type");
			await expectCompletion(page, "recordOutput");
			console.log(
				"[java-smoke] Gradle import complete; running WPILib: Build Robot Code",
			);
			await runCommand(page, "WPILib: Build Robot Code");
			const build = await waitForWpilibEditorBuild(robotWorkspace.name);
			expect(build).not.toContain("BUILD FAILED");
			expect(build).not.toMatch(/google-java-format.*found problem/i);
			expect(build).not.toContain("NoSuchMethodError");
			console.log(
				"[java-smoke] WPILib editor build succeeded on Java 25; starting simulation",
			);

			const classVersion = await docker([
				"exec",
				robotWorkspace.name,
				"bash",
				"-lc",
				"javap -verbose /workspace/project/build/classes/java/main/first/Main.class | grep 'major version'",
			]);
			expect(classVersion.stdout).toContain("major version: 69");

			await expectRobotRuns(robotWorkspace);
			console.log("[java-smoke] robot ran and stopped; building in a terminal");

			// A Run must leave nothing behind that the editor's user can't replace.
			const notOwned = await docker([
				"exec",
				robotWorkspace.name,
				"bash",
				"-c",
				"find /workspace/project /config ! -user abc -print",
			]);
			expect(notOwned.stdout).toBe("");
			await docker(
				codeExecArgs(robotWorkspace.name, [
					"bash",
					"-lc",
					"cd /workspace/project && ./gradlew build --offline --console=plain",
				]),
				{ timeoutMs: 180_000 },
			);

			// counter++ runs every loop, so Debug has to stop there.
			await goToText(page, "counter++;");
			await page.keyboard.press("F9");
			console.log(
				"[java-smoke] starting a Debug run; coderunner-debug should attach",
			);
			await docker([
				"exec",
				"--user",
				"abc",
				"--env",
				"HOME=/config",
				"--env",
				"SIM_MODE=debug",
				robotWorkspace.name,
				"/usr/local/bin/start-sim.sh",
			]);
			// suspend=y: robot code only runs once the debugger has attached.
			const debugLog = await waitFor(
				"debugger attach and robot startup",
				async () =>
					(
						await docker(
							["exec", robotWorkspace.name, "cat", "/config/sim.log"],
							{ allowFailure: true },
						)
					).stdout,
				(log) => /Robot program startup complete/.test(log),
				180_000,
			);
			expect(debugLog).toContain(
				"Waiting up to 120s for the editor's debugger to attach on port 5005...",
			);
			expect(debugLog).not.toMatch(/ERROR: JDWP|transport error/);
			await expect(page.locator(".debug-toolbar")).toBeVisible();
			await expect(page.getByText("Paused on breakpoint").first()).toBeVisible({
				timeout: 30_000,
			});
			await docker([
				"exec",
				"--user",
				"abc",
				"--env",
				"HOME=/config",
				robotWorkspace.name,
				"/usr/local/bin/stop-sim.sh",
			]);

			// Its webview only loads with the right VS Code CDN revision.
			console.log("[java-smoke] opening WPILib Vendor Dependencies");
			await page
				.getByRole("tab", { name: "WPILib Vendor Dependencies" })
				.click();
			await expect
				.poll(
					async () => {
						const texts = await Promise.all(
							page.frames().map((frame) =>
								frame
									.locator("body")
									.innerText()
									.catch(() => ""),
							),
						);
						return texts.join("\n");
					},
					{ timeout: 60_000 },
				)
				.toMatch(/AdvantageKit/);

			console.log("[java-smoke] pressing every control on a real robot");
			await expectControlsReachRobot(robotWorkspace);

			console.log("[java-smoke] running a WPILib 2026 project");
			await writeFile(
				join(robotWorkspace.root, "project/build.gradle"),
				'plugins {\n    id "edu.wpi.first.GradleRIO" version "2026.2.1"\n}\n',
			);
			const oldProject = await docker(runArgs(robotWorkspace.name), {
				allowFailure: true,
			});
			expect(oldProject.exitCode).toBe(1);
			expect(oldProject.stdout).toContain(
				"BUILD FAILED: this is a WPILib 2026 project",
			);

			const robotLogs = await toolingLogs(robotWorkspace.name);
			expect(robotLogs).not.toMatch(/No delegateCommandHandler/);
		} finally {
			await stopWorkspace(helloWorkspace);
			await stopWorkspace(robotWorkspace);
		}
	});
});
