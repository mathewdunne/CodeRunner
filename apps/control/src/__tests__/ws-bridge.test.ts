import { describe, expect, test } from "bun:test";
import type { WorkspaceId } from "@frc-coderunner/contracts";
import { HalSimBridge } from "../halsim";
import { Nt4AutoChooserBridge } from "../nt4-auto";

const workspaceId: WorkspaceId = "ws_0123456789abcdef0123456789abcdef";

class FakeWebSocket extends EventTarget {
	readyState: number = WebSocket.CONNECTING;

	send(): void {}

	close(): void {
		this.readyState = WebSocket.CLOSED;
	}
}

type Listener = (event: { data?: unknown }) => void;

/** A socket whose listeners are called directly, so what they throw surfaces. */
function connect(kind: "halsim" | "nt4") {
	const listeners = new Map<string, Listener>();
	const socket = new FakeWebSocket();
	socket.addEventListener = ((type: string, listener: Listener) => {
		listeners.set(type, listener);
	}) as unknown as FakeWebSocket["addEventListener"];
	const webSocketFactory = () => socket as unknown as WebSocket;
	const bridge =
		kind === "halsim"
			? new HalSimBridge({ webSocketFactory })
			: new Nt4AutoChooserBridge({ webSocketFactory });
	bridge.ensureConnected(workspaceId, 34000);
	return {
		socket,
		bridge,
		emit: (type: string, data?: unknown) => listeners.get(type)?.({ data }),
	};
}

// An exception out of a socket listener is uncaught, which ends the control
// plane for every student, and student code decides what these sockets send.
describe("frames from a student's container", () => {
	test.each([
		["halsim", "null"],
		["halsim", '{"type":"DriverStation","device":"","data":null}'],
		["nt4", "not json"],
		["nt4", "[null]"],
		["nt4", '[{"method":"announce"}]'],
	] as const)("%s drops %s without throwing", (kind, frame) => {
		const { socket, emit } = connect(kind);
		socket.readyState = WebSocket.OPEN;
		emit("open");
		expect(() => emit("message", frame)).not.toThrow();
	});

	test("a valid frame still applies after a bad one", () => {
		const { socket, bridge, emit } = connect("halsim");
		socket.readyState = WebSocket.OPEN;
		emit("open");
		emit("message", "null");
		emit(
			"message",
			JSON.stringify({
				type: "DriverStation",
				device: "",
				data: { "<>enabled": true },
			}),
		);
		expect(
			(bridge as HalSimBridge).getSnapshot(workspaceId).driverStation.enabled,
		).toBe(true);
	});

	test.each(["halsim", "nt4"] as const)(
		"%s survives a socket that closed before its open handler ran",
		(kind) => {
			const { socket, emit } = connect(kind);
			socket.readyState = WebSocket.CLOSED;
			expect(() => emit("open")).not.toThrow();
		},
	);
});
