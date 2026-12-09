import { describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadControlConfig } from "../config";
import type { DockerCommandResult, DockerRunner } from "../containers/types";
import {
	clearRefsCache,
	composeEnv,
	getRefDetails,
	getServerUpdateStatus,
	githubSlug,
	imageNamespace,
	listRemoteRefs,
	normalizeRepoUrl,
	type ServerUpdateDeps,
	ServerUpdateError,
	sortTagsNewestFirst,
	startServerUpdate,
	UPDATE_JOB_FILE,
} from "../server-update";

const ok = (stdout = ""): DockerCommandResult => ({
	stdout,
	stderr: "",
	exitCode: 0,
});

function githubFetch(url: string): Promise<Response> {
	if (url.includes("/commits/")) {
		const sha = decodeURIComponent(url.split("/commits/")[1] ?? "");
		return Promise.resolve(
			Response.json({
				sha,
				html_url: `https://github.com/mathewdunne/CodeRunner/commit/${sha}`,
				commit: {
					message: `Commit ${sha.slice(0, 6)}\n\nLonger body`,
					author: { name: "Octo Cat", date: "2026-11-20T00:00:00Z" },
					committer: { date: "2026-11-21T00:00:00Z" },
				},
				author: { login: "octocat" },
			}),
		);
	}
	if (url.includes("/releases/tags/")) {
		return url.endsWith("/v2.5.0")
			? Promise.resolve(
					Response.json({
						name: "CodeRunner 2.5",
						body: "## Changes\n- Faster builds",
						published_at: "2026-11-25T00:00:00Z",
						prerelease: false,
						html_url:
							"https://github.com/mathewdunne/CodeRunner/releases/tag/v2.5.0",
					}),
				)
			: Promise.resolve(new Response("Not Found", { status: 404 }));
	}
	if (url.includes("/releases/latest")) {
		return Promise.resolve(Response.json({ tag_name: "v2.5.0" }));
	}
	if (url.includes("/compare/")) {
		return Promise.resolve(
			Response.json({
				status: "ahead",
				ahead_by: 2,
				behind_by: 0,
				html_url: "https://github.com/mathewdunne/CodeRunner/compare/x...y",
				commits: [
					{ sha: "older1", commit: { message: "Older change" } },
					{ sha: "newer2", commit: { message: "Newer change" } },
				],
			}),
		);
	}
	const body = url.includes("/tags?")
		? [
				{
					name: "v2.5.0",
					commit: { sha: "tagcommit0000000000000000000000000000001" },
				},
				{
					name: "v2.4.0",
					commit: { sha: "tagcommit0000000000000000000000000000002" },
				},
			]
		: [
				{
					name: "main",
					commit: { sha: "branchcommit00000000000000000000000000001" },
				},
				{
					name: "dev",
					commit: { sha: "branchcommit00000000000000000000000000002" },
				},
				{
					name: "feature/my-branch",
					commit: { sha: "branchcommit00000000000000000000000000003" },
				},
			];
	return Promise.resolve(Response.json(body));
}

const imageLabels = {
	"org.opencontainers.image.source":
		"https://github.com/mathewdunne/CodeRunner.git",
	"org.opencontainers.image.revision": "abc123def",
	"org.opencontainers.image.version": "v2.4.0",
};

async function deps(
	options: {
		hostRepoDir?: string | null;
		hostDataDir?: string | null;
		labels?: Record<string, string>;
		image?: string;
		failRun?: boolean;
		/** Pretend every `coderunner-updater-*` helper container is gone. */
		helperGone?: boolean;
		/** Fail helper inspects with an error other than "no such container". */
		helperInspectError?: boolean;
		/** `Config.User` / `HostConfig.GroupAdd` of the control container. */
		user?: string;
		groupAdd?: string[];
		demo?: boolean;
		updateMetadataSource?: "container" | "local";
	} = {},
): Promise<{
	context: ServerUpdateDeps;
	root: string;
	calls: string[][];
}> {
	const root = await mkdtemp(join(tmpdir(), "coderunner-update-"));
	await mkdir(join(root, "data"), { recursive: true });
	const config = loadControlConfig({
		dataDir: join(root, "data"),
		hostDataDir: options.hostDataDir ?? join(root, "data"),
		hostRepoDir:
			options.hostRepoDir !== undefined
				? options.hostRepoDir
				: "/srv/coderunner",
		demo: options.demo ?? false,
		updateMetadataSource: options.updateMetadataSource ?? "container",
		catalogRepo: null,
		webDistDir: join(root, "web"),
		advantageScopeDistDir: join(root, "ascope"),
		pathplannerDistDir: join(root, "pathplanner"),
	});
	const calls: string[][] = [];
	const runner: DockerRunner = async (args) => {
		calls.push([...args]);
		if (args[0] === "container" && args[1] === "inspect") {
			if (options.helperGone && args[2]?.startsWith("coderunner-updater-")) {
				return {
					stdout: "[]",
					stderr: "Error: No such container",
					exitCode: 1,
				};
			}
			if (
				options.helperInspectError &&
				args[2]?.startsWith("coderunner-updater-")
			) {
				return {
					stdout: "",
					stderr:
						"Cannot connect to the Docker daemon at unix:///var/run/docker.sock",
					exitCode: 1,
				};
			}
			if (options.updateMetadataSource === "local") {
				return { stdout: "", stderr: "Error: No such object", exitCode: 1 };
			}
			return ok(
				JSON.stringify([
					{
						Name: "/coderunner-control",
						Image: "sha256:runningcontrolimage",
						Config: {
							Image:
								options.image ??
								"ghcr.io/mathewdunne/coderunner-control:v2.4.0",
							Labels: options.labels ?? imageLabels,
							User: options.user,
						},
						HostConfig: { GroupAdd: options.groupAdd ?? null },
					},
				]),
			);
		}
		if (args[0] === "run" && options.failRun) {
			return { stdout: "", stderr: "permission denied", exitCode: 1 };
		}
		return ok();
	};
	return {
		root,
		calls,
		context: {
			config,
			dockerRunner: runner,
			selfContainerId: "coderunner-control",
			fetch: githubFetch,
			now: () => new Date("2026-11-26T12:00:00.000Z"),
		},
	};
}

async function initGitRepo(dir: string): Promise<void> {
	const git = async (args: string[]): Promise<void> => {
		const subprocess = Bun.spawn(["git", "-C", dir, ...args], {
			stdout: "pipe",
			stderr: "pipe",
		});
		const exitCode = await subprocess.exited;
		if (exitCode !== 0) throw new Error(`git ${args.join(" ")} failed`);
	};
	await git(["init", "-q"]);
	await git(["checkout", "-q", "-b", "dev"]);
	await git([
		"remote",
		"add",
		"origin",
		"git@github.com:mathewdunne/CodeRunner.git",
	]);
	await git([
		"-c",
		"user.email=test@example.com",
		"-c",
		"user.name=Test",
		"commit",
		"--allow-empty",
		"-q",
		"-m",
		"init",
	]);
}

function clearEnv(names: string[]): Map<string, string | undefined> {
	const saved = new Map<string, string | undefined>();
	for (const name of names) {
		saved.set(name, Bun.env[name]);
		delete Bun.env[name];
	}
	return saved;
}

function restoreEnv(saved: Map<string, string | undefined>): void {
	for (const [name, value] of saved) {
		if (value === undefined) delete Bun.env[name];
		else Bun.env[name] = value;
	}
}

describe("server update helpers", () => {
	test("parses image namespaces and GitHub URLs", () => {
		expect(
			imageNamespace("ghcr.io/mathewdunne/coderunner-control:v2.4.0"),
		).toBe("ghcr.io/mathewdunne");
		expect(imageNamespace("coderunner-control:dev")).toBeNull();
		expect(githubSlug(imageLabels["org.opencontainers.image.source"])).toBe(
			"mathewdunne/CodeRunner",
		);
		expect(githubSlug("git@github.com:mathewdunne/CodeRunner.git")).toBe(
			"mathewdunne/CodeRunner",
		);
		expect(normalizeRepoUrl("git@github.com:mathewdunne/CodeRunner.git")).toBe(
			"https://github.com/mathewdunne/CodeRunner",
		);
	});

	test("lists refs from the image's GitHub repository", async () => {
		clearRefsCache();
		const result = await listRemoteRefs(
			imageLabels["org.opencontainers.image.source"],
			githubFetch,
		);
		expect(result).toEqual({
			tags: ["v2.5.0", "v2.4.0"],
			branches: ["main", "dev", "feature/my-branch"],
			commits: {
				"tag:v2.5.0": "tagcommit0000000000000000000000000000001",
				"tag:v2.4.0": "tagcommit0000000000000000000000000000002",
				"branch:main": "branchcommit00000000000000000000000000001",
				"branch:dev": "branchcommit00000000000000000000000000002",
				"branch:feature/my-branch": "branchcommit00000000000000000000000000003",
			},
			latest: "v2.5.0",
			error: null,
			checkedAt: expect.any(String),
		});
	});

	test("recommends GitHub's Latest release, not the newest tag", async () => {
		clearRefsCache();
		// A newer tag cut off main is published as a pre-release, so GitHub's
		// Latest stays on v2.4.0 even though v2.5.0 sorts first.
		const result = await listRemoteRefs(
			imageLabels["org.opencontainers.image.source"],
			(url: string) =>
				url.includes("/releases/latest")
					? Promise.resolve(Response.json({ tag_name: "v2.4.0" }))
					: githubFetch(url),
		);
		expect(result.tags[0]).toBe("v2.5.0");
		expect(result.latest).toBe("v2.4.0");
	});

	test("recommends nothing when the repository has no releases", async () => {
		clearRefsCache();
		const result = await listRemoteRefs(
			imageLabels["org.opencontainers.image.source"],
			(url: string) =>
				url.includes("/releases/latest")
					? Promise.resolve(new Response("Not Found", { status: 404 }))
					: githubFetch(url),
		);
		expect(result.error).toBeNull();
		expect(result.tags).toEqual(["v2.5.0", "v2.4.0"]);
		expect(result.latest).toBeNull();
	});

	test("still lists refs when only the Latest release lookup fails", async () => {
		clearRefsCache();
		const result = await listRemoteRefs(
			imageLabels["org.opencontainers.image.source"],
			(url: string) =>
				url.includes("/releases/latest")
					? Promise.resolve(new Response("Bad Gateway", { status: 502 }))
					: githubFetch(url),
		);
		expect(result.error).toBeNull();
		expect(result.tags).toEqual(["v2.5.0", "v2.4.0"]);
		expect(result.latest).toBeNull();
	});

	test("reports a useful error for non-GitHub image provenance", async () => {
		const result = await listRemoteRefs(
			"https://git.example.com/acme/cr",
			githubFetch,
		);
		expect(result.tags).toEqual([]);
		expect(result.error).toContain("GitHub repository URLs");
	});

	test("reports GitHub transport failures without throwing", async () => {
		clearRefsCache();
		const result = await listRemoteRefs(
			imageLabels["org.opencontainers.image.source"],
			() => Promise.resolve(new Response("rate limited", { status: 429 })),
		);
		expect(result.error).toContain("429");
	});
});

describe("server update status", () => {
	test("reports repo details, refs, and an idle job", async () => {
		clearRefsCache();
		const { context, root } = await deps();
		try {
			const status = await getServerUpdateStatus(context);
			expect(status.repo).toMatchObject({
				url: imageLabels["org.opencontainers.image.source"],
				slug: "mathewdunne/CodeRunner",
				commit: "abc123def",
				version: "v2.4.0",
				mode: "prebuilt",
				hostDir: "/srv/coderunner",
				updatable: true,
			});
			expect(status.refs.tags).toContain("v2.5.0");
			expect(status.job.state).toBe("idle");
			expect(status.job.steps.map((step) => step.label)).toEqual([
				"Prepare checkout",
				"Build or pull images",
				"Recreate Compose services",
			]);
			expect(status.restartExpected).toBe(false);
		} finally {
			await rm(root, { recursive: true, force: true });
		}
	});

	test("reads a persisted job so the new container can report the outcome", async () => {
		const { context, root } = await deps();
		try {
			await writeFile(
				join(root, "data", UPDATE_JOB_FILE),
				JSON.stringify({
					id: "abc12345",
					kind: "tag",
					ref: "v2.5.0",
					state: "succeeded",
					startedAt: "2026-11-26T12:00:00.000Z",
					finishedAt: "2026-11-26T12:02:00.000Z",
					message: "Now running tag v2.50.",
					steps: [],
					image: "ghcr.io/mathewdunne/coderunner-control:v2.5.0",
				}),
			);
			const status = await getServerUpdateStatus(context);
			expect(status.job.state).toBe("succeeded");
			expect(status.job.ref).toBe("v2.5.0");
		} finally {
			await rm(root, { recursive: true, force: true });
		}
	});

	test("returns a read-only mock in demo mode without calling Docker or GitHub", async () => {
		clearRefsCache();
		const { context, root, calls } = await deps({ demo: true });
		try {
			const status = await getServerUpdateStatus(context);
			expect(status.demo).toBe(true);
			expect(status.repo.commit).toBe(
				"demo0000000000000000000000000000000000000",
			);
			expect(status.refs.tags).toContain("v2.5.0");
			expect(status.repo.updatable).toBe(false);
			expect(calls).toEqual([]);
		} finally {
			await rm(root, { recursive: true, force: true });
		}
	});

	test("derives display data from the local checkout in from-source dev", async () => {
		clearRefsCache();
		const { context, root, calls } = await deps({
			updateMetadataSource: "local",
		});
		context.config.hostRepoDir = root;
		const savedEnv = clearEnv(["CODERUNNER_TAG", "CODERUNNER_IMAGE_NS"]);
		try {
			await initGitRepo(root);
			const status = await getServerUpdateStatus(context);
			expect(status.demo).toBe(false);
			expect(status.repo.source).toBe("local");
			expect(status.repo.url).toBe("https://github.com/mathewdunne/CodeRunner");
			expect(status.repo.slug).toBe("mathewdunne/CodeRunner");
			expect(status.repo.commit).toMatch(/^[0-9a-f]{40}$/u);
			expect(status.repo.version).toBe("branch-dev");
			expect(status.repo.imageNamespace).toBe("ghcr.io/mathewdunne");
			expect(status.repo.updatable).toBe(false);
			expect(status.refs.tags).toContain("v2.5.0");
			// The failed container inspect is expected, but no helper is launched.
			expect(calls.every((call) => call[0] !== "run")).toBe(true);
		} finally {
			restoreEnv(savedEnv);
			await rm(root, { recursive: true, force: true });
		}
	});

	test("reports the branch a local build recorded in its label", async () => {
		clearRefsCache();
		const { context, root } = await deps({
			labels: {
				...imageLabels,
				"org.opencontainers.image.version": "latest",
				"coderunner.git.branch": "dev",
			},
			image: "ghcr.io/mathewdunne/coderunner-control:latest",
		});
		try {
			const status = await getServerUpdateStatus(context);
			expect(status.repo.branch).toBe("dev");
			expect(status.repo.version).toBe("latest");
			expect(status.repo.mode).toBe("source");
		} finally {
			await rm(root, { recursive: true, force: true });
		}
	});

	test("marks deployments built from a branch as source mode", async () => {
		clearRefsCache();
		const { context, root } = await deps({
			labels: {
				...imageLabels,
				"org.opencontainers.image.version": "branch-dev",
			},
		});
		try {
			const status = await getServerUpdateStatus(context);
			expect(status.repo.mode).toBe("source");
		} finally {
			await rm(root, { recursive: true, force: true });
		}
	});
});

describe("startServerUpdate", () => {
	test("rejects invalid refs and refs not offered by GitHub", async () => {
		clearRefsCache();
		const { context, root } = await deps();
		try {
			await expect(
				startServerUpdate(context, { kind: "tag", ref: "bad ref; rm -rf /" }),
			).rejects.toBeInstanceOf(ServerUpdateError);
			await expect(
				startServerUpdate(context, { kind: "tag", ref: "v9.9.9" }),
			).rejects.toThrow("not in the list");
		} finally {
			await rm(root, { recursive: true, force: true });
		}
	});

	test("rejects updates from a from-source dev server", async () => {
		const { context, root, calls } = await deps({
			updateMetadataSource: "local",
		});
		context.config.hostRepoDir = root;
		try {
			await expect(
				startServerUpdate(context, { kind: "tag", ref: "v2.5.0" }),
			).rejects.toThrow("Compose container");
			expect(calls).toEqual([]);
		} finally {
			await rm(root, { recursive: true, force: true });
		}
	});

	test("rejects updates in demo mode", async () => {
		clearRefsCache();
		const { context, root, calls } = await deps({ demo: true });
		try {
			await expect(
				startServerUpdate(context, { kind: "tag", ref: "v2.5.0" }),
			).rejects.toThrow("disabled in demo mode");
			expect(calls).toEqual([]);
		} finally {
			await rm(root, { recursive: true, force: true });
		}
	});

	test("requires a detected host checkout", async () => {
		clearRefsCache();
		const { context, root } = await deps({ hostRepoDir: null });
		try {
			await expect(
				startServerUpdate(context, { kind: "tag", ref: "v2.5.0" }),
			).rejects.toThrow("CODERUNNER_UPDATE_REPO_DIR");
		} finally {
			await rm(root, { recursive: true, force: true });
		}
	});

	test("launches a privileged sibling helper for a release tag", async () => {
		clearRefsCache();
		const { context, root, calls } = await deps();
		try {
			const result = await startServerUpdate(context, {
				kind: "tag",
				ref: "v2.5.0",
			});
			expect(result.image).toBe(
				"ghcr.io/mathewdunne/coderunner-control:v2.5.0",
			);
			const run = calls.find((call) => call[0] === "run");
			expect(run).toBeTruthy();
			expect(run).toContain("--user");
			expect(run).toContain("/var/run/docker.sock:/var/run/docker.sock");
			expect(
				run?.some((arg) => arg === "/srv/coderunner:/srv/coderunner"),
			).toBe(true);
			expect(run?.some((arg) => arg === "CODERUNNER_UPDATE_REF=v2.5.0")).toBe(
				true,
			);
			expect(
				run?.some(
					(arg) =>
						arg ===
						"CODERUNNER_UPDATE_COMMIT=tagcommit0000000000000000000000000000001",
				),
			).toBe(true);
			expect(run?.at(-3)).toBe("coderunner");
			// The running image by ID, not the mutable tag it was started from.
			expect(run?.at(-2)).toBe("sha256:runningcontrolimage");
			expect(run?.at(-1)).toBe("update-server");

			const job = JSON.parse(
				await readFile(join(root, "data", UPDATE_JOB_FILE), "utf8"),
			) as {
				state: string;
				kind: string;
				ref: string;
				commit: string;
				log: Array<{ kind: string; text: string }>;
			};
			expect(job).toMatchObject({
				state: "starting",
				kind: "tag",
				ref: "v2.5.0",
				commit: "tagcommit0000000000000000000000000000001",
			});
			expect(job.log.some((entry) => entry.text.includes("Resolved tag"))).toBe(
				true,
			);
		} finally {
			await rm(root, { recursive: true, force: true });
		}
	});

	test("forwards the running user, docker group, and host data dir to compose", async () => {
		clearRefsCache();
		const { context, root, calls } = await deps({
			user: "1001:1002",
			groupAdd: ["969"],
			hostDataDir: "/mnt/disk/coderunner-data",
		});
		try {
			await startServerUpdate(context, { kind: "tag", ref: "v2.5.0" });
			const run = calls.find((call) => call[0] === "run");
			expect(run).toContain("CODERUNNER_UID=1001");
			expect(run).toContain("CODERUNNER_GID=1002");
			expect(run).toContain("CODERUNNER_DOCKER_GID=969");
			expect(run).toContain(
				"CODERUNNER_HOST_DATA_DIR=/mnt/disk/coderunner-data",
			);
			expect(run).toContain("CODERUNNER_IMAGE_NS=ghcr.io/mathewdunne");
		} finally {
			await rm(root, { recursive: true, force: true });
		}
	});

	test("leaves CODERUNNER_IMAGE_NS to .env for a locally named image", async () => {
		clearRefsCache();
		const { context, root, calls } = await deps({
			image: "coderunner-control:dev",
		});
		try {
			await startServerUpdate(context, { kind: "tag", ref: "v2.5.0" });
			const run = calls.find((call) => call[0] === "run");
			expect(run?.some((arg) => arg.startsWith("CODERUNNER_IMAGE_NS="))).toBe(
				false,
			);
		} finally {
			await rm(root, { recursive: true, force: true });
		}
	});

	test("passes COMPOSE_FILE through so the helper uses the deployed stack", async () => {
		clearRefsCache();
		const previous = Bun.env.COMPOSE_FILE;
		Bun.env.COMPOSE_FILE = "docker-compose.yml:docker-compose.prod.yml";
		const { context, root, calls } = await deps();
		try {
			await startServerUpdate(context, { kind: "tag", ref: "v2.5.0" });
			const run = calls.find((call) => call[0] === "run");
			expect(run).toContain(
				"COMPOSE_FILE=docker-compose.yml:docker-compose.prod.yml",
			);
		} finally {
			if (previous === undefined) delete Bun.env.COMPOSE_FILE;
			else Bun.env.COMPOSE_FILE = previous;
			await rm(root, { recursive: true, force: true });
		}
	});

	test("builds a namespaced image tag for a branch", async () => {
		clearRefsCache();
		const { context, root, calls } = await deps();
		try {
			const result = await startServerUpdate(context, {
				kind: "branch",
				ref: "feature/my-branch",
			});
			expect(result.image).toBe(
				"ghcr.io/mathewdunne/coderunner-control:branch-feature-my-branch",
			);
			const run = calls.find((call) => call[0] === "run");
			expect(run).toContain("CODERUNNER_UPDATE_TAG=branch-feature-my-branch");
			// Image names come from the checked-out compose files, not from here.
			expect(
				run?.some((arg) =>
					arg.startsWith("CODERUNNER_UPDATE_WORKSPACE_IMAGE="),
				),
			).toBe(false);
		} finally {
			await rm(root, { recursive: true, force: true });
		}
	});

	test("records a failed job when the helper cannot start", async () => {
		clearRefsCache();
		const { context, root } = await deps({ failRun: true });
		try {
			await expect(
				startServerUpdate(context, { kind: "tag", ref: "v2.5.0" }),
			).rejects.toThrow("permission denied");
			const job = JSON.parse(
				await readFile(join(root, "data", UPDATE_JOB_FILE), "utf8"),
			) as { state: string; message: string };
			expect(job.state).toBe("failed");
			expect(job.message).toContain("permission denied");
		} finally {
			await rm(root, { recursive: true, force: true });
		}
	});
});

describe("updater safety", () => {
	const activeJob = (startedAt: string) => ({
		id: "job12345",
		kind: "tag",
		ref: "v2.5.0",
		commit: null,
		state: "running",
		startedAt,
		finishedAt: null,
		message: "Pulling images for v2.5.0",
		steps: [
			{ label: "Prepare checkout", state: "done", detail: null },
			{ label: "Build or pull images", state: "running", detail: null },
		],
		log: [],
		image: null,
	});

	test("sorts release tags newest first, prereleases below their release", () => {
		expect(
			sortTagsNewestFirst([
				"v2.4.0",
				"v2.10.0",
				"nightly",
				"v2.10.0-rc.2",
				"v2.9.1",
				"v2.10.0-rc.10",
			]),
		).toEqual([
			"v2.10.0",
			"v2.10.0-rc.10",
			"v2.10.0-rc.2",
			"v2.9.1",
			"v2.4.0",
			"nightly",
		]);
	});

	test("hands the helper the control container's own compose project and files", () => {
		expect(
			composeEnv({
				"com.docker.compose.project": "coderunner",
				"com.docker.compose.project.config_files":
					"/srv/coderunner/docker-compose.yml,/srv/coderunner/docker-compose.prod.yml",
				"com.docker.compose.service": "control",
			}),
		).toEqual([
			["COMPOSE_PROJECT_NAME", "coderunner"],
			[
				"COMPOSE_FILE",
				"/srv/coderunner/docker-compose.yml,/srv/coderunner/docker-compose.prod.yml",
			],
			["COMPOSE_PATH_SEPARATOR", ","],
			["CODERUNNER_UPDATE_SERVICE", "control"],
		]);
	});

	test("starts the helper with the SELinux exemption and the image it replaces", async () => {
		clearRefsCache();
		const { context, root, calls } = await deps();
		try {
			await startServerUpdate(context, { kind: "tag", ref: "v2.5.0" });
			const run = calls.find((call) => call[0] === "run");
			expect(run?.join(" ")).toContain("--security-opt label=disable");
			expect(run).toContain(
				"CODERUNNER_UPDATE_PREVIOUS_IMAGE_ID=sha256:runningcontrolimage",
			);
		} finally {
			await rm(root, { recursive: true, force: true });
		}
	});

	test("refuses to start a second update while one is running", async () => {
		clearRefsCache();
		const { context, root, calls } = await deps();
		try {
			await writeFile(
				join(root, "data", UPDATE_JOB_FILE),
				JSON.stringify(activeJob("2026-11-26T11:55:00.000Z")),
			);
			const error = await startServerUpdate(context, {
				kind: "tag",
				ref: "v2.5.0",
			}).catch((err: unknown) => err);
			expect(error).toBeInstanceOf(ServerUpdateError);
			expect((error as ServerUpdateError).status).toBe(409);
			expect(calls.some((call) => call[0] === "run")).toBe(false);
		} finally {
			await rm(root, { recursive: true, force: true });
		}
	});

	test("fails a job whose helper container disappeared, unlocking the tab", async () => {
		clearRefsCache();
		const { context, root } = await deps({ helperGone: true });
		try {
			await writeFile(
				join(root, "data", UPDATE_JOB_FILE),
				JSON.stringify(activeJob("2026-11-26T11:55:00.000Z")),
			);
			const status = await getServerUpdateStatus(context);
			expect(status.job.state).toBe("failed");
			expect(status.restartExpected).toBe(false);
			expect(status.job.message).toContain("stopped without reporting");
			const persisted = JSON.parse(
				await readFile(join(root, "data", UPDATE_JOB_FILE), "utf8"),
			) as { state: string };
			expect(persisted.state).toBe("failed");
			// And a new update can start.
			await startServerUpdate(context, { kind: "tag", ref: "v2.5.0" });
		} finally {
			await rm(root, { recursive: true, force: true });
		}
	});

	test("leaves a job running when docker fails to answer about its helper", async () => {
		clearRefsCache();
		const { context, root } = await deps({ helperInspectError: true });
		try {
			await writeFile(
				join(root, "data", UPDATE_JOB_FILE),
				JSON.stringify(activeJob("2026-11-26T11:55:00.000Z")),
			);
			const status = await getServerUpdateStatus(context);
			expect(status.job.state).toBe("running");
			const persisted = JSON.parse(
				await readFile(join(root, "data", UPDATE_JOB_FILE), "utf8"),
			) as { state: string };
			expect(persisted.state).toBe("running");
			// Still locked: a second update must not start alongside it.
			await expect(
				startServerUpdate(context, { kind: "tag", ref: "v2.5.0" }),
			).rejects.toThrow("already running");
		} finally {
			await rm(root, { recursive: true, force: true });
		}
	});

	test("gives a just-started job time for its helper to appear", async () => {
		clearRefsCache();
		const { context, root } = await deps({ helperGone: true });
		try {
			await writeFile(
				join(root, "data", UPDATE_JOB_FILE),
				JSON.stringify(activeJob("2026-11-26T11:59:50.000Z")),
			);
			const status = await getServerUpdateStatus(context);
			expect(status.job.state).toBe("running");
		} finally {
			await rm(root, { recursive: true, force: true });
		}
	});
});

describe("update details for the admin page", () => {
	test("reports the running commit's title and whether .env pins the version", async () => {
		clearRefsCache();
		const previous = Bun.env.CODERUNNER_TAG;
		Bun.env.CODERUNNER_TAG = "v2.4.0";
		const { context, root } = await deps();
		try {
			const status = await getServerUpdateStatus({
				...context,
				activity: () => ({ activeWorkspaces: 2, activeBuilds: 1 }),
			});
			expect(status.repo.versionPinnedInEnv).toBe(true);
			expect(status.repo.commitInfo).toMatchObject({
				sha: "abc123def",
				title: "Commit abc123",
				author: "octocat",
				date: "2026-11-21T00:00:00Z",
			});
			expect(status.activity).toEqual({ activeWorkspaces: 2, activeBuilds: 1 });
		} finally {
			if (previous === undefined) delete Bun.env.CODERUNNER_TAG;
			else Bun.env.CODERUNNER_TAG = previous;
			await rm(root, { recursive: true, force: true });
		}
	});

	test("describes a release: notes, commit, and what is new since the running commit", async () => {
		clearRefsCache();
		const { context, root } = await deps();
		try {
			const result = await getRefDetails(context, {
				kind: "tag",
				ref: "v2.5.0",
			});
			expect(result.release).toMatchObject({
				name: "CodeRunner 2.5",
				notes: "## Changes\n- Faster builds",
				prerelease: false,
			});
			expect(result.commit?.sha).toBe(
				"tagcommit0000000000000000000000000000001",
			);
			expect(result.compare).toMatchObject({ status: "ahead", aheadBy: 2 });
			// Newest first.
			expect(result.compare?.commits.map((c) => c.title)).toEqual([
				"Newer change",
				"Older change",
			]);
			expect(result.error).toBeNull();
		} finally {
			await rm(root, { recursive: true, force: true });
		}
	});

	test("treats a tag without a GitHub release as having no notes", async () => {
		clearRefsCache();
		const { context, root } = await deps();
		try {
			const result = await getRefDetails(context, {
				kind: "tag",
				ref: "v2.4.0",
			});
			expect(result.release).toBeNull();
			expect(result.error).toBeNull();
		} finally {
			await rm(root, { recursive: true, force: true });
		}
	});

	test("turns an exhausted rate limit into advice to set GITHUB_TOKEN", async () => {
		clearRefsCache();
		const limited = () =>
			Promise.resolve(
				new Response("rate limited", {
					status: 403,
					headers: {
						"x-ratelimit-remaining": "0",
						"x-ratelimit-reset": "1800000000",
					},
				}),
			);
		const result = await listRemoteRefs(
			"https://github.com/mathewdunne/CodeRunner",
			limited,
		);
		expect(result.error).toContain("rate limit");
		expect(result.error).toContain("GITHUB_TOKEN");
	});

	test("caches ref lists per repository instead of across repositories", async () => {
		clearRefsCache();
		let calls = 0;
		const counting = (url: string) => {
			calls += 1;
			return githubFetch(url);
		};
		await listRemoteRefs("https://github.com/mathewdunne/CodeRunner", counting);
		await listRemoteRefs("https://github.com/mathewdunne/CodeRunner", counting);
		expect(calls).toBe(3);
		await listRemoteRefs("https://github.com/someone/Fork", counting);
		expect(calls).toBe(6);
	});

	test("records who started an update", async () => {
		clearRefsCache();
		const { context, root } = await deps();
		try {
			await startServerUpdate(
				context,
				{ kind: "tag", ref: "v2.5.0" },
				"admin@example.com",
			);
			const status = await getServerUpdateStatus(context);
			expect(status.job.requestedBy).toBe("admin@example.com");
		} finally {
			await rm(root, { recursive: true, force: true });
		}
	});

	test("a forced check bypasses caches and records when it ran", async () => {
		clearRefsCache();
		const urls: string[] = [];
		const recording = (url: string, init?: RequestInit) => {
			urls.push(url);
			expect(init?.cache === undefined || init.cache === "no-store").toBe(true);
			return githubFetch(url);
		};
		const first = await listRemoteRefs(
			"https://github.com/mathewdunne/CodeRunner",
			recording,
		);
		expect(first.checkedAt).not.toBeNull();
		await listRemoteRefs(
			"https://github.com/mathewdunne/CodeRunner",
			recording,
			{
				force: true,
			},
		);
		expect(urls).toHaveLength(6);
		expect(urls.slice(3).every((url) => /[?&]_=\d+/u.test(url))).toBe(true);
		expect(urls.slice(0, 3).some((url) => url.includes("_="))).toBe(false);
	});
});
