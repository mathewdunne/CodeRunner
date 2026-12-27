import { hostname as osHostname } from "node:os";
import type {
	AuthProvidersResponse,
	WorkspaceId,
} from "@frc-coderunner/contracts";
import { handleAdminRoute } from "./app/admin-routes";
import {
	handleUploadAsset,
	pathplannerResponse,
	scopeResponse,
	userAssetsPath,
	webAssetResponse,
	webShellResponse,
} from "./app/assets";
import { handleClassroomJoin } from "./app/classroom-routes";
import { jsonResponse, notFound, redirect } from "./app/responses";
import { openApiResponse } from "./app/status";
import type {
	AppSocket,
	BunUpgradeServer,
	ControlApp,
	ControlAppOptions,
} from "./app/types";
import { createWebSocketHandlers } from "./app/websocket";
import { handleWorkspaceRoute } from "./app/workspace-routes";
import { runWithAuthRequest } from "./auth/auth0-role";
import { getDemoSessionResponseBody, seedDemoUser } from "./auth/demo";
import { getSessionFromRequest, requireAdmin } from "./auth/middleware";
import { getEnabledAuthProviders } from "./auth/providers";
import { createCatalogSource } from "./catalog";
import { ClassroomSweeper } from "./classroom-sweeper";
import { FailedAttemptLimiter } from "./classrooms";
import { LocalDockerRuntimeProvider } from "./containers";
import { defaultDockerRunner } from "./containers/docker-client";
import { GamepadSessions } from "./gamepad";
import { pruneIdleGradleCaches } from "./gradle-cache-prune";
import { HalSimBridge } from "./halsim";
import { IdleManager } from "./idle";
import { ImportManager } from "./imports";
import { getLogger } from "./logging";
import {
	httpRequestDuration,
	httpRequestsInFlight,
	idleSweepStopsTotal,
	renderMetrics,
	statusClass,
	templateRoute,
} from "./metrics";
import { DockerStatsPoller } from "./metrics-collector";
import { Nt4AutoChooserBridge } from "./nt4-auto";
import { RunManager } from "./runs";
import type { ServerUpdateDeps } from "./server-update";
import { createStorage } from "./storage";
import { deleteUserAndWorkspace } from "./user-deletion";

const bootLog = getLogger("boot");
const httpLog = getLogger("http");
const idleLog = getLogger("idle");

// Frontend polls these every ~1s; logging each response would drown out useful events.
const NOISY_WORKSPACE_PATH =
	/^\/u\/[^/]+\/(sim\/alive|api\/sim\/(status|auto-choosers))$/u;

function constantTimeEqual(a: string, b: string): boolean {
	if (a.length !== b.length) return false;
	let mismatch = 0;
	for (let i = 0; i < a.length; i += 1) {
		mismatch |= a.charCodeAt(i) ^ b.charCodeAt(i);
	}
	return mismatch === 0;
}

async function authorizeMetrics(
	storage: Awaited<ReturnType<typeof createStorage>>,
	request: Request,
): Promise<Response | null> {
	const token =
		(typeof Bun !== "undefined"
			? Bun.env.METRICS_TOKEN
			: process.env.METRICS_TOKEN) ?? "";
	if (token) {
		const header = request.headers.get("authorization") ?? "";
		const match = /^Bearer\s+(.+)$/u.exec(header);
		if (match && constantTimeEqual(match[1] ?? "", token)) {
			return null;
		}
		return new Response("Unauthorized", { status: 401 });
	}
	const adminResult = await requireAdmin(storage, request);
	if (adminResult instanceof Response) {
		return adminResult;
	}
	return null;
}

function applySecurityHeaders(response: Response): Response {
	const headers = response.headers;
	if (!headers.has("x-content-type-options")) {
		headers.set("x-content-type-options", "nosniff");
	}
	if (!headers.has("x-frame-options")) {
		// SAMEORIGIN, not DENY: the IDE shell iframes its own same-origin editor
		// and AdvantageScope surfaces.
		headers.set("x-frame-options", "SAMEORIGIN");
	}
	if (!headers.has("referrer-policy")) {
		headers.set("referrer-policy", "strict-origin-when-cross-origin");
	}
	if (!headers.has("strict-transport-security")) {
		headers.set(
			"strict-transport-security",
			"max-age=31536000; includeSubDomains",
		);
	}
	return response;
}

export { stripHopByHopHeaders } from "./app/proxy";
export type {
	AppSocket,
	BunUpgradeServer,
	ControlApp,
	ControlAppOptions,
} from "./app/types";

export async function createApp(
	configInput: ControlAppOptions = {},
): Promise<ControlApp> {
	const {
		runtimeProvider: configuredRuntimeProvider,
		dockerRunner,
		portAvailable,
		blockDevices,
		editorFetch,
		upstreamFetch: configuredUpstreamFetch,
		serverUpdateFetch,
		runCommandFactory,
		halsimWebSocketFactory,
		nt4AutoWebSocketFactory,
		...storageConfig
	} = configInput;
	const upstreamFetch = configuredUpstreamFetch ?? globalThis.fetch;
	const storage = await createStorage(storageConfig);
	if (storage.config.demo) {
		await seedDemoUser(storage);
		bootLog.info("demo user seeded", { slug: "demo" });
	}
	const runtimeProvider =
		configuredRuntimeProvider ??
		new LocalDockerRuntimeProvider(storage, {
			dockerRunner,
			portAvailable,
			blockDevices,
			editorFetch,
		});
	const containers = runtimeProvider as LocalDockerRuntimeProvider;
	if (!configuredRuntimeProvider) {
		containers.pinCodeImageId();
	}
	const halsim = new HalSimBridge(
		halsimWebSocketFactory ? { webSocketFactory: halsimWebSocketFactory } : {},
	);
	const gamepad = new GamepadSessions(halsim);
	const nt4Auto = new Nt4AutoChooserBridge(
		nt4AutoWebSocketFactory
			? { webSocketFactory: nt4AutoWebSocketFactory }
			: {},
	);
	const runs = new RunManager(storage, runtimeProvider, {
		commandFactory: runCommandFactory,
	});
	const orphanedRuns = runs.reconcileOrphanedRuns();
	if (orphanedRuns > 0) {
		bootLog.info("reconciled orphaned simulation runs", {
			count: orphanedRuns,
		});
	} else {
		bootLog.debug("no orphaned runs to reconcile");
	}

	const imports = new ImportManager(storage, runtimeProvider);
	const catalogSource = createCatalogSource(storage.config);
	const idle = new IdleManager({
		storage,
		runtimeProvider,
		onStop: (workspaceId) => {
			halsim.disconnect(workspaceId);
			nt4Auto.disconnect(workspaceId);
			gamepad.reset(workspaceId);
			idleSweepStopsTotal.inc();
			idleLog.info("idle sweep stopped workspace", { workspaceId });
		},
	});
	idle.start();
	// Fire-and-forget: frees the Gradle caches of long-idle workspaces without
	// delaying boot (decision 049). Demo mode keeps caches in named volumes.
	const pruneDays = storage.config.gradleCachePruneDays;
	if (!configuredRuntimeProvider && !storage.config.demo && pruneDays > 0) {
		pruneIdleGradleCaches({
			dataDir: storage.config.dataDir,
			days: pruneDays,
			lastAccessedAt: (id) =>
				storage.findWorkspaceById(id as WorkspaceId)?.last_accessed_at ?? null,
			isRunning: (id) => containers.isCodeContainerRunning(id as WorkspaceId),
		})
			.then(({ pruned }) =>
				bootLog.info("pruned idle Gradle caches", {
					cutoffDays: pruneDays,
					count: pruned.length,
					workspaceIds: pruned,
				}),
			)
			.catch((err) => bootLog.warn("Gradle cache prune failed", { err }));
	}
	const dockerStatsPoller = new DockerStatsPoller({ containers });
	dockerStatsPoller.start();

	const websocket = createWebSocketHandlers({
		storage,
		runtimeProvider,
		runs,
		halsim,
		nt4Auto,
		gamepad,
		imports,
		catalogSource,
	});

	/** Drop the live bridges to a workspace's robot. */
	function disconnectSim(workspaceId: WorkspaceId): void {
		halsim.disconnect(workspaceId);
		nt4Auto.disconnect(workspaceId);
		gamepad.reset(workspaceId);
	}

	/**
	 * Stop a workspace's run and container, close its sockets, and drop its
	 * live bridges. Files are kept. Callers end the session first.
	 */
	async function stopWorkspace(workspaceId: WorkspaceId): Promise<void> {
		websocket.closeWorkspaceSockets(workspaceId);
		runs.stopWorkspace(workspaceId);
		await runtimeProvider.stopWorkspace(workspaceId);
		disconnectSim(workspaceId);
	}
	const classroomJoinCtx = {
		storage,
		limiter: new FailedAttemptLimiter(),
		stopWorkspace,
	};

	const serverUpdate: ServerUpdateDeps = {
		config: storage.config,
		dockerRunner: dockerRunner ?? defaultDockerRunner,
		fetch: serverUpdateFetch,
		// Running workspace containers with recent activity: the students an
		// update would interrupt. Mirrors the admin dashboard's idle cutoff.
		activity: () => {
			const cutoff = Date.now() - storage.config.idleStopMinutes * 60_000;
			const activeWorkspaces = storage
				.listAllWorkspacesWithLeases()
				.filter(
					(entry) =>
						entry.lease?.code_state === "running" &&
						Date.parse(entry.workspace.last_accessed_at) >= cutoff,
				).length;
			return { activeWorkspaces, activeBuilds: runs.activeBuildCount() };
		},
		// Compose sets the container hostname to its short ID, so this names
		// the running control container for `docker inspect` and the updater.
		selfContainerId:
			Bun.env.CODERUNNER_CONTROL_CONTAINER?.trim() || osHostname(),
	};
	const adminCtx = {
		storage,
		runs,
		runtimeProvider,
		closeWorkspaceSockets: websocket.closeWorkspaceSockets,
		disconnectSim,
		serverUpdate,
	};
	const classroomSweeper = new ClassroomSweeper({
		storage,
		deleteUser: (userId) => deleteUserAndWorkspace(adminCtx, userId),
	});
	classroomSweeper.start();
	const workspaceCtx = {
		storage,
		runs,
		imports,
		runtimeProvider,
		halsim,
		gamepad,
		nt4Auto,
		catalogSource,
		upstreamFetch,
		stopWorkspace,
	};

	async function fetch(
		request: Request,
		server?: BunUpgradeServer,
	): Promise<Response> {
		const url = new URL(request.url);
		const start = performance.now();
		const route = templateRoute(url.pathname);
		// Preview file URLs contain a bearer capability and a private project path.
		// Keep both out of logs; the templated route is enough to identify traffic.
		const loggedPath =
			route === "/u/:slug/api/preview/files/*" ? route : url.pathname;
		httpRequestsInFlight.inc();
		let response: Response;
		let observedStatus: number;
		try {
			response = applySecurityHeaders(await dispatch(request, server, url));
			observedStatus = response.status;
		} catch (err) {
			httpRequestsInFlight.dec();
			httpRequestDuration.observe(
				{ method: request.method, route, status_class: "5xx" },
				(performance.now() - start) / 1000,
			);
			httpLog.error("unhandled error in request dispatcher", {
				method: request.method,
				path: loggedPath,
				err: err instanceof Error ? err : new Error(String(err)),
			});
			throw err;
		}
		httpRequestsInFlight.dec();
		const durationSec = (performance.now() - start) / 1000;
		httpRequestDuration.observe(
			{
				method: request.method,
				route,
				status_class: statusClass(observedStatus),
			},
			durationSec,
		);
		const durationMs = Math.round(durationSec * 1000);
		const isNoisy =
			url.pathname === "/healthz" ||
			url.pathname.startsWith("/scope/") ||
			url.pathname.startsWith("/pathplanner/") ||
			url.pathname.startsWith("/assets/") ||
			url.pathname === "/coderunner-icon.png" ||
			url.pathname === "/favicon.ico" ||
			NOISY_WORKSPACE_PATH.test(url.pathname);
		const fields = {
			method: request.method,
			path: loggedPath,
			status: response.status,
			durationMs,
		};
		if (isNoisy) {
			httpLog.trace("http", fields);
		} else if (response.status >= 500) {
			httpLog.error("http", fields);
		} else if (response.status >= 400) {
			httpLog.warn("http", fields);
		} else {
			httpLog.debug("http", fields);
		}
		return response;
	}

	async function dispatch(
		request: Request,
		server: BunUpgradeServer | undefined,
		url: URL,
	): Promise<Response> {
		if (url.pathname === "/healthz") {
			return Response.json({ ok: true, service: "control", version: "v2-3" });
		}

		if (url.pathname === "/api/openapi.json" && request.method === "GET") {
			return openApiResponse();
		}

		if (url.pathname === "/metrics" && request.method === "GET") {
			const authError = await authorizeMetrics(storage, request);
			if (authError) return authError;
			const { body, contentType } = await renderMetrics();
			return new Response(body, {
				status: 200,
				headers: {
					"content-type": contentType,
					"cache-control": "no-store",
				},
			});
		}

		// --- AdvantageScope Lite: upload asset (POST, authenticated) ---
		if (url.pathname === "/scope/uploadAsset" && request.method === "POST") {
			return handleUploadAsset(storage, request);
		}

		if (
			(url.pathname === "/scope" || url.pathname.startsWith("/scope/")) &&
			request.method === "GET"
		) {
			// Resolve user assets dir from session (best-effort; unauthenticated users get bundled only)
			let scopeUserAssetsDir: string | undefined;
			const session = await getSessionFromRequest(storage, request);
			if (session) {
				const workspace = storage.findWorkspaceByUserId(session.user.id);
				if (workspace) {
					scopeUserAssetsDir = userAssetsPath(workspace);
				}
			}
			return scopeResponse(storage, url.pathname, scopeUserAssetsDir);
		}

		if (
			(url.pathname === "/pathplanner" ||
				url.pathname.startsWith("/pathplanner/")) &&
			request.method === "GET"
		) {
			return pathplannerResponse(storage, url.pathname);
		}

		if (url.pathname === "/api/auth/providers" && request.method === "GET") {
			return jsonResponse({
				providers: getEnabledAuthProviders(storage.config),
			} satisfies AuthProvidersResponse);
		}

		if (
			url.pathname === "/api/auth/classroom/join" &&
			request.method === "POST"
		) {
			return handleClassroomJoin(classroomJoinCtx, request, server);
		}

		// --- Better Auth API routes ---
		if (url.pathname.startsWith("/api/auth/")) {
			if (storage.config.demo && url.pathname === "/api/auth/get-session") {
				return jsonResponse(getDemoSessionResponseBody());
			}
			// Better Auth alone would still report a guest of an ended classroom
			// (or one who left) as signed in; answer the way it does for no session.
			if (
				url.pathname === "/api/auth/get-session" &&
				request.method === "GET" &&
				!(await getSessionFromRequest(storage, request))
			) {
				return jsonResponse(null);
			}
			return runWithAuthRequest(() => storage.auth.handler(request));
		}

		if (url.pathname === "/" && request.method === "GET") {
			const session = await getSessionFromRequest(storage, request);
			if (session) {
				const workspace = storage.findWorkspaceByUserId(session.user.id);
				if (workspace) {
					return redirect(`/u/${workspace.slug}/`);
				}
			}
			return webShellResponse(storage);
		}

		if (
			(url.pathname === "/login" || url.pathname === "/join") &&
			request.method === "GET"
		) {
			return webShellResponse(storage);
		}

		// Serve the favicon from the site root for pages outside the /u/:slug/ scope
		// and for browsers that fall back to requesting /favicon.ico automatically.
		if (
			(url.pathname === "/coderunner-icon.png" ||
				url.pathname === "/favicon.ico") &&
			request.method === "GET"
		) {
			return webAssetResponse(storage, "coderunner-icon.png");
		}

		// Serve Vite-processed assets for pages outside /u/:slug/ (e.g. /login)
		if (url.pathname.startsWith("/assets/") && request.method === "GET") {
			return webAssetResponse(storage, url.pathname.slice(1));
		}

		// --- Default-deny: everything below requires a session (or admin token). ---
		// Public routes (healthz, scope, /pathplanner, /api/auth/providers, other api/auth routes, /, /login, /join,
		// /coderunner-icon.png, /assets/*) are handled above.
		// If we reach here without matching a gated route, we return 404.

		// --- Admin / operator routes ---
		if (url.pathname === "/admin") {
			const adminResult = await requireAdmin(storage, request);
			if (adminResult instanceof Response) {
				return adminResult;
			}
			return redirect("/admin/", { status: 308 });
		}

		if (url.pathname === "/admin/") {
			const adminResult = await requireAdmin(storage, request);
			if (adminResult instanceof Response) {
				return adminResult;
			}
			if (request.method === "GET") {
				return webShellResponse(storage);
			}
		}

		if (url.pathname.startsWith("/admin/")) {
			return handleAdminRoute(adminCtx, url, request);
		}

		const workspaceResponse = await handleWorkspaceRoute(
			workspaceCtx,
			url,
			request,
			server,
		);
		if (workspaceResponse) {
			return workspaceResponse;
		}

		return notFound();
	}

	return {
		fetch,
		websocket: websocket as {
			closeWorkspaceSockets(workspaceId: WorkspaceId): void;
			open(ws: AppSocket): void;
			message(ws: AppSocket, message: string | ArrayBuffer | Uint8Array): void;
			close(ws: AppSocket): void;
		},
		storage,
		runtime: runtimeProvider,
		containers,
		halsim,
		gamepad,
		nt4Auto,
		runs,
		imports,
		idle,
		close() {
			bootLog.info("shutting down");
			websocket.stopSnapshotPushes();
			idle.stop();
			classroomSweeper.stop();
			dockerStatsPoller.stop();
			halsim.close();
			nt4Auto.close();
			storage.close();
			bootLog.info("shutdown complete");
		},
	};
}
