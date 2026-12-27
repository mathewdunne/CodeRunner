import { mkdir, stat } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import type {
	AdminActionResponse,
	WorkspaceId,
} from "@frc-coderunner/contracts";
import { queryAuditLog, recordAuditEvent } from "../audit";
import { requireAdmin } from "../auth/middleware";
import { getLogger } from "../logging";
import type { RunManager } from "../runs";
import type { WorkspaceRuntimeProvider } from "../runtime";
import {
	getRefDetails,
	getServerUpdateStatus,
	type ServerUpdateDeps,
	ServerUpdateError,
	startServerUpdate,
} from "../server-update";
import type { AppStorage } from "../storage";
import { deleteUserAndWorkspace } from "../user-deletion";
import {
	createProjectArchive,
	directorySizeBytes,
	restoreProjectArchive,
} from "./archive-utils";
import { isInsideDirectory, webAssetResponse } from "./assets";
import { handleAdminClassroomRoute } from "./classroom-routes";
import { apiErrorResponse, jsonResponse, notFound } from "./responses";
import { adminStatusResponse, auditActor } from "./status";

const log = getLogger("admin");

export type AdminRouteContext = {
	storage: AppStorage;
	runs: RunManager;
	runtimeProvider: WorkspaceRuntimeProvider;
	closeWorkspaceSockets: (workspaceId: WorkspaceId) => void;
	disconnectSim: (workspaceId: WorkspaceId) => void;
	serverUpdate: ServerUpdateDeps;
};

export async function handleAdminRoute(
	ctx: AdminRouteContext,
	url: URL,
	request: Request,
): Promise<Response> {
	const { storage, runs, runtimeProvider } = ctx;
	const adminResult = await requireAdmin(storage, request);
	if (adminResult instanceof Response) {
		return adminResult;
	}
	log.debug("admin route", {
		method: request.method,
		path: url.pathname,
		actor: adminResult.user.id,
	});

	const classroomResponse = await handleAdminClassroomRoute(
		{
			storage,
			deleteUser: (userId) => deleteUserAndWorkspace(ctx, userId),
		},
		url,
		request,
		auditActor(adminResult),
	);
	if (classroomResponse) {
		return classroomResponse;
	}

	// Serve static assets for the admin SPA
	if (url.pathname.startsWith("/admin/assets/") && request.method === "GET") {
		return webAssetResponse(
			storage,
			`assets/${url.pathname.slice("/admin/assets/".length)}`,
		);
	}

	if (url.pathname === "/admin/status" && request.method === "GET") {
		return jsonResponse(adminStatusResponse(storage, runs));
	}

	if (url.pathname === "/admin/containers/stats" && request.method === "GET") {
		const workspacesById = new Map(
			storage
				.listAllWorkspacesWithLeases()
				.map((entry) => [entry.workspace.id, entry]),
		);
		const stats = await runtimeProvider.listRuntimes();
		return jsonResponse({
			ok: true,
			containers: stats.map((container) => {
				const entry = container.workspaceId
					? workspacesById.get(container.workspaceId as WorkspaceId)
					: undefined;
				const lease = entry?.lease ?? null;
				return {
					...container,
					workspaceSlug: entry?.workspace.slug ?? null,
					ports: {
						nt4: lease?.nt4_port ?? null,
						vscode: lease?.vscode_port ?? null,
						halsim: lease?.halsim_port ?? null,
					},
				};
			}),
		});
	}

	if (
		url.pathname === "/admin/workspaces/disk-usage" &&
		request.method === "GET"
	) {
		const entries = storage.listAllWorkspacesWithLeases();
		const usage = await Promise.all(
			entries.map(async (entry) => ({
				workspaceId: entry.workspace.id,
				workspaceSlug: entry.workspace.slug,
				projectPath: entry.workspace.project_path,
				bytes: await directorySizeBytes(entry.workspace.project_path),
			})),
		);
		return jsonResponse({ ok: true, workspaces: usage });
	}

	const adminWorkspaceMatch = /^\/admin\/workspaces\/([^/]+)\/(.+)$/.exec(
		url.pathname,
	);
	if (adminWorkspaceMatch && request.method === "POST") {
		const targetWorkspaceId = adminWorkspaceMatch[1] ?? "";
		const action = adminWorkspaceMatch[2] ?? "";
		const workspace = storage.findWorkspaceById(
			targetWorkspaceId as WorkspaceId,
		);
		if (!workspace) {
			return jsonResponse({ error: "Workspace not found." }, { status: 404 });
		}

		const actor = auditActor(adminResult);

		try {
			if (action === "restart-code") {
				// A run may still be waiting for the container this replaces.
				runs.stopWorkspace(workspace.id);
				await runtimeProvider.restartWorkspace(workspace.id);
				ctx.disconnectSim(workspace.id);
				recordAuditEvent(storage, {
					actor,
					action: "container.restart-code",
					target: { kind: "workspace", id: workspace.id },
				});
				return jsonResponse({
					ok: true,
					action: "restart-code",
					workspaceId: workspace.id,
					detail: "Code container restarted.",
				} satisfies AdminActionResponse);
			}

			if (action === "stop-containers") {
				runs.stopWorkspace(workspace.id);
				await runtimeProvider.stopWorkspace(workspace.id);
				ctx.disconnectSim(workspace.id);
				recordAuditEvent(storage, {
					actor,
					action: "container.stop",
					target: { kind: "workspace", id: workspace.id },
				});
				return jsonResponse({
					ok: true,
					action: "stop-containers",
					workspaceId: workspace.id,
					detail: "All containers stopped.",
				} satisfies AdminActionResponse);
			}

			if (action === "backup") {
				const projectDir = workspace.project_path;
				try {
					const s = await stat(projectDir);
					if (!s.isDirectory()) {
						return jsonResponse(
							{ error: "Project directory does not exist." },
							{ status: 404 },
						);
					}
				} catch {
					return jsonResponse(
						{ error: "Project directory does not exist." },
						{ status: 404 },
					);
				}
				const now = new Date();
				const pad = (n: number) => String(n).padStart(2, "0");
				const ts = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
				const backupRoot = resolve(storage.config.dataDir, "backups", ts);
				const workspaceBackupDir = resolve(backupRoot, workspace.id);
				const dest = resolve(workspaceBackupDir, "project.tar.gz");
				await mkdir(workspaceBackupDir, { recursive: true });
				await createProjectArchive(projectDir, dest);
				recordAuditEvent(storage, {
					actor,
					action: "workspace.backup",
					target: { kind: "workspace", id: workspace.id },
					metadata: { dest },
				});
				return jsonResponse({
					ok: true,
					action: "backup",
					workspaceId: workspace.id,
					detail: `Backed up to ${dest}`,
				} satisfies AdminActionResponse);
			}

			if (action === "restore") {
				let body: { path?: string };
				try {
					body = (await request.json()) as { path?: string };
				} catch {
					return jsonResponse(
						{ error: "Request body must be valid JSON." },
						{ status: 400 },
					);
				}
				if (typeof body.path !== "string" || body.path.trim().length === 0) {
					return jsonResponse(
						{ error: "Missing or empty 'path' in request body." },
						{ status: 400 },
					);
				}
				const backupsRoot = resolve(storage.config.dataDir, "backups");
				const sourcePath = resolve(body.path);
				if (!isInsideDirectory(backupsRoot, sourcePath)) {
					return jsonResponse(
						{ error: "Restore path must be under data/backups/." },
						{ status: 403 },
					);
				}
				try {
					const s = await stat(sourcePath);
					if (!s.isFile()) {
						return jsonResponse(
							{ error: "Restore source is not a file." },
							{ status: 404 },
						);
					}
				} catch {
					return jsonResponse(
						{ error: "Restore source not found." },
						{ status: 404 },
					);
				}
				const projectDir = workspace.project_path;
				await mkdir(dirname(projectDir), { recursive: true });
				await restoreProjectArchive(projectDir, sourcePath);
				recordAuditEvent(storage, {
					actor,
					action: "workspace.restore",
					target: { kind: "workspace", id: workspace.id },
					metadata: { source: sourcePath },
				});
				return jsonResponse({
					ok: true,
					action: "restore",
					workspaceId: workspace.id,
					detail: `Restored from ${sourcePath}`,
				} satisfies AdminActionResponse);
			}
		} catch (error) {
			return apiErrorResponse(error, `Admin action ${action} failed.`);
		}
	}

	// --- User management endpoints ---
	if (url.pathname === "/admin/users" && request.method === "GET") {
		const users = storage.db
			.query(
				`
        SELECT
          u.id, u.name, u.email, u.role, u.slug, u.classroomId, u.createdAt, u.updatedAt,
          w.id AS workspaceId, w.last_accessed_at AS lastSeenAt
        FROM user u
        LEFT JOIN workspaces w ON w.user_id = u.id
        ORDER BY u.name
      `,
			)
			.all() as Array<{
			id: string;
			name: string;
			email: string;
			role: string | null;
			slug: string | null;
			classroomId: string | null;
			createdAt: string;
			updatedAt: string;
			workspaceId: string | null;
			lastSeenAt: string | null;
		}>;
		return jsonResponse({ ok: true, users });
	}

	const userActionMatch = /^\/admin\/users\/([^/]+)\/(promote|demote)$/.exec(
		url.pathname,
	);
	if (userActionMatch && request.method === "POST") {
		const userId = userActionMatch[1] ?? "";
		const action = userActionMatch[2] as "promote" | "demote";
		const user = storage.db
			.query("SELECT id, name, email, role, classroomId FROM user WHERE id = ?")
			.get(userId) as {
			id: string;
			name: string;
			email: string;
			role: string | null;
			classroomId: string | null;
		} | null;
		if (!user) {
			return jsonResponse({ error: "User not found." }, { status: 404 });
		}
		// Anyone with the classroom code and a guest's name can sign in as that
		// guest, so guests are never admins (decision 043).
		if (action === "promote" && user.classroomId) {
			return jsonResponse(
				{ error: "Classroom guests cannot be admins." },
				{ status: 409 },
			);
		}
		const newRole = action === "promote" ? "admin" : "student";
		if (action === "demote" && user.role === "admin") {
			const adminCount = storage.db
				.query("SELECT COUNT(*) AS count FROM user WHERE role = 'admin'")
				.get() as { count: number };
			if (adminCount.count <= 1) {
				return jsonResponse(
					{ error: "Cannot demote the last admin user." },
					{ status: 409 },
				);
			}
		}
		storage.db
			.query("UPDATE user SET role = ?, updatedAt = ? WHERE id = ?")
			.run(newRole, new Date().toISOString(), userId);
		recordAuditEvent(storage, {
			actor: auditActor(adminResult),
			action: action === "promote" ? "user.promote" : "user.demote",
			target: { kind: "user", id: userId },
			metadata: { email: user.email, newRole },
		});
		return jsonResponse({ ok: true, userId, role: newRole });
	}

	const userDeleteMatch = /^\/admin\/users\/([^/]+)$/.exec(url.pathname);
	if (userDeleteMatch && request.method === "DELETE") {
		const userId = userDeleteMatch[1] ?? "";
		const user = storage.db
			.query("SELECT id, name, email, role FROM user WHERE id = ?")
			.get(userId) as {
			id: string;
			name: string;
			email: string;
			role: string | null;
		} | null;
		if (!user) {
			return jsonResponse({ error: "User not found." }, { status: 404 });
		}
		if (user.role === "admin") {
			const adminCount = storage.db
				.query("SELECT COUNT(*) AS count FROM user WHERE role = 'admin'")
				.get() as { count: number };
			if (adminCount.count <= 1) {
				return jsonResponse(
					{ error: "Cannot delete the last admin user." },
					{ status: 409 },
				);
			}
		}

		await deleteUserAndWorkspace(ctx, userId);

		recordAuditEvent(storage, {
			actor: auditActor(adminResult),
			action: "user.delete",
			target: { kind: "user", id: userId },
			metadata: { email: user.email },
		});

		return jsonResponse({ ok: true, userId });
	}

	// --- Allowlist endpoints ---
	if (url.pathname === "/admin/allowlist" && request.method === "GET") {
		const { getAllowlist } = await import("../auth/allowlist");
		return jsonResponse({ ok: true, ...getAllowlist() });
	}

	if (url.pathname === "/admin/allowlist" && request.method === "POST") {
		const { addAllowlistEntry } = await import("../auth/allowlist");
		let body: { kind?: string; value?: string };
		try {
			body = (await request.json()) as { kind?: string; value?: string };
		} catch {
			return jsonResponse({ error: "Invalid JSON body." }, { status: 400 });
		}
		if (body.kind !== "email" && body.kind !== "domain") {
			return jsonResponse(
				{ error: "kind must be 'email' or 'domain'." },
				{ status: 400 },
			);
		}
		if (typeof body.value !== "string" || !body.value.trim()) {
			return jsonResponse({ error: "value is required." }, { status: 400 });
		}
		const result = await addAllowlistEntry(body.kind, body.value);
		recordAuditEvent(storage, {
			actor: auditActor(adminResult),
			action: "allowlist.add",
			target: { kind: "allowlist", id: body.value },
			metadata: { kind: body.kind },
		});
		return jsonResponse({ ok: true, ...result });
	}

	const allowlistDeleteMatch = /^\/admin\/allowlist\/(.+)$/.exec(url.pathname);
	if (allowlistDeleteMatch && request.method === "DELETE") {
		const { removeAllowlistEntry, getAllowlist } = await import(
			"../auth/allowlist"
		);
		const value = decodeURIComponent(allowlistDeleteMatch[1] ?? "");
		const current = getAllowlist();
		const kind = current.emails.includes(value.toLowerCase())
			? "email"
			: "domain";
		await removeAllowlistEntry(kind, value);
		recordAuditEvent(storage, {
			actor: auditActor(adminResult),
			action: "allowlist.remove",
			target: { kind: "allowlist", id: value },
			metadata: { kind },
		});
		const updated = getAllowlist();
		return jsonResponse({ ok: true, ...updated });
	}

	// --- Allowlist reload ---
	if (url.pathname === "/admin/allowlist/reload" && request.method === "POST") {
		const { reloadAllowlist } = await import("../auth/allowlist");
		try {
			const result = await reloadAllowlist();
			return jsonResponse({ ok: true, ...result });
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			return jsonResponse({ ok: false, error: message }, { status: 400 });
		}
	}

	// --- Capacity cap runtime override ---
	if (
		url.pathname === "/admin/config/max-active-containers" &&
		request.method === "POST"
	) {
		let body: { value?: unknown };
		try {
			body = (await request.json()) as { value?: unknown };
		} catch {
			return jsonResponse({ error: "Invalid JSON body." }, { status: 400 });
		}
		const value = Number(body.value);
		if (!Number.isInteger(value) || value < 1) {
			return jsonResponse(
				{ error: "value must be a positive integer." },
				{ status: 400 },
			);
		}
		storage.setRuntimeConfig("max_active_containers", String(value));
		const actor = auditActor(adminResult);
		recordAuditEvent(storage, {
			actor,
			action: "config.max-active-containers",
			metadata: { value },
		});
		return jsonResponse({ ok: true, maxActiveContainers: value });
	}

	if (
		url.pathname === "/admin/config/max-active-containers" &&
		request.method === "GET"
	) {
		return jsonResponse({
			ok: true,
			maxActiveContainers: storage.getEffectiveMaxActiveContainers(),
			configDefault: storage.config.maxActiveContainers,
		});
	}

	// --- Server self-update (decision 052) ---
	if (url.pathname === "/admin/server-update" && request.method === "GET") {
		return jsonResponse(
			await getServerUpdateStatus(ctx.serverUpdate, {
				refresh: url.searchParams.get("refresh") === "1",
			}),
		);
	}

	if (url.pathname === "/admin/server-update/ref" && request.method === "GET") {
		try {
			return jsonResponse(
				await getRefDetails(ctx.serverUpdate, {
					kind: url.searchParams.get("kind"),
					ref: url.searchParams.get("ref"),
				}),
			);
		} catch (error) {
			if (error instanceof ServerUpdateError) {
				return jsonResponse({ error: error.message }, { status: error.status });
			}
			return apiErrorResponse(error, "Couldn't load version details.");
		}
	}

	if (url.pathname === "/admin/server-update" && request.method === "POST") {
		let body: unknown;
		try {
			body = await request.json();
		} catch {
			return jsonResponse({ error: "Invalid JSON body." }, { status: 400 });
		}
		try {
			const result = await startServerUpdate(
				ctx.serverUpdate,
				body,
				adminResult.user.email,
			);
			recordAuditEvent(storage, {
				actor: auditActor(adminResult),
				action: "server.update",
				target: { kind: "server", id: result.jobId },
				metadata: { kind: result.kind, ref: result.ref, image: result.image },
			});
			return jsonResponse(result, { status: 202 });
		} catch (error) {
			if (error instanceof ServerUpdateError) {
				return jsonResponse({ error: error.message }, { status: error.status });
			}
			return apiErrorResponse(error, "Server update failed to start.");
		}
	}

	// --- Audit log ---
	if (url.pathname === "/admin/audit-log" && request.method === "GET") {
		const limit = Number(url.searchParams.get("limit") ?? "100");
		const before = url.searchParams.get("before")
			? Number(url.searchParams.get("before"))
			: undefined;
		const actorEmail = url.searchParams.get("actor") ?? undefined;
		const actionPrefix = url.searchParams.get("action") ?? undefined;
		const days = url.searchParams.get("days")
			? Number(url.searchParams.get("days"))
			: undefined;
		const sinceMs = days ? Date.now() - days * 86_400_000 : undefined;
		const entries = queryAuditLog(storage, {
			limit,
			before,
			actorEmail,
			actionPrefix,
			sinceMs,
		});
		return jsonResponse({ ok: true, entries });
	}

	return notFound();
}
