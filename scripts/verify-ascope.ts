import {
	mkdir,
	mkdtemp,
	readdir,
	readFile,
	rm,
	stat,
	writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createApp } from "../apps/control/src/app";

const repoRoot = resolve(import.meta.dirname, "..");
const distDir = resolve(repoRoot, "dist", "advantagescope");
const ascopeRoot = resolve(repoRoot, "vendor", "AdvantageScope");
const patchDir = resolve(repoRoot, "patches", "advantagescope");

async function exists(path: string): Promise<boolean> {
	try {
		await stat(path);
		return true;
	} catch {
		return false;
	}
}

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) {
		throw new Error(message);
	}
}

async function createCatalogDir(root: string): Promise<string> {
	const catalogDir = join(root, "catalog");
	await mkdir(catalogDir, { recursive: true });
	await writeFile(
		join(catalogDir, "modules.json"),
		JSON.stringify({ schemaVersion: 1, modules: [] }),
		"utf8",
	);
	return catalogDir;
}

async function runGit(
	args: string[],
): Promise<{ exitCode: number; stdout: string; stderr: string }> {
	const subprocess = Bun.spawn(["git", "-C", ascopeRoot, ...args], {
		stdout: "pipe",
		stderr: "pipe",
	});
	const [stdout, stderr, exitCode] = await Promise.all([
		new Response(subprocess.stdout).text(),
		new Response(subprocess.stderr).text(),
		subprocess.exited,
	]);
	return { exitCode, stdout, stderr };
}

async function verifyPatchFiles(): Promise<void> {
	const patches = (await readdir(patchDir, { withFileTypes: true }))
		.filter((entry) => entry.isFile() && entry.name.endsWith(".patch"))
		.map((entry) => resolve(patchDir, entry.name))
		.sort((left, right) => left.localeCompare(right));
	assert(patches.length > 0, `No AdvantageScope patches found in ${patchDir}.`);

	for (const patch of patches) {
		const check = await runGit(["apply", "--check", patch]);
		if (check.exitCode === 0) {
			continue;
		}

		const reverseCheck = await runGit(["apply", "--reverse", "--check", patch]);
		assert(
			reverseCheck.exitCode === 0,
			`Patch ${patch} is neither cleanly applicable nor already applied: ${check.stderr || reverseCheck.stderr}`,
		);
	}
}

/** The bundles live under a per-build directory named in build.json. */
async function stagedBundlesPath(): Promise<string> {
	const { buildId } = JSON.parse(
		await readFile(resolve(distDir, "build.json"), "utf8"),
	);
	return `v/${buildId}/bundles`;
}

async function verifyStagedBundle(): Promise<void> {
	assert(
		await exists(resolve(distDir, "index.html")),
		"dist/advantagescope/index.html is missing. Run bun run build:ascope.",
	);
	const bundlesPath = await stagedBundlesPath();
	for (const file of ["main.js", "hub.js", "wpilogIndexer.wasm"]) {
		assert(
			await exists(resolve(distDir, bundlesPath, file)),
			`dist/advantagescope/${bundlesPath}/${file} is missing. Run bun run build:ascope.`,
		);
	}

	const indexHtml = await readFile(resolve(distDir, "index.html"), "utf8");
	assert(
		!/\b(?:src|href)="\//u.test(indexHtml),
		"AS Lite index.html contains root-absolute asset references.",
	);

	const mainBundle = await readFile(
		resolve(distDir, bundlesPath, "main.js"),
		"utf8",
	);
	const hubBundle = await readFile(
		resolve(distDir, bundlesPath, "hub.js"),
		"utf8",
	);
	assert(
		mainBundle.includes("frc-sim:set-nt4-endpoint"),
		"AS Lite main bundle is missing postMessage config support.",
	);
	assert(
		mainBundle.includes("frc-sim:nt4-endpoint-ready"),
		"AS Lite main bundle is missing endpoint acknowledgement.",
	);
	assert(
		mainBundle.includes("did not receive an endpoint configuration"),
		"AS Lite main bundle is missing the embedded-mode endpoint timeout banner.",
	);
	assert(
		mainBundle.includes("frcSimNt4Endpoint=window.frcSimNt4Endpoint"),
		"AS Lite main bundle is not copying the injected endpoint into the hub iframe.",
	);
	assert(
		hubBundle.includes("frcSimNt4Endpoint"),
		"AS Lite hub bundle is missing injected NT4 endpoint support.",
	);
	assert(
		hubBundle.includes("websocketUrl"),
		"AS Lite hub bundle is missing injected WebSocket URL support.",
	);
	assert(
		hubBundle.includes("aliveUrl"),
		"AS Lite hub bundle is missing injected alive URL support.",
	);
}

async function verifyScopeServing(): Promise<void> {
	const root = await mkdtemp(join(tmpdir(), "frc-ascope-"));
	const catalogDir = await createCatalogDir(root);
	const webDistDir = join(root, "web-dist");
	await mkdir(webDistDir, { recursive: true });
	await writeFile(
		join(webDistDir, "index.html"),
		"<!doctype html><html></html>",
		"utf8",
	);

	const app = await createApp({
		dataDir: join(root, "data"),
		catalogDir,
		webDistDir,
		advantageScopeDistDir: distDir,
		containerAutoStart: false,
		sessionSecret: "verify-ascope-session-secret",
	});

	try {
		const index = await app.fetch(new Request("http://localhost/scope/"));
		assert(index.status === 200, `/scope/ returned ${index.status}.`);
		assert(
			(index.headers.get("content-type") ?? "").includes("text/html"),
			"/scope/ did not serve HTML.",
		);

		const mainPath = `/scope/${await stagedBundlesPath()}/main.js`;
		const main = await app.fetch(new Request(`http://localhost${mainPath}`));
		assert(main.status === 200, `${mainPath} returned ${main.status}.`);
		assert(
			(main.headers.get("content-type") ?? "").includes("text/javascript"),
			"main.js content type is wrong.",
		);

		const assets = await app.fetch(
			new Request("http://localhost/scope/assets"),
		);
		assert(assets.status === 200, `/scope/assets returned ${assets.status}.`);
		const manifest = await assets.json();
		assert(
			manifest !== null && typeof manifest === "object",
			"/scope/assets did not return an asset manifest.",
		);
	} finally {
		app.close();
		await rm(root, { recursive: true, force: true });
	}
}

try {
	await verifyPatchFiles();
	await verifyStagedBundle();
	await verifyScopeServing();
	console.log("AdvantageScope Lite patch and /scope/ serving smoke passed.");
} catch (error) {
	console.error(error instanceof Error ? error.message : String(error));
	process.exit(1);
}
