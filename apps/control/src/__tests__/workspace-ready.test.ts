import { describe, expect, test } from "bun:test";
import type {
	ImportServerMessage,
	RunServerMessage,
} from "@frc-coderunner/contracts";
import type { ControlApp } from "../app";
import { waitForEditor } from "../editor-ready";
import type { CatalogLoadContext } from "../imports";
import type { WorkspaceRow } from "../storage";
import {
	cookieFrom,
	login,
	MockWorkspaceRuntimeProvider,
	makeScriptedRunCommandFactory,
	waitFor,
	withApp,
	workspaceBySlug,
} from "./helpers";

function bundledLoad(
	workspace: WorkspaceRow,
	messages: ImportServerMessage[],
): CatalogLoadContext {
	return {
		source: "catalog",
		workspace,
		userId: workspace.user_id,
		moduleId: "robot-starter",
		subdir: "modules/robot-starter",
		repo: null,
		preserveGit: false,
		kind: "robot",
		remote: null,
		send: (message) => messages.push(message),
	};
}

/** Sign Alice in and mark their workspace's container as running. */
async function openWorkspace(
	app: ControlApp,
	runtime: MockWorkspaceRuntimeProvider,
): Promise<{ workspace: WorkspaceRow; cookie: string }> {
	const cookie = cookieFrom(await login(app, "alice"));
	const workspace = workspaceBySlug(app, "alice");
	runtime.setRuntime({
		workspaceId: workspace.id,
		state: "running",
		image: "coderunner-workspace",
		runtimeName: "fake",
		ports: { nt4: null, vscode: null, halsim: null },
		endpoints: { vscode: null, nt4: null, halsim: null },
		lastUsedAt: null,
		error: null,
	});
	runtime.execCalls.length = 0;
	return { workspace, cookie };
}

describe("waitForEditor", () => {
	const editor = { httpBaseUrl: "http://editor", basePath: "/u/a/vscode/" };

	test("keeps asking until the editor answers, and reports waiting once", async () => {
		let attempts = 0;
		let waits = 0;
		const ready = await waitForEditor({
			...editor,
			timeoutMs: 5_000,
			fetch: async () => {
				attempts += 1;
				if (attempts < 3) throw new Error("ECONNREFUSED");
				return new Response("ok");
			},
			onWaiting: () => {
				waits += 1;
			},
		});
		expect({ ready, attempts, waits }).toEqual({
			ready: true,
			attempts: 3,
			waits: 1,
		});
	});

	test("gives up at the timeout and when canceled", async () => {
		const down = async () => {
			throw new Error("ECONNREFUSED");
		};
		expect(
			await waitForEditor({ ...editor, timeoutMs: 300, fetch: down }),
		).toBe(false);
		expect(
			await waitForEditor({
				...editor,
				timeoutMs: 60_000,
				fetch: down,
				isCanceled: () => true,
			}),
		).toBe(false);
	});
});

describe("a workspace that is still starting", () => {
	test("a lesson load touches nothing until it is ready", async () => {
		const runtime = new MockWorkspaceRuntimeProvider();
		await withApp(
			async (app) => {
				const { workspace } = await openWorkspace(app, runtime);
				const { promise, resolve } = Promise.withResolvers<boolean>();
				runtime.ready = promise;
				const messages: ImportServerMessage[] = [];

				const load = app.imports.run(bundledLoad(workspace, messages));
				await Bun.sleep(20);
				expect(runtime.execCalls).toEqual([]);
				expect(JSON.stringify(messages)).toContain("Preparing workspace");

				resolve(true);
				await load;
				expect(messages.at(-1)).toMatchObject({ type: "done", success: true });
			},
			{ runtimeProvider: runtime },
		);
	});

	test("a lesson load that never becomes ready leaves the project alone", async () => {
		const runtime = new MockWorkspaceRuntimeProvider();
		await withApp(
			async (app) => {
				const { workspace } = await openWorkspace(app, runtime);
				runtime.ready = Promise.resolve(false);
				const messages: ImportServerMessage[] = [];

				await app.imports.run(bundledLoad(workspace, messages));

				expect(messages.at(-1)).toMatchObject({ type: "done", success: false });
				expect(JSON.stringify(messages)).toContain("did not finish starting");
				expect(
					runtime.execCalls.filter((call) =>
						call.command.join(" ").includes("/workspace/project"),
					),
				).toEqual([]);
			},
			{ runtimeProvider: runtime },
		);
	});

	test("a run starts nothing until it is ready, then runs", async () => {
		const runtime = new MockWorkspaceRuntimeProvider();
		let started = 0;
		const scripted = makeScriptedRunCommandFactory([]);
		await withApp(
			async (app) => {
				const { workspace } = await openWorkspace(app, runtime);
				const { promise, resolve } = Promise.withResolvers<boolean>();
				runtime.ready = promise;
				const messages: RunServerMessage[] = [];
				app.runs.connect(workspace, (message) => messages.push(message));

				app.runs.start(workspace);
				await Bun.sleep(20);
				expect(started).toBe(0);
				await waitFor(() =>
					JSON.stringify(messages).includes("Preparing workspace"),
				);

				resolve(true);
				await waitFor(() => started === 1);
			},
			{
				runtimeProvider: runtime,
				runCommandFactory: (context) => {
					started += 1;
					return scripted(context);
				},
			},
		);
	});

	test.each(["stop", "admin restart", "admin stop"])(
		"%s ends a run that is still waiting",
		async (how) => {
			const runtime = new MockWorkspaceRuntimeProvider();
			runtime.ready = new Promise(() => {});
			await withApp(
				async (app) => {
					const { workspace } = await openWorkspace(app, runtime);
					const status = () =>
						app.runs.getWorkspaceSnapshot(workspace.id).status;
					app.runs.start(workspace);
					await Bun.sleep(20);
					expect(status()).toBe("building");

					if (how === "stop") {
						app.runs.stopWorkspace(workspace.id);
					} else {
						const cookie = cookieFrom(
							await login(app, "coach", { role: "admin" }),
						);
						const action =
							how === "admin restart" ? "restart-code" : "stop-containers";
						const response = await app.fetch(
							new Request(
								`http://localhost/admin/workspaces/${workspace.id}/${action}`,
								{ method: "POST", headers: { cookie } },
							),
						);
						expect(response.status).toBe(200);
					}
					await waitFor(() => status() === "stopped");
				},
				{ runtimeProvider: runtime },
			);
		},
	);

	test("a run that never becomes ready fails with the reason", async () => {
		const runtime = new MockWorkspaceRuntimeProvider();
		runtime.ready = Promise.resolve(false);
		await withApp(
			async (app) => {
				const { workspace } = await openWorkspace(app, runtime);
				const messages: RunServerMessage[] = [];
				app.runs.connect(workspace, (message) => messages.push(message));
				app.runs.start(workspace);
				await waitFor(
					() => app.runs.getWorkspaceSnapshot(workspace.id).status === "failed",
				);
				expect(JSON.stringify(messages)).toContain("did not finish starting");
			},
			{ runtimeProvider: runtime },
		);
	});
});

describe("while a project is loading", () => {
	test("every way to start a run is refused", async () => {
		const runtime = new MockWorkspaceRuntimeProvider();
		await withApp(
			async (app) => {
				const { workspace, cookie } = await openWorkspace(app, runtime);
				const { promise, resolve } = Promise.withResolvers<boolean>();
				runtime.ready = promise;
				const load = app.imports.run(bundledLoad(workspace, []));

				for (const path of ["api/sim/run", "api/run"]) {
					const response = await app.fetch(
						new Request(`http://localhost/u/alice/${path}`, {
							method: "POST",
							headers: { cookie, "content-type": "application/json" },
							body: JSON.stringify({ action: "start" }),
						}),
					);
					expect(response.status).toBe(409);
					expect(await response.text()).toContain("still loading");
				}

				const sent: string[] = [];
				app.websocket.message(
					{
						data: { kind: "run", workspace },
						send: (message: string) => sent.push(message),
						close: () => {},
					} as never,
					JSON.stringify({ type: "start" }),
				);
				expect(sent.join()).toContain("still loading");
				expect(app.runs.getWorkspaceSnapshot(workspace.id).status).toBe("idle");

				resolve(true);
				await load;
			},
			{ runtimeProvider: runtime },
		);
	});

	test("the robot is stopped right before the old project is deleted", async () => {
		const runtime = new MockWorkspaceRuntimeProvider();
		await withApp(
			async (app) => {
				const { workspace } = await openWorkspace(app, runtime);
				await app.imports.run(bundledLoad(workspace, []));
				const commands = runtime.execCalls.map((c) => c.command.join(" "));
				const deletion = commands.findIndex((c) => c.includes("-delete"));
				expect(deletion).toBeGreaterThan(0);
				expect(commands[deletion - 1]).toBe("/usr/local/bin/stop-sim.sh");
			},
			{ runtimeProvider: runtime },
		);
	});
});
