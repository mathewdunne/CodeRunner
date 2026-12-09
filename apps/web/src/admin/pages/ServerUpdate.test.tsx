import type {
	ServerUpdateRefDetails,
	ServerUpdateStatusResponse,
} from "@frc-coderunner/contracts";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, test, vi } from "vitest";
import { estimateProgress, ServerUpdate } from "./ServerUpdate";

const status: ServerUpdateStatusResponse = {
	ok: true,
	demo: false,
	repo: {
		url: "https://github.com/mathewdunne/CodeRunner",
		slug: "mathewdunne/CodeRunner",
		commit: "abc123def456",
		version: "v2.4.0",
		image: "ghcr.io/mathewdunne/coderunner-control:v2.4.0",
		imageNamespace: "ghcr.io/mathewdunne",
		mode: "prebuilt",
		source: "container",
		hostDir: "/srv/coderunner",
		updatable: true,
		versionPinnedInEnv: false,
		branch: null,
		commitInfo: {
			sha: "abc123def456",
			title: "Fix gamepad deadzone",
			author: "mathew",
			date: "2026-11-20T00:00:00.000Z",
			url: "https://github.com/mathewdunne/CodeRunner/commit/abc123def456",
		},
	},
	refs: {
		tags: ["v2.5.0", "v2.4.0"],
		branches: ["main", "dev"],
		commits: {
			"tag:v2.5.0": "tagcommit0000000000000000000000000000001",
			"tag:v2.4.0": "abc123def456",
			"branch:dev": "branchcommit00000000000000000000000000001",
		},
		latest: "v2.5.0",
		error: null,
		checkedAt: new Date(Date.now() - 120_000).toISOString(),
	},
	job: {
		id: null,
		state: "idle",
		kind: null,
		ref: null,
		commit: null,
		startedAt: null,
		finishedAt: null,
		message: null,
		requestedBy: null,
		steps: [],
		log: [],
	},
	restartExpected: false,
	activity: { activeWorkspaces: 0, activeBuilds: 0 },
};

function details(
	kind: "tag" | "branch",
	ref: string,
	overrides: Partial<ServerUpdateRefDetails> = {},
): ServerUpdateRefDetails {
	return {
		ok: true,
		kind,
		ref,
		commit: {
			sha: `${ref}-sha0000`,
			title: `Head of ${ref}`,
			author: "octo",
			date: "2026-11-25T00:00:00.000Z",
			url: null,
		},
		release:
			kind === "tag"
				? {
						name: `CodeRunner ${ref}`,
						notes: "- Faster builds\n- New lessons",
						publishedAt: "2026-11-25T00:00:00.000Z",
						prerelease: false,
						url: `https://github.com/mathewdunne/CodeRunner/releases/tag/${ref}`,
					}
				: null,
		compare: {
			status: "ahead",
			aheadBy: 2,
			behindBy: 0,
			commits: [
				{
					sha: "c2",
					title: "Add lesson picker",
					author: "octo",
					date: null,
					url: null,
				},
				{
					sha: "c1",
					title: "Speed up builds",
					author: "octo",
					date: null,
					url: null,
				},
			],
			url: "https://github.com/mathewdunne/CodeRunner/compare/a...b",
		},
		error: null,
		...overrides,
	};
}

type Routes = {
	status?: () => Promise<unknown> | unknown;
	details?: (kind: "tag" | "branch", ref: string) => ServerUpdateRefDetails;
	post?: () => unknown;
};

function mockFetch(routes: Routes = {}) {
	const fn = vi.fn(
		(input: string | URL | Request, init?: RequestInit): Promise<unknown> => {
			const url = String(input);
			const ok = (body: unknown, code = 200) =>
				Promise.resolve({
					ok: code < 400,
					status: code,
					json: () => Promise.resolve(body),
				});
			if (init?.method === "POST")
				return ok(routes.post?.() ?? { ok: true }, 202);
			if (url.startsWith("/admin/server-update/ref")) {
				const params = new URL(url, "http://x").searchParams;
				const kind = params.get("kind") as "tag" | "branch";
				const ref = params.get("ref") ?? "";
				return ok((routes.details ?? details)(kind, ref));
			}
			return Promise.resolve(routes.status?.() ?? status).then((body) =>
				body instanceof Error ? Promise.reject(body) : ok(body),
			);
		},
	);
	vi.stubGlobal("fetch", fn);
	return fn;
}

afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

describe("ServerUpdate", () => {
	test("shows what is running and that a newer release exists", async () => {
		mockFetch();
		render(<ServerUpdate />);

		expect(
			await screen.findByTestId("update-running-version"),
		).toHaveTextContent("v2.4.0");
		expect(screen.getByText("Release")).toBeInTheDocument();
		expect(screen.getByTestId("update-available")).toHaveTextContent(
			"Update available: v2.5.0",
		);
		expect(screen.getByTestId("update-current-commit")).toHaveTextContent(
			"Fix gamepad deadzone",
		);
		expect(screen.getByTestId("update-current-commit")).toHaveTextContent(
			"abc123d",
		);
		// Nobody is active, so the card says nothing about interruptions.
		expect(screen.queryByTestId("update-activity")).toBeNull();
		// Registry internals are not end-user information.
		expect(screen.queryByText(/ghcr\.io/u)).toBeNull();
	});

	test("explains what the selected release changes", async () => {
		mockFetch();
		render(<ServerUpdate />);

		const panel = await screen.findByTestId("update-ref-details");
		expect(within(panel).getByTestId("update-compare")).toHaveTextContent(
			"2 commits newer than what's running",
		);
		expect(within(panel).getByText("CodeRunner v2.5.0")).toBeInTheDocument();
		expect(within(panel).getByTestId("update-release-notes")).toHaveTextContent(
			"Faster builds",
		);
		expect(within(panel).getByTestId("update-new-commits")).toHaveTextContent(
			"Add lesson picker",
		);
		expect(
			within(panel).getByTestId("update-selected-commit"),
		).toHaveTextContent("Head of v2.5.0");
		expect(screen.getByTestId("update-plan")).toHaveTextContent(
			"Pulls the prebuilt images",
		);
	});

	test("searches one list of releases and branches and posts the choice", async () => {
		const user = userEvent.setup();
		const fetchMock = mockFetch();
		vi.spyOn(window, "confirm").mockReturnValue(true);
		render(<ServerUpdate />);

		await waitFor(() =>
			expect(screen.getByTestId("update-ref-picker")).toHaveTextContent(
				"v2.5.0",
			),
		);
		await user.click(screen.getByTestId("update-ref-picker"));
		expect(
			screen.getByRole("group", { name: /Releases/u }),
		).toBeInTheDocument();
		expect(
			screen.getByRole("group", { name: /Branches/u }),
		).toBeInTheDocument();
		expect(screen.getByRole("option", { name: /v2\.4\.0/u })).toHaveTextContent(
			"Current",
		);
		expect(screen.getByRole("option", { name: /v2\.5\.0/u })).toHaveTextContent(
			"Latest",
		);
		await user.type(screen.getByTestId("update-ref-search"), "de");
		expect(screen.queryByRole("group", { name: /Releases/u })).toBeNull();
		expect(screen.getAllByRole("option")).toHaveLength(1);
		await user.keyboard("{Enter}");
		expect(screen.queryByRole("listbox")).toBeNull();
		expect(screen.getByTestId("update-ref-picker")).toHaveTextContent("dev");
		expect(screen.getByTestId("update-plan")).toHaveTextContent(
			"Builds both images on this server",
		);
		// The icon marks it as a branch; no "branch" word next to the name.
		expect(screen.getByTestId("update-ref-picker")).not.toHaveTextContent(
			/\b(branch|release)\b/u,
		);

		await user.click(screen.getByTestId("update-submit"));
		await waitFor(() => {
			const post = fetchMock.mock.calls.find(
				(call) => (call[1] as RequestInit | undefined)?.method === "POST",
			);
			expect(JSON.parse(String(post?.[1]?.body))).toEqual({
				kind: "branch",
				ref: "dev",
			});
		});
		expect(window.confirm).toHaveBeenCalledWith(
			expect.stringContaining("branch dev"),
		);
	});

	test("recommends the newest stable release, never a pre-release", async () => {
		const user = userEvent.setup();
		mockFetch({
			status: () => ({
				...status,
				refs: {
					...status.refs,
					// v2.6.0 was tagged off main, so GitHub published it as a
					// pre-release and Latest stays on v2.5.0.
					tags: ["v2.6.0", "v2.6.0-rc.1", "v2.5.0", "v2.4.0"],
				},
			}),
		});
		render(<ServerUpdate />);

		expect(await screen.findByTestId("update-available")).toHaveTextContent(
			"Update available: v2.5.0",
		);
		await waitFor(() =>
			expect(screen.getByTestId("update-ref-picker")).toHaveTextContent(
				"v2.5.0",
			),
		);
		await user.click(screen.getByTestId("update-ref-picker"));
		// Still listed, so they can be chosen deliberately, but not marked Latest.
		expect(
			screen.getByRole("option", { name: /v2\.6\.0-rc\.1/u }),
		).not.toHaveTextContent("Latest");
		expect(
			screen.getByRole("option", { name: /^v2\.6\.0\b(?!-)/u }),
		).not.toHaveTextContent("Latest");
		expect(screen.getByRole("option", { name: /v2\.5\.0/u })).toHaveTextContent(
			"Latest",
		);
	});

	test("is up to date on the newest stable release despite a newer pre-release", async () => {
		mockFetch({
			status: () => ({
				...status,
				repo: {
					...status.repo,
					version: "v2.5.0",
					image: "ghcr.io/mathewdunne/coderunner-control:v2.5.0",
				},
				refs: {
					...status.refs,
					tags: ["v2.6.0-rc.1", "v2.5.0", "v2.4.0"],
					commits: {
						...status.refs.commits,
						"tag:v2.5.0": "abc123def456",
						"tag:v2.4.0": "oldcommit",
					},
				},
			}),
		});
		render(<ServerUpdate />);

		expect(await screen.findByText("Up to date")).toBeInTheDocument();
		expect(screen.queryByTestId("update-available")).toBeNull();
	});

	test("does not offer Latest as an update to a newer running pre-release", async () => {
		mockFetch({
			status: () => ({
				...status,
				repo: {
					...status.repo,
					version: "v2.6.0-rc.1",
					image: "ghcr.io/mathewdunne/coderunner-control:v2.6.0-rc.1",
				},
				refs: {
					...status.refs,
					tags: ["v2.6.0-rc.1", "v2.5.0", "v2.4.0"],
					commits: {
						...status.refs.commits,
						"tag:v2.6.0-rc.1": "abc123def456",
						"tag:v2.5.0": "stablecommit",
					},
				},
			}),
		});
		render(<ServerUpdate />);

		expect(await screen.findByText("Release")).toBeInTheDocument();
		expect(screen.queryByTestId("update-available")).toBeNull();
	});

	test("warns about a downgrade and about active students", async () => {
		const user = userEvent.setup();
		mockFetch({
			status: () => ({
				...status,
				activity: { activeWorkspaces: 3, activeBuilds: 1 },
			}),
			details: (kind, ref) =>
				details(kind, ref, {
					compare: {
						status: "behind",
						aheadBy: 0,
						behindBy: 4,
						commits: [],
						url: "https://github.com/mathewdunne/CodeRunner/compare/x...y",
					},
				}),
		});
		const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
		render(<ServerUpdate />);

		expect(await screen.findByTestId("update-compare")).toHaveTextContent(
			"downgrade that removes 4 commits",
		);
		expect(screen.getByTestId("update-activity")).toHaveTextContent(
			"3 students are active and 1 build is running",
		);
		await user.click(screen.getByTestId("update-submit"));
		expect(confirm).toHaveBeenCalledWith(
			expect.stringMatching(/downgrade.*3 active students/u),
		);
	});

	test("labels a branch build and a legacy .env pin", async () => {
		mockFetch({
			status: () => ({
				...status,
				repo: {
					...status.repo,
					version: "branch-dev",
					mode: "source",
					versionPinnedInEnv: true,
				},
			}),
		});
		render(<ServerUpdate />);
		expect(
			await screen.findByTestId("update-running-version"),
		).toHaveTextContent("dev");
		expect(screen.getByText("Branch build")).toBeInTheDocument();
		expect(screen.queryByTestId("update-available")).toBeNull();
		expect(screen.getByTestId("update-legacy")).toHaveTextContent(
			"CODERUNNER_TAG",
		);
	});

	test("keeps updates read-only when no host checkout is detected", async () => {
		mockFetch({
			status: () => ({
				...status,
				repo: { ...status.repo, hostDir: null, updatable: false },
			}),
		});
		render(<ServerUpdate />);
		expect(await screen.findByTestId("update-submit")).toBeDisabled();
		expect(screen.getByTestId("update-ref-picker")).toBeDisabled();
		expect(
			screen.getByText(/Updates need the server's git checkout/u),
		).toBeInTheDocument();
	});

	test("shows a read-only mock in demo mode", async () => {
		mockFetch({
			status: () => ({
				...status,
				demo: true,
				repo: {
					...status.repo,
					source: "local" as const,
					updatable: false,
				},
			}),
		});
		render(<ServerUpdate />);
		expect(
			await screen.findByText(/Demo mode is showing sample values/u),
		).toBeInTheDocument();
		expect(screen.getByTestId("update-submit")).toBeDisabled();
		expect(screen.queryByTestId("update-check")).toBeNull();
	});

	test("explains that a from-source dev run is read-only", async () => {
		mockFetch({
			status: () => ({
				...status,
				repo: {
					...status.repo,
					source: "local" as const,
					hostDir: "/work/CodeRunner",
					updatable: false,
				},
			}),
		});
		render(<ServerUpdate />);
		expect(await screen.findByText(/Running from source/u)).toBeInTheDocument();
		expect(screen.getByTestId("update-submit")).toBeDisabled();
	});

	test("shows progress, who started it, and the command log while running", async () => {
		mockFetch({
			status: () => ({
				...status,
				restartExpected: true,
				job: {
					...status.job,
					id: "job1",
					state: "running",
					kind: "tag",
					ref: "v2.5.0",
					commit: "abc123def4567890",
					requestedBy: "admin@example.com",
					startedAt: new Date(Date.now() - 65_000).toISOString(),
					message: "#9 [stage-1 6/9] RUN bun install 34.8s",
					steps: [
						{ label: "Prepare checkout", state: "done", detail: null },
						{ label: "Build or pull images", state: "running", detail: null },
						{
							label: "Recreate Compose services",
							state: "pending",
							detail: null,
						},
					],
					log: [
						{
							at: "2026-11-27T04:00:00.000Z",
							kind: "command",
							text: "$ git fetch --prune --tags --force origin",
						},
					],
				},
			}),
		});
		render(<ServerUpdate />);

		const active = await screen.findByTestId("update-active-status");
		expect(active).toHaveTextContent("Updating to release v2.5.0");
		expect(active).toHaveTextContent("abc123def456");
		expect(active).toHaveTextContent("started by admin@example.com");
		expect(active.querySelector("svg")).toHaveClass("animate-spin");
		// One overall bar instead of the raw build step, with the timer to its left.
		const bar = screen.getByRole("progressbar", { name: "Update progress" });
		expect(Number(bar.getAttribute("aria-valuenow"))).toBeGreaterThan(0);
		expect(active).not.toHaveTextContent("RUN bun install");
		expect(bar).toHaveAttribute(
			"title",
			"#9 [stage-1 6/9] RUN bun install 34.8s",
		);
		// Order: timer, then the percentage, then a bar of limited width.
		const timer = screen.getByTestId("update-elapsed");
		const percent = screen.getByTestId("update-percent");
		expect(timer).toHaveTextContent(/1m/u);
		expect(percent).toHaveTextContent(`${bar.getAttribute("aria-valuenow")}%`);
		const follows = (a: Element, b: Element) =>
			Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
		expect(follows(timer, percent)).toBe(true);
		expect(follows(percent, bar)).toBe(true);
		expect(bar.className).toContain("max-w-xs");
		expect(screen.getByTestId("update-submit")).toBeDisabled();
		expect(screen.getByTestId("update-command-log")).toHaveTextContent(
			"$ git fetch --prune --tags --force origin",
		);
	});

	test("keeps the page and says it is reconnecting when a poll fails mid-update", async () => {
		const running = {
			...status,
			job: {
				...status.job,
				id: "job1",
				state: "running" as const,
				kind: "tag" as const,
				ref: "v2.5.0",
				startedAt: new Date().toISOString(),
			},
		};
		let calls = 0;
		mockFetch({
			status: () => {
				calls += 1;
				return calls > 1 ? new Error("Failed to fetch") : running;
			},
		});
		vi.useFakeTimers({ shouldAdvanceTime: true });
		try {
			render(<ServerUpdate />);
			await screen.findByTestId("update-active-status");
			await vi.advanceTimersByTimeAsync(3500);
			expect(await screen.findByTestId("update-poll-error")).toHaveTextContent(
				"Reconnecting",
			);
			expect(screen.getByTestId("update-active-status")).toBeInTheDocument();
		} finally {
			vi.useRealTimers();
		}
	});

	test("reports the last update's result, who ran it, and how long it took", async () => {
		mockFetch({
			status: () => ({
				...status,
				job: {
					...status.job,
					id: "job1",
					state: "failed" as const,
					kind: "branch" as const,
					ref: "dev",
					requestedBy: "admin@example.com",
					startedAt: "2026-11-26T12:00:00.000Z",
					finishedAt: "2026-11-26T12:01:32.000Z",
					message:
						"The new control container did not become healthy. Rolled back to v2.4.0.",
				},
			}),
		});
		render(<ServerUpdate />);
		// A failed attempt at another branch names it; the result, age,
		// duration, and admin follow.
		expect(await screen.findByTestId("update-last")).toHaveTextContent(
			/^Failed, rolled back · branch dev · .+ · 1m 32s · admin@example\.com$/u,
		);
		expect(screen.getByTestId("update-failed")).toHaveTextContent(
			"The new control container did not become healthy. Rolled back to v2.4.0.",
		);
		// Said once, inside the card; no second "Last update" banner.
		expect(screen.getAllByText(/Last update/u)).toHaveLength(1);
		expect(screen.queryByText("Server checkout")).toBeNull();
	});

	test("doesn't repeat the version when the last update succeeded", async () => {
		mockFetch({
			status: () => ({
				...status,
				job: {
					...status.job,
					id: "job1",
					state: "succeeded" as const,
					kind: "tag" as const,
					ref: "v2.4.0",
					requestedBy: "admin@example.com",
					startedAt: "2026-11-26T12:00:00.000Z",
					finishedAt: "2026-11-26T12:00:45.000Z",
					message: "Now running release v2.4.0.",
				},
			}),
		});
		render(<ServerUpdate />);
		const last = await screen.findByTestId("update-last");
		expect(last).toHaveTextContent(
			/^Succeeded · .+ · 45s · admin@example\.com$/u,
		);
		expect(last).not.toHaveTextContent("v2.4.0");
	});

	describe("names a build tagged latest by its branch", () => {
		const latest = (repo: Partial<ServerUpdateStatusResponse["repo"]>) => ({
			...status,
			repo: {
				...status.repo,
				version: "latest",
				mode: "unknown" as const,
				...repo,
			},
			refs: {
				...status.refs,
				commits: {
					...status.refs.commits,
					"branch:main": "maincommit",
					"branch:dev": "devcommit",
				},
			},
		});

		test("from the build's branch label", async () => {
			mockFetch({ status: () => latest({ branch: "dev", commit: "abc" }) });
			render(<ServerUpdate />);
			expect(
				await screen.findByTestId("update-running-version"),
			).toHaveTextContent("dev");
			expect(screen.getByText("Branch build")).toBeInTheDocument();
			expect(screen.getByTestId("update-running-hint")).toHaveTextContent(
				"Image tag latest",
			);
			const user = userEvent.setup();
			await user.click(screen.getByTestId("update-ref-picker"));
			expect(screen.getByRole("option", { name: /^dev/u })).toHaveTextContent(
				"Current",
			);
		});

		test("by matching the running commit when the build has no label", async () => {
			mockFetch({ status: () => latest({ commit: "maincommit" }) });
			render(<ServerUpdate />);
			expect(
				await screen.findByTestId("update-running-version"),
			).toHaveTextContent("main");
			expect(screen.getByTestId("update-running-hint")).toHaveTextContent(
				"Matched by commit",
			);
		});

		test("lists every branch that points at the running commit", async () => {
			const status = latest({ commit: "samecommit" });
			status.refs.commits["branch:main"] = "samecommit";
			status.refs.commits["branch:dev"] = "samecommit";
			mockFetch({ status: () => status });
			render(<ServerUpdate />);
			expect(
				await screen.findByTestId("update-running-version"),
			).toHaveTextContent("main / dev");
			expect(screen.getByTestId("update-running-hint")).toHaveTextContent(
				"Several branches point at this commit",
			);
		});

		test("says plainly when the branch can't be resolved", async () => {
			mockFetch({ status: () => latest({ commit: "oldcommit" }) });
			render(<ServerUpdate />);
			expect(
				await screen.findByTestId("update-running-version"),
			).toHaveTextContent("latest");
			expect(screen.getByTestId("update-running-hint")).toHaveTextContent(
				"can't be resolved",
			);
		});
	});

	test("doesn't repeat the deployed commit when it heads the What's new list", async () => {
		mockFetch({
			details: (kind, ref) => {
				const base = details(kind, ref);
				return { ...base, commit: base.compare!.commits[0]! };
			},
		});
		render(<ServerUpdate />);
		expect(await screen.findByTestId("update-new-commits")).toHaveTextContent(
			"Add lesson picker",
		);
		expect(screen.queryByTestId("update-selected-commit")).toBeNull();
	});

	test("checks for updates from beside the picker and reloads the selection's details", async () => {
		const user = userEvent.setup();
		const fetchMock = mockFetch();
		render(<ServerUpdate />);
		await screen.findByTestId("update-ref-details");
		expect(screen.getByTestId("update-checked-at")).toHaveTextContent(
			"Versions checked 2 minutes ago",
		);
		const detailCalls = () =>
			fetchMock.mock.calls.filter((call) =>
				String(call[0]).startsWith("/admin/server-update/ref"),
			).length;
		const before = detailCalls();
		const check = screen.getByTestId("update-check");
		// Lives in the same row as the version picker.
		expect(check.parentElement).toContainElement(
			screen.getByTestId("update-ref-picker"),
		);
		await user.click(check);
		await waitFor(() => expect(detailCalls()).toBeGreaterThan(before));
		expect(
			fetchMock.mock.calls.some(
				(call) => String(call[0]) === "/admin/server-update?refresh=1",
			),
		).toBe(true);
	});

	test("moves off a selected tag that a check for updates no longer lists", async () => {
		const user = userEvent.setup();
		let deleted = false;
		mockFetch({
			status: () =>
				deleted
					? status
					: {
							...status,
							refs: {
								...status.refs,
								tags: ["v9.0.5", ...status.refs.tags],
								latest: "v9.0.5",
							},
						},
		});
		render(<ServerUpdate />);
		await waitFor(() =>
			expect(screen.getByTestId("update-ref-picker")).toHaveTextContent(
				"v9.0.5",
			),
		);

		deleted = true;
		await user.click(screen.getByTestId("update-check"));
		await waitFor(() =>
			expect(screen.getByTestId("update-ref-picker")).toHaveTextContent(
				"v2.5.0",
			),
		);
	});

	test("keeps a selection that is still listed after a check", async () => {
		const user = userEvent.setup();
		mockFetch();
		render(<ServerUpdate />);
		await waitFor(() =>
			expect(screen.getByTestId("update-ref-picker")).toHaveTextContent(
				"v2.5.0",
			),
		);
		await user.click(screen.getByTestId("update-ref-picker"));
		await user.click(screen.getByRole("option", { name: /^dev/u }));

		await user.click(screen.getByTestId("update-check"));
		await waitFor(() =>
			expect(screen.getByTestId("update-check")).not.toBeDisabled(),
		);
		expect(screen.getByTestId("update-ref-picker")).toHaveTextContent("dev");
	});

	test("keeps the branch plan to one short line", async () => {
		const user = userEvent.setup();
		mockFetch();
		render(<ServerUpdate />);
		await user.click(await screen.findByTestId("update-ref-picker"));
		await user.click(screen.getByRole("option", { name: /^dev/u }));
		expect(screen.getByTestId("update-plan")).toHaveTextContent(
			"Builds both images on this server, which takes 10+ minutes.",
		);
		expect(screen.getByTestId("update-plan")).not.toHaveTextContent(
			"docker compose",
		);
	});

	test("says nothing about picking the version that's already running", async () => {
		mockFetch({
			details: (kind, ref) =>
				details(kind, ref, {
					release: null,
					compare: {
						status: "identical",
						aheadBy: 0,
						behindBy: 0,
						commits: [],
						url: null,
					},
				}),
		});
		render(<ServerUpdate />);
		await screen.findByTestId("update-plan");
		await waitFor(() =>
			expect(screen.queryByText(/Loading version details/u)).toBeNull(),
		);
		expect(screen.queryByTestId("update-compare")).toBeNull();
		expect(screen.queryByText(/Same code/u)).toBeNull();
		expect(screen.queryByTestId("update-ref-details")).toBeNull();
	});

	describe("overall update progress", () => {
		const step = (state: "pending" | "running" | "done") => ({
			label: "",
			state,
			detail: null,
		});
		const job = (
			overrides: Partial<Parameters<typeof estimateProgress>[0]>,
		) => ({
			state: "running" as const,
			kind: "branch" as const,
			steps: [step("done"), step("running"), step("pending")],
			message: null,
			log: [],
			...overrides,
		});

		test("grows through a branch build's two image builds", () => {
			const early = estimateProgress(
				job({ message: "[ascope-build 2/10] RUN apt-get" }),
			);
			const late = estimateProgress(
				job({ message: "[stage-5 9/10] COPY dist" }),
			);
			const workspace = estimateProgress(
				job({
					message: "[stage-2 3/12] RUN gradle",
					log: [
						{
							at: "",
							kind: "command",
							text: "$ bun run docker:build:workspace",
						},
					],
				}),
			);
			expect(early).toBeLessThan(late);
			expect(late).toBeLessThan(workspace);
			expect(workspace).toBeLessThan(0.9);
		});

		test("weights a release toward downloading and restarting", () => {
			const pulling = estimateProgress(job({ kind: "tag" }));
			const restarting = estimateProgress(
				job({
					kind: "tag",
					steps: [step("done"), step("done"), step("running")],
					message: "Waiting for control to become healthy (running/starting)",
				}),
			);
			expect(pulling).toBeCloseTo(0.1 + 0.5 * 0.15);
			expect(restarting).toBeCloseTo(0.6 + 0.4 * 0.6);
		});

		test("never shows 0 or 100% while running", () => {
			expect(estimateProgress(job({ state: "starting" }))).toBe(0.02);
			expect(
				estimateProgress(
					job({ steps: [step("done"), step("done"), step("done")] }),
				),
			).toBe(0.99);
		});
	});
});
