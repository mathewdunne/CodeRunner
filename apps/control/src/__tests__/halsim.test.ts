import { describe, expect, test } from "bun:test";
import { enableBlockedReason, HalSimBridge } from "../halsim";

class FakeWebSocket {
	readyState: number = WebSocket.CONNECTING;
	sent: string[] = [];
	private readonly listeners = new Map<string, Array<(event: any) => void>>();

	addEventListener(type: string, listener: (event: any) => void): void {
		const listeners = this.listeners.get(type) ?? [];
		listeners.push(listener);
		this.listeners.set(type, listeners);
	}

	send(data: string): void {
		this.sent.push(data);
	}

	close(): void {
		this.readyState = WebSocket.CLOSED;
		this.emit("close", { reason: "closed" });
	}

	open(): void {
		this.readyState = WebSocket.OPEN;
		this.emit("open", {});
	}

	message(data: unknown): void {
		this.emit("message", { data: JSON.stringify(data) });
	}

	private emit(type: string, event: any): void {
		for (const listener of this.listeners.get(type) ?? []) {
			listener(event);
		}
	}
}

describe("HalSimBridge", () => {
	test("shares one upstream socket for repeated ensures", () => {
		const sockets: FakeWebSocket[] = [];
		const bridge = new HalSimBridge({
			webSocketFactory: () => {
				const socket = new FakeWebSocket();
				sockets.push(socket);
				return socket as unknown as WebSocket;
			},
		});

		bridge.ensureConnected("ws_0123456789abcdef0123456789abcdef", 34000);
		bridge.ensureConnected("ws_0123456789abcdef0123456789abcdef", 34000);

		expect(sockets).toHaveLength(1);
	});

	test("updates DS state from readback and disables before mode changes", () => {
		const sockets: FakeWebSocket[] = [];
		const workspaceId = "ws_0123456789abcdef0123456789abcdef";
		const bridge = new HalSimBridge({
			webSocketFactory: () => {
				const socket = new FakeWebSocket();
				sockets.push(socket);
				return socket as unknown as WebSocket;
			},
		});

		bridge.ensureConnected(workspaceId, 34000);
		const socket = sockets[0]!;
		socket.open();
		socket.message({
			type: "DriverStation",
			device: "",
			data: {
				">enabled": true,
				">estop": false,
				">station": "blue2",
			},
		});

		expect(bridge.getSnapshot(workspaceId).driverStation).toMatchObject({
			enabled: true,
			mode: "teleop",
			alliance: "blue2",
		});

		bridge.applyDriverStationPatch(workspaceId, 34000, { mode: "auto" });
		const messages = socket.sent.map(
			(raw) => JSON.parse(raw) as { data: Record<string, unknown> },
		);

		expect(messages.at(-2)?.data).toMatchObject({
			">enabled": false,
			">new_data": true,
		});
		expect(messages.at(-1)?.data).toMatchObject({
			">robotMode": 1,
			">new_data": true,
		});
		expect(bridge.getSnapshot(workspaceId).driverStation).toMatchObject({
			enabled: false,
			mode: "auto",
		});
	});

	test("reports blue before HALSim announces a station", () => {
		const bridge = new HalSimBridge({
			webSocketFactory: () => new FakeWebSocket() as unknown as WebSocket,
		});

		expect(
			bridge.getSnapshot("ws_0123456789abcdef0123456789abcdef").driverStation
				.alliance,
		).toBe("blue1");
	});

	test('tells a robot with an "unknown" station it is blue', () => {
		const sockets: FakeWebSocket[] = [];
		const workspaceId = "ws_0123456789abcdef0123456789abcdef";
		const bridge = new HalSimBridge({
			webSocketFactory: () => {
				const socket = new FakeWebSocket();
				sockets.push(socket);
				return socket as unknown as WebSocket;
			},
		});

		bridge.ensureConnected(workspaceId, 34000);
		const socket = sockets[0]!;
		socket.open();
		socket.message({
			type: "DriverStation",
			device: "",
			data: { ">station": "red3" },
		});
		expect(bridge.getSnapshot(workspaceId).driverStation.alliance).toBe("red3");

		socket.message({
			type: "DriverStation",
			device: "",
			data: { ">station": "unknown" },
		});
		expect(JSON.parse(socket.sent.at(-1)!)).toMatchObject({
			type: "DriverStation",
			data: { ">station": "blue1", ">new_data": true },
		});
		expect(bridge.getSnapshot(workspaceId).driverStation.alliance).toBe(
			"blue1",
		);
	});

	test("alliance patch forwards the station to HALSim", () => {
		const sockets: FakeWebSocket[] = [];
		const workspaceId = "ws_0123456789abcdef0123456789abcdef";
		const bridge = new HalSimBridge({
			webSocketFactory: () => {
				const socket = new FakeWebSocket();
				sockets.push(socket);
				return socket as unknown as WebSocket;
			},
		});

		bridge.ensureConnected(workspaceId, 34000);
		const socket = sockets[0]!;
		socket.open();

		bridge.applyDriverStationPatch(workspaceId, 34000, { alliance: "red1" });

		const messages = socket.sent.map(
			(raw) => JSON.parse(raw) as { data: Record<string, unknown> },
		);
		expect(messages.at(-1)?.data).toMatchObject({
			">station": "red1",
			">new_data": true,
		});
		expect(bridge.getSnapshot(workspaceId).driverStation.alliance).toBe("red1");
	});

	test("enable sends the current mode so HALSim respects mode after restart", () => {
		const sockets: FakeWebSocket[] = [];
		const workspaceId = "ws_0123456789abcdef0123456789abcdef";
		const bridge = new HalSimBridge({
			webSocketFactory: () => {
				const socket = new FakeWebSocket();
				sockets.push(socket);
				return socket as unknown as WebSocket;
			},
		});

		bridge.ensureConnected(workspaceId, 34000);
		const socket = sockets[0]!;
		socket.open();

		bridge.applyDriverStationPatch(workspaceId, 34000, { mode: "utility" });
		socket.sent.length = 0;

		// Now enable — message must include the mode
		bridge.applyDriverStationPatch(workspaceId, 34000, { enabled: true });
		const msg = JSON.parse(socket.sent.at(-1)!) as {
			data: Record<string, unknown>;
		};
		expect(msg.data).toMatchObject({
			">enabled": true,
			">robotMode": 3,
			">new_data": true,
		});
	});

	test("applyJoystickState sends a Joystick message followed by a new_data flush", () => {
		const sockets: FakeWebSocket[] = [];
		const workspaceId = "ws_0123456789abcdef0123456789abcdef";
		const bridge = new HalSimBridge({
			webSocketFactory: () => {
				const socket = new FakeWebSocket();
				sockets.push(socket);
				return socket as unknown as WebSocket;
			},
		});

		bridge.ensureConnected(workspaceId, 34000);
		const socket = sockets[0]!;
		socket.open();
		socket.sent.length = 0;

		bridge.applyJoystickState(workspaceId, 34000, 0, {
			axes: [0.5, -1, 0, 0, 0, 0],
			buttons: [
				true,
				false,
				false,
				false,
				false,
				false,
				false,
				false,
				false,
				false,
			],
			povs: [1],
		});

		expect(socket.sent).toHaveLength(2);
		const joystick = JSON.parse(socket.sent[0]!) as {
			type: string;
			device: string;
			data: Record<string, unknown>;
		};
		expect(joystick).toMatchObject({
			type: "Joystick",
			device: "0",
			data: {
				">axes": [0.5, -1, 0, 0, 0, 0],
				">povs": [1],
			},
		});
		expect((joystick.data as { ">buttons": boolean[] })[">buttons"][0]).toBe(
			true,
		);

		const flush = JSON.parse(socket.sent[1]!) as {
			type: string;
			data: Record<string, unknown>;
		};
		expect(flush).toMatchObject({
			type: "DriverStation",
			data: { ">new_data": true },
		});
	});

	test("releaseJoystick zeroes the joystick and disables the DS", () => {
		const sockets: FakeWebSocket[] = [];
		const workspaceId = "ws_0123456789abcdef0123456789abcdef";
		const bridge = new HalSimBridge({
			webSocketFactory: () => {
				const socket = new FakeWebSocket();
				sockets.push(socket);
				return socket as unknown as WebSocket;
			},
		});

		bridge.ensureConnected(workspaceId, 34000);
		const socket = sockets[0]!;
		socket.open();

		bridge.applyDriverStationPatch(workspaceId, 34000, { enabled: true });
		socket.sent.length = 0;

		bridge.releaseJoystick(workspaceId, 34000, 0);

		const messages = socket.sent.map(
			(raw) =>
				JSON.parse(raw) as { type: string; data: Record<string, unknown> },
		);
		// First the zeroed joystick payload + flush, then the safety disable.
		expect(messages[0]).toMatchObject({
			type: "Joystick",
			data: {
				">axes": [0, 0, 0, 0, 0, 0],
				">povs": [],
			},
		});
		const zeroButtons = messages[0]?.data[">buttons"] as boolean[];
		expect(zeroButtons.every((b) => b === false)).toBe(true);

		const enabledDisable = messages.find(
			(m) => m.type === "DriverStation" && m.data[">enabled"] === false,
		);
		expect(enabledDisable).toBeDefined();
		expect(bridge.getSnapshot(workspaceId).driverStation.enabled).toBe(false);
	});
});

describe("HalSimBridge op modes", () => {
	const workspaceId = "ws_0123456789abcdef0123456789abcdef";
	// Past 2^53: these lose digits if they ever become JS numbers.
	const DRIVE = "4611686018427387905";
	const DEMO = "4611686018427387907";
	const AUTO = "2305843009213693953";
	const option = (id: string, name: string, robotMode: number) => ({
		id,
		name,
		group: "",
		description: "",
		robotMode,
	});
	const twoTeleopsOneAuto = [
		option(DRIVE, "Drive", 2),
		option(DEMO, "Demo", 2),
		option(AUTO, "Taxi", 1),
	];

	function connect() {
		const sockets: FakeWebSocket[] = [];
		const bridge = new HalSimBridge({
			webSocketFactory: () => {
				const socket = new FakeWebSocket();
				sockets.push(socket);
				return socket as unknown as WebSocket;
			},
		});
		const open = () => {
			bridge.ensureConnected(workspaceId, 34000);
			sockets.at(-1)!.open();
		};
		open();
		return {
			bridge,
			reopen: () => {
				bridge.disconnect(workspaceId);
				open();
			},
			patch: (patch: Parameters<HalSimBridge["applyDriverStationPatch"]>[2]) =>
				bridge.applyDriverStationPatch(workspaceId, 34000, patch).driverStation,
			report: (data: Record<string, unknown>) =>
				sockets.at(-1)!.message({ type: "DriverStation", device: "", data }),
			state: () => bridge.getSnapshot(workspaceId).driverStation,
			sent: () =>
				sockets
					.at(-1)!
					.sent.map(
						(raw) =>
							(JSON.parse(raw) as { data: Record<string, unknown> }).data,
					),
			clearSent: () => {
				sockets.at(-1)!.sent.length = 0;
			},
		};
	}

	test("tells the robot its mode on connect, without the 2026 flags", () => {
		const ds = connect();
		expect(ds.sent()).toEqual([
			{
				">ds": true,
				">fms": false,
				">robotMode": 2,
				">opMode": "",
				">new_data": true,
			},
		]);
		ds.patch({ mode: "utility", enabled: true });
		for (const data of ds.sent()) {
			expect(data).not.toHaveProperty(">autonomous");
			expect(data).not.toHaveProperty(">test");
		}
	});

	test("keeps its own mode when the robot reports another", () => {
		const ds = connect();
		ds.report({ ">robotMode": 0, ">autonomous": false, ">test": false });
		ds.report({ ">robotMode": 1, ">autonomous": true, ">test": false });
		expect(ds.state().mode).toBe("teleop");
	});

	test("reads op modes, keeping big IDs exact and dropping malformed ones", () => {
		const ds = connect();
		ds.report({
			"<opModes": [
				{
					id: DRIVE,
					name: "Drive",
					group: "Main",
					description: "Normal driving",
					robotMode: 2,
				},
				{ id: 5, name: "Number ID", robotMode: 2 },
				option(DEMO, "Unknown mode", 0),
				null,
			],
		});
		expect(ds.state().opModes).toEqual([
			{
				id: DRIVE,
				name: "Drive",
				group: "Main",
				description: "Normal driving",
				mode: "teleop",
			},
		]);
	});

	test("picks the only op mode in a mode, and waits when there are several", () => {
		const ds = connect();
		ds.report({ "<opModes": twoTeleopsOneAuto });
		expect(ds.state().opModeId).toBeNull();
		expect(enableBlockedReason(ds.state())).toBe("select-op-mode");
		ds.clearSent();

		expect(ds.patch({ mode: "auto" }).opModeId).toBe(AUTO);
		expect(ds.sent()).toEqual([
			{ ">robotMode": 1, ">opMode": AUTO, ">new_data": true },
		]);
		expect(enableBlockedReason(ds.state())).toBeNull();

		ds.clearSent();
		expect(ds.patch({ mode: "teleop" }).opModeId).toBeNull();
		expect(ds.sent()).toEqual([
			{ ">robotMode": 2, ">opMode": "", ">new_data": true },
		]);
		ds.patch({ mode: "utility" });
		expect(enableBlockedReason(ds.state())).toBe("no-op-modes");
	});

	test("remembers the pick for each mode, including across a robot restart", () => {
		const ds = connect();
		ds.report({ "<opModes": twoTeleopsOneAuto });
		ds.patch({ opModeId: DEMO });
		ds.patch({ mode: "auto" });
		expect(ds.patch({ mode: "teleop" }).opModeId).toBe(DEMO);

		ds.reopen();
		expect(ds.state().opModes).toEqual([]);
		ds.report({ "<opModes": [] });
		ds.report({ "<opModes": twoTeleopsOneAuto });
		expect(ds.state().opModeId).toBe(DEMO);
		expect(ds.sent().at(-1)).toMatchObject({
			">robotMode": 2,
			">opMode": DEMO,
		});
	});

	test("replaces a pick the restarted robot no longer offers with the first one shown", () => {
		const ds = connect();
		ds.report({ "<opModes": twoTeleopsOneAuto });
		ds.patch({ opModeId: DEMO });
		ds.reopen();
		ds.report({
			"<opModes": [
				{ ...option("77", "Grouped", 2), group: "Demos" },
				option(DRIVE, "Drive", 2),
			],
		});
		expect(ds.state().opModeId).toBe(DRIVE);
		expect(ds.sent().at(-1)).toMatchObject({ ">opMode": DRIVE });
	});

	test("asks again after the project is swapped", () => {
		const ds = connect();
		ds.report({ "<opModes": twoTeleopsOneAuto });
		ds.patch({ opModeId: DEMO });
		ds.bridge.forgetOpModePicks(workspaceId);
		ds.reopen();
		ds.report({ "<opModes": twoTeleopsOneAuto });
		expect(ds.state().opModeId).toBeNull();
	});

	test("rejects an op mode that isn't in the current mode", () => {
		const ds = connect();
		ds.report({ "<opModes": twoTeleopsOneAuto });
		ds.clearSent();
		expect(() => ds.patch({ opModeId: AUTO })).toThrow("not available");
		expect(() => ds.patch({ opModeId: "123" })).toThrow("not available");
		expect(ds.sent()).toEqual([]);
		expect(ds.patch({ mode: "auto", opModeId: AUTO }).opModeId).toBe(AUTO);
	});

	test("refuses to enable with nothing selected, but allows robots without op modes", () => {
		const ds = connect();
		expect(ds.patch({ enabled: true }).enabled).toBe(true);
		ds.patch({ enabled: false });

		ds.report({ "<opModes": twoTeleopsOneAuto });
		ds.clearSent();
		let status: unknown;
		try {
			ds.patch({ enabled: true });
		} catch (error) {
			status = (error as { status?: unknown }).status;
		}
		expect(status).toBe(409);
		expect(ds.sent()).toEqual([]);
		expect(ds.state().enabled).toBe(false);

		expect(ds.patch({ opModeId: DRIVE, enabled: true }).enabled).toBe(true);
		expect(ds.sent().at(-1)).toMatchObject({
			">enabled": true,
			">robotMode": 2,
			">opMode": DRIVE,
		});
	});

	test("disables before changing the op mode of an enabled robot", () => {
		const ds = connect();
		ds.report({ "<opModes": twoTeleopsOneAuto });
		ds.patch({ opModeId: DRIVE, enabled: true });
		ds.clearSent();
		expect(ds.patch({ opModeId: DEMO }).enabled).toBe(false);
		expect(ds.sent()).toEqual([
			{ ">enabled": false, ">new_data": true },
			{ ">robotMode": 2, ">opMode": DEMO, ">new_data": true },
		]);
	});

	test("disables a robot that was enabled before it listed its op modes", () => {
		const ds = connect();
		ds.patch({ enabled: true });
		ds.report({ "<opModes": twoTeleopsOneAuto });
		expect(ds.state().enabled).toBe(false);
		expect(ds.sent().at(-1)).toMatchObject({ ">enabled": false });
	});
});
