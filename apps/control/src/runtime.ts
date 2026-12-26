import type { ContainerState, WorkspaceId } from "@frc-coderunner/contracts";

export type ExecResult = {
	exitCode: number;
	stdout: string;
	stderr: string;
};

export type ExecOptions = {
	timeoutMs?: number | undefined;
};

export type WorkspaceRuntimeExit = {
	code: number | null;
	signal: string | null;
};

export type WorkspaceRuntimeCommand = {
	stdout: ReadableStream<Uint8Array> | null;
	stderr: ReadableStream<Uint8Array> | null;
	exited: Promise<WorkspaceRuntimeExit>;
	kill(signal?: string): void;
};

export type WorkspaceRuntime = {
	workspaceId: WorkspaceId;
	state: ContainerState;
	image: string;
	runtimeName: string | null;
	ports: {
		nt4: number | null;
		vscode: number | null;
		halsim: number | null;
	};
	endpoints: {
		vscode: {
			httpBaseUrl: string;
			wsBaseUrl: string;
			basePath: string;
		} | null;
		nt4: {
			httpUrl: string;
			wsUrl: string;
		} | null;
		halsim: {
			wsUrl: string;
		} | null;
	};
	lastUsedAt: string | null;
	error: string | null;
};

export type ManagedWorkspaceRuntime = {
	name: string;
	id: string | null;
	workspaceId: string | null;
	role: string | null;
	state: string | null;
	cpuPercent: number | null;
	memoryUsage: string | null;
	memoryLimit: string | null;
	memoryPercent: number | null;
};

export type WaitUntilReadyOptions = {
	/** Called once if the workspace is not ready yet. */
	onWaiting?: (() => void) | undefined;
	isCanceled?: (() => boolean) | undefined;
};

export const WORKSPACE_NOT_READY_MESSAGE =
	"Your workspace did not finish starting. Try again in a minute, or ask an admin to restart it.";

export interface WorkspaceRuntimeProvider {
	ensureWorkspaceRunning(workspaceId: WorkspaceId): Promise<WorkspaceRuntime>;
	/**
	 * Wait until a running workspace has finished starting. Before that its files
	 * may belong to the wrong user and its Gradle cache may be half copied, so
	 * nothing may build in it or replace its project. False if it never got ready
	 * or `isCanceled` returned true.
	 */
	waitUntilReady(
		runtime: WorkspaceRuntime,
		options?: WaitUntilReadyOptions,
	): Promise<boolean>;
	stopWorkspace(workspaceId: WorkspaceId): Promise<void>;
	restartWorkspace(workspaceId: WorkspaceId): Promise<WorkspaceRuntime>;
	removeWorkspace(workspaceId: WorkspaceId): Promise<void>;
	getWorkspaceStatus(workspaceId: WorkspaceId): Promise<WorkspaceRuntime>;
	exec(
		workspaceId: WorkspaceId,
		command: string[],
		options?: ExecOptions,
	): Promise<ExecResult>;
	execStream(
		workspaceId: WorkspaceId,
		command: string[],
		options?: ExecOptions,
	): WorkspaceRuntimeCommand;
	listRuntimes(): Promise<ManagedWorkspaceRuntime[]>;
	cleanupStoppedRuntimes(): Promise<string[]>;
	countRunningWorkspaces(): Promise<number>;
}
