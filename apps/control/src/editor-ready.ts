import type { HttpFetch } from "./app/types";

/**
 * Poll the workspace's editor until it answers. The editor service starts only
 * after the container's init has finished (Gradle cache, settings, ownership),
 * so an answer also means the workspace is safe to run commands in.
 */
export async function waitForEditor(options: {
	httpBaseUrl: string;
	basePath: string;
	timeoutMs: number;
	fetch: HttpFetch;
	/** Called once, if the first attempt finds the editor not up yet. */
	onWaiting?: (() => void) | undefined;
	isCanceled?: (() => boolean) | undefined;
}): Promise<boolean> {
	const deadline = Date.now() + options.timeoutMs;
	const probeUrl = `${options.httpBaseUrl}${options.basePath}`;
	let waiting = false;
	while (Date.now() < deadline && !options.isCanceled?.()) {
		try {
			const response = await options.fetch(probeUrl, {
				signal: AbortSignal.timeout(2_000),
			});
			if (response.status >= 200 && response.status < 500) {
				return true;
			}
		} catch {
			// Connection refused or aborted; keep retrying.
		}
		if (!waiting) {
			waiting = true;
			options.onWaiting?.();
		}
		await new Promise((resolveSleep) => setTimeout(resolveSleep, 250));
	}
	return false;
}
