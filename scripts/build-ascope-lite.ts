import { cp, readdir, rm, stat } from "node:fs/promises";
import { resolve } from "node:path";
import { applyAdvantageScopePatches } from "./apply-ascope-patches";

const repoRoot = resolve(import.meta.dirname, "..");
const ascopeRoot = resolve(repoRoot, "vendor", "AdvantageScope");
const ascopeLiteDist = resolve(ascopeRoot, "lite", "dist");
const distDir = resolve(repoRoot, "dist", "advantagescope");
const npmCommand = process.platform === "win32" ? "npm.cmd" : "npm";

async function exists(path: string): Promise<boolean> {
	try {
		await stat(path);
		return true;
	} catch {
		return false;
	}
}

async function run(
	command: string,
	args: string[],
	options: { cwd?: string; env?: Record<string, string> } = {},
): Promise<void> {
	console.log(`\n> ${command} ${args.join(" ")}`);
	const spawnOptions: {
		cwd?: string;
		env?: Record<string, string>;
		stdout: "inherit";
		stderr: "inherit";
		stdin: "ignore";
	} = {
		stdout: "inherit",
		stderr: "inherit",
		stdin: "ignore",
	};
	if (options.cwd !== undefined) {
		spawnOptions.cwd = options.cwd;
	}
	if (options.env !== undefined) {
		spawnOptions.env = options.env;
	}
	const subprocess = Bun.spawn([command, ...args], spawnOptions);
	const exitCode = await subprocess.exited;
	if (exitCode !== 0) {
		throw new Error(
			`${command} ${args.join(" ")} failed with exit ${exitCode}.`,
		);
	}
}

async function ensureSubmodule(): Promise<void> {
	if (!(await exists(resolve(ascopeRoot, "package.json")))) {
		throw new Error(
			"vendor/AdvantageScope/package.json not found. Run git submodule update --init --recursive.",
		);
	}
}

async function ensureEmscripten(): Promise<string> {
	const emsdkRoot = Bun.env.EMSDK;
	if (!emsdkRoot) {
		throw new Error(
			"EMSDK is not set. Install/activate emsdk 7.0.1 and set EMSDK to its root directory.",
		);
	}
	const emscriptenDir = resolve(emsdkRoot, "upstream", "emscripten");
	if (!(await exists(emscriptenDir))) {
		throw new Error(
			`emscripten not found at ${emscriptenDir}. Install/activate emsdk 7.0.1.`,
		);
	}
	return emsdkRoot;
}

function envWithEmsdk(emsdkRoot: string): Record<string, string> {
	const separator = process.platform === "win32" ? ";" : ":";
	const currentPath = Bun.env.PATH ?? Bun.env.Path ?? "";
	return {
		...Bun.env,
		EMSDK: emsdkRoot,
		PATH: [
			emsdkRoot,
			resolve(emsdkRoot, "upstream", "emscripten"),
			currentPath,
		].join(separator),
	};
}

/** Upstream links the docs into the bundle, but we never build them. */
async function removeDocsLinks(): Promise<void> {
	const versionsDir = resolve(ascopeLiteDist, "v");
	for (const version of await readdir(versionsDir)) {
		await rm(resolve(versionsDir, version, "docs"), {
			recursive: true,
			force: true,
		});
	}
}

async function stageBundle(): Promise<void> {
	if (!(await exists(ascopeLiteDist))) {
		throw new Error(
			`Expected AdvantageScope Lite output at ${ascopeLiteDist}.`,
		);
	}

	await removeDocsLinks();
	await rm(distDir, { recursive: true, force: true });
	// Upstream stages www, icons and assets as symlinks; ship real files.
	await cp(ascopeLiteDist, distDir, { recursive: true, dereference: true });
}

async function runPostinstallForLite(): Promise<void> {
	// AdvantageScope's upstream `postinstall` runs five steps. The last
	// (`npm run download-owlet`) downloads ~7 platform binaries used by the
	// desktop OCR/AprilTag tooling and is not needed for AS Lite. The docs
	// workspace install is also unused. Run only the steps Lite's compile
	// and asset staging actually depend on.
	console.log("Running Lite-only postinstall steps (skipping owlet, docs)...");
	// getLicenses populates ThirdPartyLicenses.txt, the aggregated dependency
	// license list AdvantageScope's own bundle is required to ship. Kept
	// non-fatal so a network hiccup doesn't break a local build, but a build
	// that skips it produces a bundle that is missing required attribution —
	// so say so loudly rather than burying it in a one-line warning.
	await run("node", ["getLicenses.mjs"], { cwd: ascopeRoot }).catch((error) => {
		console.warn(
			`getLicenses.mjs failed (non-fatal): ${error instanceof Error ? error.message : error}`,
		);
	});
	if (!(await exists(resolve(ascopeRoot, "ThirdPartyLicenses.txt")))) {
		console.warn(
			"WARNING: ThirdPartyLicenses.txt is missing. The AdvantageScope Lite " +
				"bundle will ship without its third-party attribution list. Do not " +
				"publish this build — rerun getLicenses.mjs with network access.",
		);
	}
	// tesseract language data is referenced by Lite's optional OCR features;
	// failure is non-fatal because Lite's NT4 view does not need OCR.
	await run("node", ["tesseractLangDownload.mjs"], { cwd: ascopeRoot }).catch(
		(error) => {
			console.warn(
				`tesseractLangDownload.mjs failed (non-fatal): ${error instanceof Error ? error.message : error}`,
			);
		},
	);
	// bundleLiteAssets downloads lite/bundledAssets, which the compile step
	// links into lite/dist. This step is required.
	await run("node", ["bundleLiteAssets.mjs"], { cwd: ascopeRoot });
}

async function main(): Promise<void> {
	await ensureSubmodule();
	await applyAdvantageScopePatches();
	const emsdkRoot = await ensureEmscripten();

	console.log(`Building AdvantageScope Lite from ${ascopeRoot}`);
	if (Bun.env.ASCOPE_SKIP_NPM_INSTALL === "1") {
		console.log("Skipping npm install because ASCOPE_SKIP_NPM_INSTALL=1.");
	} else {
		// --ignore-scripts skips the upstream postinstall (which downloads owlet
		// binaries we don't need for AS Lite). We then run only the Lite-relevant
		// postinstall steps explicitly.
		await run(npmCommand, ["install", "--ignore-scripts"], { cwd: ascopeRoot });
		await runPostinstallForLite();
	}
	// Wasm first: the compile step stages lite/dist, linking in the wasm output.
	if (Bun.env.ASCOPE_SKIP_WASM === "1") {
		console.log("Skipping wasm compile because ASCOPE_SKIP_WASM=1.");
	} else {
		await run(npmCommand, ["run", "wasm:compile"], {
			cwd: ascopeRoot,
			env: envWithEmsdk(emsdkRoot),
		});
	}
	await run(npmCommand, ["run", "compile"], {
		cwd: ascopeRoot,
		env: { ...Bun.env, ASCOPE_DISTRIBUTION: "LITE" },
	});
	await stageBundle();
	console.log(`\nAdvantageScope Lite staged at ${distDir}`);
}

try {
	await main();
} catch (error) {
	console.error(error instanceof Error ? error.message : String(error));
	process.exit(1);
}
