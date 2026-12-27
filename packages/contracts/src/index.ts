import { z } from "zod";

/**
 * Set on a 503 from the editor proxy when the editor is still coming up rather
 * than broken, so the shell can show "starting" instead of an error.
 */
export const EDITOR_STATE_HEADER = "x-coderunner-editor-state";

export const ROUTE_SLUG_PATTERN = /^[a-zA-Z0-9_-]{1,40}$/;
export const WORKSPACE_ID_PATTERN = /^ws_[a-f0-9]{32}$/;
// Better Auth's default user/session IDs are URL-safe alphanumeric strings;
// keep the bound loose enough to absorb a future generator change.
export const BETTERAUTH_ID_PATTERN = /^[A-Za-z0-9_-]{16,64}$/;

export const workspaceSlugSchema = z.string().regex(ROUTE_SLUG_PATTERN);
export const userIdSchema = z.string().regex(BETTERAUTH_ID_PATTERN);
export const workspaceIdSchema = z.string().regex(WORKSPACE_ID_PATTERN);

export const displayNameSchema = z
	.string()
	.trim()
	.min(1, "Display name is required.")
	.max(80, "Display name must be 80 characters or fewer.");

export const workspaceRouteSchema = z.object({
	workspaceSlug: workspaceSlugSchema,
});

export function isWorkspaceSlug(value: string): boolean {
	return workspaceSlugSchema.safeParse(value).success;
}

export type WorkspaceRoute = z.infer<typeof workspaceRouteSchema>;
export type UserId = z.infer<typeof userIdSchema>;
export type WorkspaceId = z.infer<typeof workspaceIdSchema>;
export type WorkspaceSlug = z.infer<typeof workspaceSlugSchema>;

export const heartbeatRequestSchema = z.object({
	closing: z.boolean().optional(),
});

export const lessonModuleKindSchema = z.enum(["plain-java", "robot"]);

export const sessionResponseSchema = z.object({
	user: z.object({
		id: userIdSchema,
		displayName: z.string(),
		email: z.string(),
		avatarUrl: z.string().url().nullable(),
		slug: workspaceSlugSchema,
		role: z.enum(["student", "admin"]),
		/** Present for classroom guests (decision 043). */
		guest: z.object({ classroomEndsAt: z.string() }).optional(),
	}),
	workspace: z.object({
		id: workspaceIdSchema,
		slug: workspaceSlugSchema,
		currentModule: z.string().nullable(),
		currentModuleKind: lessonModuleKindSchema.nullable(),
		projectEmpty: z.boolean(),
	}),
	demo: z.boolean().optional(),
});

export const authProviderSchema = z.enum(["github", "google", "auth0"]);

export const authProvidersResponseSchema = z.object({
	providers: z.array(authProviderSchema),
});

export const CLASSROOM_CODE_PATTERN = /^\d{6}$/u;

export const classroomJoinRequestSchema = z.object({
	code: z.string().regex(CLASSROOM_CODE_PATTERN),
	// Full name rules live in the control plane (normalizeDisplayName); this is
	// only a size guard.
	name: z.string().max(200),
	confirmExisting: z.boolean().optional(),
});

export const classroomJoinErrorSchema = z.object({
	code: z.string(),
	message: z.string(),
	displayName: z.string().optional(),
});

export type ClassroomJoinRequest = z.infer<typeof classroomJoinRequestSchema>;
export type ClassroomJoinError = z.infer<typeof classroomJoinErrorSchema>;

export const heartbeatResponseSchema = z.object({
	ok: z.literal(true),
	closing: z.boolean(),
});

export const containerStateSchema = z.enum([
	"missing",
	"starting",
	"running",
	"stopped",
	"error",
]);

export const containersStatusResponseSchema = z.object({
	workspace: z.object({
		id: workspaceIdSchema,
		slug: workspaceSlugSchema,
	}),
	code: z.object({
		role: z.literal("code"),
		state: containerStateSchema,
		image: z.string().min(1),
		containerName: z.string().min(1).nullable(),
		simPortAllocated: z.boolean(),
		vscodePortAllocated: z.boolean(),
		halsimPortAllocated: z.boolean(),
		lastUsedAt: z.string().nullable(),
		error: z.string().nullable(),
	}),
});

export const runClientMessageSchema = z.discriminatedUnion("type", [
	z.object({ type: z.literal("start") }),
	z.object({ type: z.literal("stop") }),
	z.object({ type: z.literal("ping") }),
]);

export const simRunStatusSchema = z.enum([
	"idle",
	"building",
	"running",
	"stopping",
	"failed",
	"stopped",
	"error",
]);
export const simRunCommandSchema = z.enum(["start", "stop", "restart"]);
export const simRunModeSchema = z.enum(["run", "debug", "build"]);
export const dsModeSchema = z.enum(["auto", "teleop", "utility"]);
/** WPILib op mode IDs are 64-bit, too big for a JS number. */
export const opModeIdSchema = z.string().regex(/^-?\d{1,19}$/u);
export const opModeSchema = z.object({
	id: opModeIdSchema,
	name: z.string(),
	group: z.string(),
	description: z.string(),
	mode: dsModeSchema,
});
/** Why the robot can't be enabled in the current mode. */
export const enableBlockedReasonSchema = z.enum([
	"select-op-mode",
	"no-op-modes",
]);
export const allianceStationSchema = z.enum([
	"red1",
	"red2",
	"red3",
	"blue1",
	"blue2",
	"blue3",
]);
export const bridgeConnectionSchema = z.enum([
	"connected",
	"reconnecting",
	"disconnected",
]);

export const simRunCommandRequestSchema = z.object({
	action: simRunCommandSchema,
	mode: simRunModeSchema.optional(),
});

export const driverStationPatchSchema = z
	.object({
		enabled: z.boolean().optional(),
		mode: dsModeSchema.optional(),
		opModeId: opModeIdSchema.optional(),
		eStopped: z.boolean().optional(),
		alliance: allianceStationSchema.optional(),
	})
	.refine((value) => Object.keys(value).length > 0, {
		message: "At least one Driver Station field is required.",
	});

export const autoChooserSchema = z.object({
	key: z.string().min(1),
	displayKey: z.string().min(1),
	options: z.array(z.string()),
	default: z.string().nullable(),
	active: z.string().nullable(),
	selected: z.string().nullable(),
});

export const autoChoosersResponseSchema = z.object({
	ok: z.literal(true),
	nt4: z.object({
		connection: bridgeConnectionSchema,
		connected: z.boolean(),
		stale: z.boolean(),
		lastMessageAt: z.string().nullable(),
		error: z.string().nullable(),
	}),
	choosers: z.array(autoChooserSchema),
});

export const autoChooserPatchSchema = z.object({
	key: z.string().min(1),
	selected: z.string().min(1),
});

export const simStatusResponseSchema = z.object({
	ok: z.literal(true),
	workspace: z.object({
		id: workspaceIdSchema,
		slug: workspaceSlugSchema,
	}),
	container: z.object({
		state: containerStateSchema,
	}),
	run: z.object({
		status: simRunStatusSchema,
		runId: z.string().min(1).nullable(),
	}),
	halsim: z.object({
		connection: bridgeConnectionSchema,
		connected: z.boolean(),
		stale: z.boolean(),
		lastMessageAt: z.string().nullable(),
		error: z.string().nullable(),
	}),
	driverStation: z.object({
		enabled: z.boolean(),
		mode: dsModeSchema,
		/** Every op mode the robot offers; empty for robots that don't use them. */
		opModes: z.array(opModeSchema),
		/** The op mode picked for the current mode. */
		opModeId: opModeIdSchema.nullable(),
		eStopped: z.boolean(),
		alliance: allianceStationSchema,
	}),
	comms: z.object({
		canEnable: z.boolean(),
		enableBlockedReason: enableBlockedReasonSchema.nullable(),
	}),
	joysticks: z.object({
		status: z.enum(["unknown", "connected", "disconnected"]),
		port: z.number().int().min(0).max(5).nullable(),
		label: z.string().nullable(),
		lastInputAt: z.string().nullable(),
	}),
});

export const runServerMessageSchema = z.discriminatedUnion("type", [
	z.object({
		type: z.literal("hello"),
		runId: z.string().min(1),
	}),
	z.object({
		type: z.literal("status"),
		status: z.enum(["stopping", "building", "running", "failed", "stopped"]),
	}),
	z.object({
		type: z.literal("log"),
		stream: z.enum(["stdout", "stderr", "sim"]),
		line: z.string(),
	}),
	z.object({
		type: z.literal("exit"),
		code: z.number().int().nullable(),
		signal: z.string().nullable(),
	}),
	z.object({
		type: z.literal("error"),
		message: z.string(),
	}),
	// Pushed on connect and whenever the snapshot changes, replacing the old
	// 1 s HTTP polls of /api/sim/status and /api/sim/auto-choosers (each poll
	// is a billed request through the Cloudflare proxy; WS frames are not).
	// null means the snapshot could not be read.
	z.object({
		type: z.literal("sim-status"),
		status: simStatusResponseSchema.nullable(),
	}),
	z.object({
		type: z.literal("auto-choosers"),
		status: autoChoosersResponseSchema.nullable(),
	}),
]);

// --- Gamepad WebSocket messages ---

export const gamepadStateSchema = z.object({
	axes: z.array(z.number().min(-1.1).max(1.1)).max(8),
	buttons: z.array(z.boolean()).max(32),
	/** WPILib 2027 POV directions: up 1, right 2, down 4, left 8, 0 centered. */
	povs: z.array(z.number().int().min(0).max(15)).max(2),
});

export const gamepadClientMessageSchema = z.discriminatedUnion("type", [
	z.object({
		type: z.literal("select"),
		id: z.string().min(1).max(256),
		label: z.string().min(1).max(256),
	}),
	z.object({
		type: z.literal("state"),
		seq: z.number().int().min(0),
		state: gamepadStateSchema,
	}),
	z.object({
		type: z.literal("release"),
	}),
]);

export const gamepadServerMessageSchema = z.discriminatedUnion("type", [
	z.object({ type: z.literal("hello") }),
	z.object({ type: z.literal("halsim-disconnected") }),
	z.object({ type: z.literal("error"), message: z.string() }),
]);

export type GamepadState = z.infer<typeof gamepadStateSchema>;
export type GamepadClientMessage = z.infer<typeof gamepadClientMessageSchema>;
export type GamepadServerMessage = z.infer<typeof gamepadServerMessageSchema>;

export const simRunCommandResponseSchema = z.object({
	ok: z.literal(true),
	action: simRunCommandSchema,
	runId: z.string().min(1).nullable(),
	status: simRunStatusSchema,
});

export type HeartbeatRequest = z.infer<typeof heartbeatRequestSchema>;
export type SessionResponse = z.infer<typeof sessionResponseSchema>;
export type AuthProvider = z.infer<typeof authProviderSchema>;
export type AuthProvidersResponse = z.infer<typeof authProvidersResponseSchema>;
export type HeartbeatResponse = z.infer<typeof heartbeatResponseSchema>;
export type ContainerRole = "sim" | "code" | "halsim";
export type ContainerState = z.infer<typeof containerStateSchema>;
export type ContainersStatusResponse = z.infer<
	typeof containersStatusResponseSchema
>;
export type RunClientMessage = z.infer<typeof runClientMessageSchema>;
export type RunServerMessage = z.infer<typeof runServerMessageSchema>;
export type SimRunStatus = z.infer<typeof simRunStatusSchema>;
export type SimRunCommand = z.infer<typeof simRunCommandSchema>;
export type SimRunMode = z.infer<typeof simRunModeSchema>;
export type DsMode = z.infer<typeof dsModeSchema>;
export type OpMode = z.infer<typeof opModeSchema>;
export type EnableBlockedReason = z.infer<typeof enableBlockedReasonSchema>;
export type AllianceStation = z.infer<typeof allianceStationSchema>;
export type BridgeConnection = z.infer<typeof bridgeConnectionSchema>;
export type SimRunCommandRequest = z.infer<typeof simRunCommandRequestSchema>;
export type DriverStationPatch = z.infer<typeof driverStationPatchSchema>;
export type AutoChooser = z.infer<typeof autoChooserSchema>;
export type AutoChoosersResponse = z.infer<typeof autoChoosersResponseSchema>;
export type AutoChooserPatch = z.infer<typeof autoChooserPatchSchema>;
export type SimStatusResponse = z.infer<typeof simStatusResponseSchema>;
export type SimRunCommandResponse = z.infer<typeof simRunCommandResponseSchema>;

// --- Admin / operator schemas ---

export const adminWorkspaceStatusSchema = z.object({
	workspace: z.object({
		id: workspaceIdSchema,
		slug: workspaceSlugSchema,
		lastAccessedAt: z.string(),
	}),
	user: z.object({
		displayName: z.string(),
		email: z.string(),
		role: z.enum(["student", "admin"]),
		slug: workspaceSlugSchema,
		lastSeenAt: z.string(),
	}),
	code: z.object({
		state: containerStateSchema,
		containerName: z.string().nullable(),
		simPort: z.number().int().nullable(),
		vscodePort: z.number().int().nullable(),
		halsimPort: z.number().int().nullable(),
	}),
	idle: z.boolean(),
	lastActivity: z.string(),
});

export const adminStatusResponseSchema = z.object({
	ok: z.literal(true),
	workspaces: z.array(adminWorkspaceStatusSchema),
	idleStopMinutes: z.number().int().min(1),
	activeBuilds: z.number().int().min(0),
	maxActiveContainers: z.number().int().min(1).optional(),
});

export const adminActionResponseSchema = z.object({
	ok: z.literal(true),
	action: z.string(),
	workspaceId: workspaceIdSchema,
	detail: z.string().optional(),
});

export type AdminWorkspaceStatus = z.infer<typeof adminWorkspaceStatusSchema>;
export type AdminStatusResponse = z.infer<typeof adminStatusResponseSchema>;
export type AdminActionResponse = z.infer<typeof adminActionResponseSchema>;

// --- Import schemas ---

export const importRequestSchema = z.object({
	url: z.string().min(1, "URL is required."),
});

export const importResponseSchema = z.object({
	ok: z.literal(true),
	cloneUrl: z.string().min(1),
});

export const importServerMessageSchema = z.discriminatedUnion("type", [
	z.object({
		type: z.literal("hello"),
		importId: z.string().min(1),
	}),
	z.object({
		type: z.literal("progress"),
		stage: z.string(),
		detail: z.string().optional(),
	}),
	z.object({
		type: z.literal("log"),
		line: z.string(),
	}),
	z.object({
		type: z.literal("done"),
		success: z.boolean(),
		message: z.string(),
	}),
	z.object({
		type: z.literal("error"),
		message: z.string(),
	}),
]);

export type ImportRequest = z.infer<typeof importRequestSchema>;
export type ImportResponse = z.infer<typeof importResponseSchema>;
export type ImportServerMessage = z.infer<typeof importServerMessageSchema>;

// --- Lesson catalog schemas ---

export const lessonModuleSubdirSchema = z
	.string()
	.min(1)
	.max(200)
	.regex(
		/^[A-Za-z0-9][A-Za-z0-9._-]*(?:\/[A-Za-z0-9][A-Za-z0-9._-]*)*$/,
		"Subdir must be a relative path made of safe path segments.",
	);

/**
 * A module may be stored in the catalog repo (`subdir`) or be a standalone git
 * repo whose root is the module (`repo`). The shorthand `owner/repo` form is
 * accepted and normalized to an HTTPS clone URL at load time.
 */
export const lessonModuleRepoSchema = z
	.string()
	.min(1)
	.max(300)
	.regex(
		/^(?:https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+(?:\.git)?|[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)$/,
		"Repo must be an https://github.com/owner/repo URL or owner/repo shorthand.",
	)
	.refine(
		(repo) =>
			!repo
				.replace(/^https:\/\/github\.com\//, "")
				.split("/")
				.some((segment) => /^\.+$/.test(segment)),
		"Repo owner and name cannot be only dots.",
	);

/** Display label for a folder in the Switch Project picker. */
export const lessonFolderNameSchema = z
	.string()
	.trim()
	.min(1)
	.max(80)
	.regex(/^[^/\\\p{Cc}]+$/u, "Folder must be a single path segment.");

export const lessonModuleSchema = z
	.object({
		id: z.string().min(1),
		title: z.string().min(1),
		description: z.string(),
		subdir: lessonModuleSubdirSchema.optional(),
		repo: lessonModuleRepoSchema.optional(),
		/** Keep the module repo's `.git` in the workspace (history and origin). */
		preserveGit: z.boolean().default(false),
		kind: lessonModuleKindSchema,
		order: z.number().int(),
	})
	.superRefine((module, ctx) => {
		const hasSubdir = module.subdir !== undefined;
		const hasRepo = module.repo !== undefined;
		if (hasSubdir === hasRepo) {
			ctx.addIssue({
				code: z.ZodIssueCode.custom,
				message: "A lesson module must define exactly one of subdir or repo.",
				path: [hasSubdir ? "repo" : "subdir"],
			});
		}
		if (module.preserveGit && !hasRepo) {
			ctx.addIssue({
				code: z.ZodIssueCode.custom,
				message: "preserveGit is only valid for repo modules.",
				path: ["preserveGit"],
			});
		}
	});

/** A folder entry in the catalog tree. Folders may contain modules or folders. */
export interface LessonFolder {
	folder: string;
	/** Optional one-line summary shown under the folder name in the picker. */
	description?: string | undefined;
	/** Display position among siblings, sharing one scale with modules. */
	order: number;
	modules: LessonCatalogEntry[];
}

export type LessonCatalogEntry = LessonModule | LessonFolder;

export const lessonFolderSchema: z.ZodType<LessonFolder> = z.lazy(() =>
	z.object({
		folder: lessonFolderNameSchema,
		description: z.string().optional(),
		order: z.number().int(),
		modules: z.array(lessonCatalogEntrySchema),
	}),
);

// An entry with a `folder` key is a folder; anything else is a module. Picking
// the schema up front (instead of a union) keeps unknown keys ignored, as they
// were before folders, and reports errors against the one schema that applies.
export const lessonCatalogEntrySchema: z.ZodType<LessonCatalogEntry> = z.lazy(
	() =>
		z.unknown().transform((value, ctx) => {
			const schema =
				typeof value === "object" && value !== null && "folder" in value
					? lessonFolderSchema
					: lessonModuleSchema;
			const result = schema.safeParse(value);
			if (result.success) return result.data;
			for (const issue of result.error.issues) {
				ctx.addIssue(issue as Parameters<typeof ctx.addIssue>[0]);
			}
			return z.NEVER;
		}),
);

export function isLessonFolder(
	entry: LessonCatalogEntry,
): entry is LessonFolder {
	return "folder" in entry;
}

/** Depth-first module list in catalog order. Folder structure is discarded. */
export function flattenLessonModules(
	entries: LessonCatalogEntry[],
): LessonModule[] {
	const modules: LessonModule[] = [];
	for (const entry of entries) {
		if (isLessonFolder(entry)) {
			modules.push(...flattenLessonModules(entry.modules));
		} else {
			modules.push(entry);
		}
	}
	return modules;
}

function validateCatalogTree(
	entries: LessonCatalogEntry[],
	ctx: z.RefinementCtx,
	path: (string | number)[],
	moduleIds: Set<string>,
): void {
	const folders = new Set<string>();
	for (const [index, entry] of entries.entries()) {
		if (isLessonFolder(entry)) {
			if (folders.has(entry.folder)) {
				ctx.addIssue({
					code: z.ZodIssueCode.custom,
					message: `Duplicate folder "${entry.folder}" in the same folder.`,
					path: [...path, index, "folder"],
				});
			} else {
				folders.add(entry.folder);
			}
			validateCatalogTree(
				entry.modules,
				ctx,
				[...path, index, "modules"],
				moduleIds,
			);
			continue;
		}

		if (moduleIds.has(entry.id)) {
			ctx.addIssue({
				code: z.ZodIssueCode.custom,
				message: `Duplicate module id "${entry.id}".`,
				path: [...path, index, "id"],
			});
		} else {
			moduleIds.add(entry.id);
		}
	}
}

export const lessonCatalogSchema = z
	.object({
		schemaVersion: z.number().int(),
		modules: z.array(lessonCatalogEntrySchema),
	})
	.superRefine((catalog, ctx) => {
		validateCatalogTree(catalog.modules, ctx, ["modules"], new Set());
	});

export const lessonCatalogResponseSchema = z.object({
	ok: z.literal(true),
	modules: z.array(lessonCatalogEntrySchema),
	error: z.string().nullable().optional(),
});

export const lessonLoadRequestSchema = z.object({
	moduleId: z.string().min(1),
});

export type LessonModuleKind = z.infer<typeof lessonModuleKindSchema>;
export type LessonModuleSubdir = z.infer<typeof lessonModuleSubdirSchema>;
export type LessonModuleRepo = z.infer<typeof lessonModuleRepoSchema>;
export type LessonFolderName = z.infer<typeof lessonFolderNameSchema>;
export type LessonModule = z.infer<typeof lessonModuleSchema>;
export type LessonCatalog = z.infer<typeof lessonCatalogSchema>;
export type LessonCatalogResponse = z.infer<typeof lessonCatalogResponseSchema>;
export type LessonLoadRequest = z.infer<typeof lessonLoadRequestSchema>;

// --- Deploy files (PathPlanner) schemas ---

/** Only files under this project-relative root may be written or deleted. */
export const DEPLOY_FILES_WRITE_ROOT = "src/main/deploy/pathplanner";

/** Roots included in the snapshot; choreo is read-only in the GUI. */
export const DEPLOY_FILES_READ_ROOTS = [
	DEPLOY_FILES_WRITE_ROOT,
	"src/main/deploy/choreo",
] as const;

// Deny-list rather than allow-list: PathPlanner lets students name paths and
// autos freely (apostrophes, "#", "+", non-ASCII letters, ...), so the
// character class only needs to block what's actually unsafe. Split on "/":
// every segment must be non-empty (blocks "//" and a leading "/") and must
// not start with "." (blocks "..", ".", and dotfiles — this is the
// traversal guard, keep it). Within a segment, only reserved filesystem
// characters and control characters are forbidden.
// biome-ignore lint/suspicious/noControlCharactersInRegex: intentional — rejects control chars in deploy file paths
const DEPLOY_FILE_FORBIDDEN_CHARS = /[\\/:*?"<>|\u0000-\u001f\u007f]/;

export const deployFilePathSchema = z
	.string()
	.min(1)
	.max(512)
	.superRefine((value, ctx) => {
		const segments = value.split("/");
		for (const segment of segments) {
			if (segment.length === 0) {
				ctx.addIssue({
					code: z.ZodIssueCode.custom,
					message: "Path must not contain empty segments.",
				});
				return;
			}
			if (segment.startsWith(".")) {
				ctx.addIssue({
					code: z.ZodIssueCode.custom,
					message: 'Path segments must not start with ".".',
				});
				return;
			}
			// The forbidden-character class includes "/" and "\\", which is
			// redundant with the split above for "/" but keeps the class
			// self-contained if this is ever reused on an unsplit string.
			if (DEPLOY_FILE_FORBIDDEN_CHARS.test(segment)) {
				ctx.addIssue({
					code: z.ZodIssueCode.custom,
					message: "Path segments must not contain reserved characters.",
				});
				return;
			}
		}
	});

export const deployFileSchema = z.object({
	path: deployFilePathSchema,
	content: z.string(),
});

export const deployFilesSnapshotResponseSchema = z.object({
	ok: z.literal(true),
	files: z.array(deployFileSchema),
});

export const deployFilesWriteResponseSchema = z.object({
	ok: z.literal(true),
});

export type DeployFile = z.infer<typeof deployFileSchema>;
export type DeployFilesSnapshotResponse = z.infer<
	typeof deployFilesSnapshotResponseSchema
>;
export type DeployFilesWriteResponse = z.infer<
	typeof deployFilesWriteResponseSchema
>;

// --- Preview (project Markdown / HTML reader) ---

/**
 * Directory names Preview never walks or serves. `.git` and `.gradle` hold
 * large machine-generated trees (and, for `.git`, object data that has no
 * business coming back out through an HTML reader); `node_modules` is the same
 * problem by sheer volume. Every other directory — including other
 * dot-directories, which often hold hand-written docs — stays eligible.
 */
export const PREVIEW_EXCLUDED_DIRS = [".git", ".gradle", "node_modules"];

export const previewDocumentKindSchema = z.enum(["markdown", "html"]);

// Deliberately not `deployFilePathSchema`: that one rejects any segment
// starting with ".", which would hide project-authored docs in dot-directories.
// Preview excludes specific directory names instead (PREVIEW_EXCLUDED_DIRS).
// biome-ignore lint/suspicious/noControlCharactersInRegex: intentional — rejects control chars in preview paths
const PREVIEW_FORBIDDEN_CHARS = /[\\/:*?"<>| -]/;

/** Maximum path segments, mirroring the walker's depth budget. */
export const PREVIEW_MAX_DEPTH = 32;

export const previewPathSchema = z
	.string()
	.min(1)
	.max(1024)
	.superRefine((value, ctx) => {
		const fail = (message: string) => {
			ctx.addIssue({ code: z.ZodIssueCode.custom, message });
		};
		if (/^[a-zA-Z]:/.test(value)) {
			fail("Path must not be absolute.");
			return;
		}
		const segments = value.split("/");
		if (segments.length > PREVIEW_MAX_DEPTH) {
			fail("Path is too deeply nested.");
			return;
		}
		for (const segment of segments) {
			if (segment.length === 0) {
				fail("Path must not contain empty segments.");
				return;
			}
			if (segment === "." || segment === "..") {
				fail("Path must not contain traversal segments.");
				return;
			}
			if (PREVIEW_FORBIDDEN_CHARS.test(segment)) {
				fail("Path segments must not contain reserved characters.");
				return;
			}
			if (PREVIEW_EXCLUDED_DIRS.includes(segment)) {
				fail("Path is inside an excluded directory.");
				return;
			}
		}
	});

export const previewDocumentSchema = z.object({
	path: previewPathSchema,
	kind: previewDocumentKindSchema,
});

export const previewDocumentsResponseSchema = z.object({
	ok: z.literal(true),
	documents: z.array(previewDocumentSchema),
	/** True when a discovery budget stopped the walk before it finished. */
	truncated: z.boolean(),
	/**
	 * Short-lived capability for `/api/preview/files/<token>/<path>`. Preview
	 * iframes are sandboxed without `allow-same-origin`, which gives them an
	 * opaque origin; browsers then drop the SameSite=Lax session cookie from
	 * every subresource request and in-frame navigation the report makes.
	 * Carrying the grant in the URL path instead means a report's own relative
	 * links inherit it without the report knowing anything about it.
	 */
	token: z.string(),
	/** Seconds until `token` stops being accepted. */
	tokenExpiresIn: z.number().int().positive(),
});

export type PreviewDocumentKind = z.infer<typeof previewDocumentKindSchema>;
export type PreviewDocument = z.infer<typeof previewDocumentSchema>;
export type PreviewDocumentsResponse = z.infer<
	typeof previewDocumentsResponseSchema
>;

/** Server self-update (decision 052). A ref is either a release tag whose
 * prebuilt images are pulled, or a branch that is built from the host's own
 * checkout of the CodeRunner repo. */
export const serverUpdateKindSchema = z.enum(["tag", "branch"]);

export const SERVER_UPDATE_REF_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,99}$/u;

export const serverUpdateRequestSchema = z.object({
	kind: serverUpdateKindSchema,
	ref: z.string().regex(SERVER_UPDATE_REF_PATTERN),
});

export const serverUpdateJobStateSchema = z.enum([
	"idle",
	"starting",
	"running",
	"succeeded",
	"failed",
]);

export const serverUpdateStepSchema = z.object({
	label: z.string(),
	state: z.enum(["pending", "running", "done", "failed"]),
	detail: z.string().nullable().optional(),
});

export const serverUpdateCommitSchema = z.object({
	sha: z.string(),
	/** First line of the commit message. */
	title: z.string(),
	author: z.string().nullable(),
	date: z.string().nullable(),
	url: z.string().nullable(),
});

export const serverUpdateRepoSchema = z.object({
	/** `org.opencontainers.image.source` from the running image. */
	url: z.string().nullable(),
	/** GitHub owner/repo parsed from `url`, when it is a GitHub URL. */
	slug: z.string().nullable(),
	commit: z.string().nullable(),
	version: z.string().nullable(),
	image: z.string().nullable(),
	imageNamespace: z.string().nullable(),
	mode: z.enum(["prebuilt", "source", "unknown"]),
	/** Container labels when deployed; local git/.env when running from source. */
	source: z.enum(["container", "local"]),
	/** Host-side checkout directory, discovered from the compose working_dir label. */
	hostDir: z.string().nullable(),
	/**
	 * False on hosts with no checkout (e.g. a plain `docker run`) or on a
	 * control image without the updater helper. The tab stays read-only then.
	 */
	updatable: z.boolean(),
	/**
	 * Legacy deployments pin `CODERUNNER_TAG` in `.env`. The updater keeps that
	 * line current; new deployments take the version from the checkout instead.
	 */
	versionPinnedInEnv: z.boolean(),
	/**
	 * Git branch the running build came from (the image's
	 * `coderunner.git.branch` label, or the checkout when running from
	 * source). Null for release images and for builds made before the label.
	 */
	branch: z.string().nullable(),
	/** The running commit's title/date from GitHub, when it could be looked up. */
	commitInfo: serverUpdateCommitSchema.nullable(),
});

export const serverUpdateLogEntrySchema = z.object({
	at: z.string(),
	kind: z.enum(["command", "output", "error"]),
	text: z.string(),
});

export const serverUpdateStatusResponseSchema = z.object({
	ok: z.literal(true),
	/** Demo mode returns canned, read-only sample data. */
	demo: z.boolean(),
	repo: serverUpdateRepoSchema,
	refs: z.object({
		tags: z.array(z.string()),
		branches: z.array(z.string()),
		/** Commit SHA for each `tag:<name>` / `branch:<name>` key. */
		commits: z.record(z.string(), z.string()),
		/**
		 * Tag of GitHub's "Latest" release: the newest stable one. Pre-releases
		 * stay in `tags` but are never recommended. Null when there is none.
		 */
		latest: z.string().nullable(),
		error: z.string().nullable(),
		/** When the list was last fetched from GitHub. */
		checkedAt: z.string().nullable(),
	}),
	job: z.object({
		id: z.string().nullable(),
		state: serverUpdateJobStateSchema,
		kind: serverUpdateKindSchema.nullable(),
		ref: z.string().nullable(),
		/** Commit the selected ref resolves to, when it could be determined. */
		commit: z.string().nullable(),
		startedAt: z.string().nullable(),
		finishedAt: z.string().nullable(),
		message: z.string().nullable(),
		/** Email of the admin who started the update. */
		requestedBy: z.string().nullable(),
		steps: z.array(serverUpdateStepSchema),
		/** Tail of the helper's command/output log, oldest first. */
		log: z.array(serverUpdateLogEntrySchema),
	}),
	/** True while the control container is expected to restart mid-update. */
	restartExpected: z.boolean(),
	/** Who an update would interrupt right now. */
	activity: z.object({
		activeWorkspaces: z.number().int().nonnegative(),
		activeBuilds: z.number().int().nonnegative(),
	}),
});

/** Details for one selectable ref, fetched when the admin picks it. */
export const serverUpdateRefDetailsSchema = z.object({
	ok: z.literal(true),
	kind: serverUpdateKindSchema,
	ref: z.string(),
	commit: serverUpdateCommitSchema.nullable(),
	release: z
		.object({
			name: z.string(),
			/** Release notes as written on GitHub (Markdown source). */
			notes: z.string(),
			publishedAt: z.string().nullable(),
			prerelease: z.boolean(),
			url: z.string(),
		})
		.nullable(),
	/** How the selected ref relates to the running commit. */
	compare: z
		.object({
			status: z.enum(["ahead", "behind", "identical", "diverged"]),
			aheadBy: z.number().int().nonnegative(),
			behindBy: z.number().int().nonnegative(),
			/** Newest first; capped, see `aheadBy` for the full count. */
			commits: z.array(serverUpdateCommitSchema),
			url: z.string().nullable(),
		})
		.nullable(),
	error: z.string().nullable(),
});

export const serverUpdateAcceptedSchema = z.object({
	ok: z.literal(true),
	jobId: z.string(),
	ref: z.string(),
	kind: serverUpdateKindSchema,
	image: z.string(),
	message: z.string(),
});

export type ServerUpdateKind = z.infer<typeof serverUpdateKindSchema>;
export type ServerUpdateRequest = z.infer<typeof serverUpdateRequestSchema>;
export type ServerUpdateJobState = z.infer<typeof serverUpdateJobStateSchema>;
export type ServerUpdateStep = z.infer<typeof serverUpdateStepSchema>;
export type ServerUpdateLogEntry = z.infer<typeof serverUpdateLogEntrySchema>;
export type ServerUpdateRepo = z.infer<typeof serverUpdateRepoSchema>;
export type ServerUpdateStatusResponse = z.infer<
	typeof serverUpdateStatusResponseSchema
>;
export type ServerUpdateAccepted = z.infer<typeof serverUpdateAcceptedSchema>;
export type ServerUpdateCommit = z.infer<typeof serverUpdateCommitSchema>;
export type ServerUpdateRefDetails = z.infer<
	typeof serverUpdateRefDetailsSchema
>;
