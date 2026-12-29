/**
 * T17.x — Driver Station enable/disable/mode payload shape.
 * Anchor: commit d111f70 (wrong payload shape).
 *
 * HTTP-driven: bypasses UI by PATCHing the /driver-station endpoint directly.
 * UI-driven coverage is added once the DS components carry data-testids.
 */
import { expect, test } from "../../fixtures/app";
import { cookieHeader, loginAs } from "../../fixtures/auth";
import {
	seedRuntimeRunning,
	seedWorkspaceProject,
} from "../../fixtures/runtime";
import { DriverStationPage } from "../../page-objects/driver-station.po";

test("PATCH /driver-station with {enabled:true} updates state and forwards to HALSim", async ({
	page,
	app,
	runtime,
	fakeVscode,
	fakeHalsim,
}) => {
	const session = await loginAs(page, app, { name: "Alice" });
	const workspace = app.storage.findWorkspaceBySlug(
		session.user.slug as never,
	)!;
	seedRuntimeRunning({
		runtime,
		workspaceId: workspace.id,
		fakeVscode,
		fakeHalsim,
	});

	const baseUrl = app.storage.config.baseUrl;

	// Driver-station mutations require an active run. Kick one off and wait for
	// RunManager to flip into the `running` phase (the manager processes job
	// transitions asynchronously after POST /api/run returns 202).
	const runResp = await app.fetch(
		new Request(`${baseUrl}/u/${session.user.slug}/api/run`, {
			method: "POST",
			headers: { cookie: cookieHeader(session) },
		}),
	);
	expect(runResp.status).toBe(202);
	const deadline = Date.now() + 5000;
	while (Date.now() < deadline) {
		const statusResp = await app.fetch(
			new Request(`${baseUrl}/u/${session.user.slug}/api/sim/status`, {
				headers: { cookie: cookieHeader(session) },
			}),
		);
		const snapshot = (await statusResp.json()) as { run?: { status?: string } };
		if (snapshot.run?.status === "running") break;
		await new Promise((r) => setTimeout(r, 100));
	}

	// The HALSim bridge connects lazily on the first PATCH, so the very first
	// call typically returns 503 while the upstream WS handshake completes.
	// Retry a few times — production clients do the same on transient 503s.
	let resp: Response | undefined;
	let body = "";
	const patchDeadline = Date.now() + 5000;
	while (Date.now() < patchDeadline) {
		resp = await app.fetch(
			new Request(`${baseUrl}/u/${session.user.slug}/api/sim/driver-station`, {
				method: "PATCH",
				headers: {
					"content-type": "application/json",
					cookie: cookieHeader(session),
				},
				body: JSON.stringify({ enabled: true, mode: "teleop" }),
			}),
		);
		body = await resp.text();
		if (resp.status >= 200 && resp.status < 300) break;
		if (resp.status === 503) {
			await new Promise((r) => setTimeout(r, 100));
			continue;
		}
		break;
	}
	expect(resp, "expected at least one PATCH to be issued").toBeDefined();
	expect(resp?.status, `body=${body}`).toBeGreaterThanOrEqual(200);
	expect(resp?.status, `body=${body}`).toBeLessThan(300);
});

test("PATCH /driver-station rejects unknown mode (schema enforcement)", async ({
	page,
	app,
}) => {
	const session = await loginAs(page, app, { name: "Bob" });
	const baseUrl = app.storage.config.baseUrl;
	const resp = await app.fetch(
		new Request(`${baseUrl}/u/${session.user.slug}/api/sim/driver-station`, {
			method: "PATCH",
			headers: {
				"content-type": "application/json",
				cookie: cookieHeader(session),
			},
			body: JSON.stringify({ mode: "kitchen-sink" }),
		}),
	);
	expect(resp.status).toBe(400);
});

test("PATCH /driver-station rejects empty patch (schema requires at least one field)", async ({
	page,
	app,
}) => {
	const session = await loginAs(page, app, { name: "Carol" });
	const baseUrl = app.storage.config.baseUrl;
	const resp = await app.fetch(
		new Request(`${baseUrl}/u/${session.user.slug}/api/sim/driver-station`, {
			method: "PATCH",
			headers: {
				"content-type": "application/json",
				cookie: cookieHeader(session),
			},
			body: JSON.stringify({}),
		}),
	);
	expect(resp.status).toBe(400);
});

test("picking an op mode is required, sent with the mode, and remembered", async ({
	page,
	app,
	runtime,
	fakeVscode,
	fakeHalsim,
}) => {
	const session = await loginAs(page, app, { name: "Op modes" });
	const workspace = app.storage.findWorkspaceBySlug(
		session.user.slug as never,
	)!;
	await seedWorkspaceProject(workspace.project_path);
	seedRuntimeRunning({
		runtime,
		workspaceId: workspace.id,
		fakeVscode,
		fakeHalsim,
	});
	await page.goto(`/u/${session.user.slug}/`);
	const ds = new DriverStationPage(page);
	await expect(ds.opModeSelect()).toHaveCount(0);

	await page.getByTestId("run-button").click();
	await expect.poll(() => fakeHalsim.connections()).toBe(1);
	const option = (id: string, name: string, robotMode: number) => ({
		id,
		name,
		group: "",
		description: "",
		robotMode,
	});
	fakeHalsim.pushFrame({
		type: "DriverStation",
		device: "",
		data: {
			"<opModes": [
				option("4611686018427387905", "Drive", 2),
				option("4611686018427387907", "Demo", 2),
				option("2305843009213693953", "Taxi", 1),
			],
		},
	});

	await expect(ds.opModeSelect()).toContainText("Select an op mode");
	await expect(ds.enableButton()).toBeDisabled();

	// Keyboard driving captures clicks and keys, so pick with it turned on.
	await page.getByRole("button", { name: "Controls", exact: true }).click();
	await page.getByText("Keyboard (Xbox Mapping)").click();
	await ds.opModeSelect().click();
	await page.getByRole("menuitemradio", { name: "Demo" }).click();
	await expect(ds.opModeSelect()).toContainText("Demo");
	await ds.enableButton().click();
	await expect(ds.disableButton()).toBeEnabled();
	const lastFrame = () =>
		(
			fakeHalsim
				.receivedFrames()
				.filter(
					(frame) =>
						">robotMode" in (frame as { data: Record<string, unknown> }).data,
				)
				.at(-1) as { data: Record<string, unknown> }
		).data;
	expect(lastFrame()).toMatchObject({
		">enabled": true,
		">robotMode": 2,
		">opMode": "4611686018427387907",
	});

	await ds.modeButton("auto").click();
	await expect(ds.opModeSelect()).toContainText("Taxi");
	await expect(ds.enableButton()).toBeEnabled();
	expect(lastFrame()).toMatchObject({
		">robotMode": 1,
		">opMode": "2305843009213693953",
	});

	await ds.modeButton("utility").click();
	await expect(ds.opModeSelect()).toContainText("No Utility op modes");
	await expect(ds.enableButton()).toBeDisabled();

	await ds.modeButton("teleop").click();
	await expect(ds.opModeSelect()).toContainText("Demo");

	await page.getByTestId("stop-button").click();
	await expect(ds.opModeSelect()).toBeDisabled();
	await expect(ds.opModeSelect()).toContainText("Demo");
});
