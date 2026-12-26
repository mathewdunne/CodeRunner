import type { ContainersStatusResponse } from "@frc-coderunner/contracts";
import type { HttpFetch } from "../app/types";
import type { ExecResult } from "../runtime";

export type DockerCommandResult = ExecResult;

export type DockerRunner = (args: string[]) => Promise<DockerCommandResult>;

export type ContainerOrchestratorOptions = {
	dockerRunner?: DockerRunner | undefined;
	portAvailable?: ((port: number) => Promise<boolean>) | undefined;
	/** Host block devices for `--device-read-bps`; default: auto-detected. */
	blockDevices?: string[] | undefined;
	/** Transport for checking that a workspace's editor is up. */
	editorFetch?: HttpFetch | undefined;
};

export type CodeContainerStatus = ContainersStatusResponse["code"];

export type ManagedContainerStats = {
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

export type LocalDockerRuntimeProviderOptions = ContainerOrchestratorOptions;

export type DockerInspectContainer = {
	/** ID of the image the container was created from. */
	Image?: string;
	Name?: string;
	State?: {
		Running?: boolean;
		Status?: string;
	};
	Config?: {
		Image?: string;
		Labels?: Record<string, string>;
		/** `uid[:gid]` (or names) the container runs as; empty for the image default. */
		User?: string;
	};
	HostConfig?: {
		/** Supplementary groups (`group_add` in compose). */
		GroupAdd?: string[] | null;
	};
	Mounts?: Array<{
		Type?: string;
		Source?: string;
		Destination?: string;
	}>;
	NetworkSettings?: {
		Ports?: Record<
			string,
			Array<{ HostIp?: string; HostPort?: string }> | null
		>;
		Networks?: Record<string, unknown>;
	};
};

export type PublishedPort = {
	port: number;
	hostIp: string;
	loopback: boolean;
};

export const SIM_CONTAINER_PORT = 5810;
export const HALSIM_CONTAINER_PORT = 3300;
export const VSCODE_CONTAINER_PORT = 3000;
export const CODE_NAME_PREFIX = "coderunner-workspace-";
