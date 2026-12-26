import type { WorkspaceId } from "@frc-coderunner/contracts";
import type { ControlConfigInput } from "../config";
import type { DockerRunner, LocalDockerRuntimeProvider } from "../containers";
import type { GamepadSessions } from "../gamepad";
import type { HalSimBridge, HalSimWebSocketFactory } from "../halsim";
import type { IdleManager } from "../idle";
import type { ImportManager } from "../imports";
import type {
	Nt4AutoChooserBridge,
	Nt4AutoWebSocketFactory,
} from "../nt4-auto";
import type { RunCommandFactory, RunConnection, RunManager } from "../runs";
import type { WorkspaceRuntimeProvider } from "../runtime";
import type { AppStorage, AuthContext } from "../storage";

export type HttpFetch = (
	input: string | URL | Request,
	init?: RequestInit & { decompress?: boolean },
) => Promise<Response>;

export type BunUpgradeServer = {
	upgrade(
		request: Request,
		options: { data: SocketData; headers?: HeadersInit },
	): boolean;
	/** Bun's socket address for the request; absent in tests. */
	requestIP?(request: Request): { address: string } | null;
};

export type ControlApp = {
	fetch(request: Request, server?: BunUpgradeServer): Promise<Response>;
	websocket: {
		closeWorkspaceSockets(workspaceId: WorkspaceId): void;
		open(ws: AppSocket): void;
		message(ws: AppSocket, message: string | ArrayBuffer | Uint8Array): void;
		close(ws: AppSocket): void;
	};
	storage: AppStorage;
	runtime: WorkspaceRuntimeProvider;
	containers: LocalDockerRuntimeProvider;
	halsim: HalSimBridge;
	gamepad: GamepadSessions;
	nt4Auto: Nt4AutoChooserBridge;
	runs: RunManager;
	imports: ImportManager;
	idle: IdleManager;
	close(): void;
};

export type ControlAppOptions = ControlConfigInput & {
	runtimeProvider?: WorkspaceRuntimeProvider | undefined;
	dockerRunner?: DockerRunner | undefined;
	portAvailable?: ((port: number) => Promise<boolean>) | undefined;
	blockDevices?: string[] | undefined;
	upstreamFetch?: HttpFetch | undefined;
	/** Transport for checking that a workspace's editor is up. */
	editorFetch?: HttpFetch | undefined;
	/** Fake GitHub API transport for admin server-update tests. */
	serverUpdateFetch?: HttpFetch | undefined;
	runCommandFactory?: RunCommandFactory | undefined;
	halsimWebSocketFactory?: HalSimWebSocketFactory | undefined;
	nt4AutoWebSocketFactory?: Nt4AutoWebSocketFactory | undefined;
};

export type RunSocketData = {
	kind: "run";
	workspace: AuthContext["workspace"];
	connection?: RunConnection | undefined;
	/** Server-side timer pushing sim-status/auto-choosers snapshots. */
	snapshotTimer?: ReturnType<typeof setInterval> | undefined;
	snapshotInFlight?: boolean | undefined;
	/** Last JSON sent per message type, so unchanged snapshots are skipped. */
	lastSnapshots?: Map<string, string> | undefined;
};

// Defensive cap on per-socket message buffering while waiting for upstream
// to open. A misbehaving sim that accepts TCP but never finishes the WS
// handshake would otherwise let the browser flood control-plane memory.
export const PROXY_PENDING_LIMIT = 256;

export type Nt4SocketData = {
	kind: "nt4";
	upstreamUrl: string;
	protocols: string[];
	upstream?: WebSocket | undefined;
	upstreamOpen: boolean;
	pendingMessages: Array<string | ArrayBuffer | Uint8Array>;
};

export type VscodeSocketData = {
	kind: "vscode";
	upstreamUrl: string;
	protocols: string[];
	upstream?: WebSocket | undefined;
	upstreamOpen: boolean;
	pendingMessages: Array<string | ArrayBuffer | Uint8Array>;
};

export type HalSimSocketData = {
	kind: "halsim";
	upstreamUrl: string;
	protocols: string[];
	upstream?: WebSocket | undefined;
	upstreamOpen: boolean;
	pendingMessages: Array<string | ArrayBuffer | Uint8Array>;
};

export type ImportSocketData = {
	kind: "import";
	workspace: AuthContext["workspace"];
	userId: string;
};

export type LessonLoadSocketData = {
	kind: "lesson-load";
	workspace: AuthContext["workspace"];
	userId: string;
};

export type GamepadSocketData = {
	kind: "gamepad";
	workspace: AuthContext["workspace"];
};

export type SocketData =
	| RunSocketData
	| Nt4SocketData
	| VscodeSocketData
	| HalSimSocketData
	| ImportSocketData
	| LessonLoadSocketData
	| GamepadSocketData;

export type AppSocket = {
	data: SocketData;
	send(data: string): unknown;
	send(data: ArrayBuffer | Uint8Array): unknown;
	close(code?: number, reason?: string): unknown;
};
