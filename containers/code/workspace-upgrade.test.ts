import { afterEach, describe, expect, test } from "bun:test";
import {
	mkdir,
	mkdtemp,
	readFile,
	readlink,
	rm,
	symlink,
	writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const temporaryRoots: string[] = [];

afterEach(async () => {
	for (const root of temporaryRoots.splice(0)) {
		await rm(root, { recursive: true, force: true });
	}
});

function runSync(command: string[], stdin = "") {
	const result = Bun.spawnSync(command, {
		stdin: Buffer.from(stdin),
		stdout: "pipe",
		stderr: "pipe",
	});
	expect(result.stderr.toString()).toBe("");
	expect(result.exitCode).toBe(0);
	return result.stdout.toString().trim();
}

type Settings = Record<string, unknown>;

function mergeSettings(settings: Settings, mode = "defaults"): Settings {
	return JSON.parse(
		runSync(
			[
				"jq",
				...["--arg", "jdtVmargs", "-Xmx512m"],
				...["--arg", "javaHome", "/usr/lib/jvm/jdk-25"],
				...["--arg", "gradleJvmargs", "-Xmx384m"],
				...["--arg", "defaultGradleJvmargs", "-Xmx384m"],
				...["--arg", "legacyGradleArgs", "--no-daemon"],
				...["--arg", "mode", mode],
				"--from-file",
				join(import.meta.dir, "vscode-settings.jq"),
			],
			JSON.stringify(settings),
		),
	);
}

const jdk25Runtimes = [
	{ name: "JavaSE-25", path: "/usr/lib/jvm/jdk-25", default: true },
];
/** Exactly what images before WPILib 2027 wrote. */
const settings2026: Settings = {
	"java.import.gradle.java.home": "/usr/lib/jvm/jdk-17",
	"java.configuration.runtimes": [
		{ name: "JavaSE-17", path: "/usr/lib/jvm/jdk-17", default: true },
		{ name: "JavaSE-21", path: "/usr/lib/jvm/jdk-21" },
	],
};

describe("editor settings", () => {
	test("a new workspace gets Java 25", () => {
		expect(mergeSettings({})).toMatchObject({
			"java.import.gradle.java.home": "/usr/lib/jvm/jdk-25",
			"java.configuration.runtimes": jdk25Runtimes,
			"workbench.colorTheme": "Default Dark Modern",
		});
	});

	for (const mode of ["defaults", "project"]) {
		test(`our old Java 17 and 21 values move to Java 25 in ${mode} mode`, () => {
			const migrated = mergeSettings(
				{
					...settings2026,
					"java.jdt.ls.java.home": "/usr/lib/jvm/jdk-21",
					"student.setting": true,
				},
				mode,
			);
			expect(migrated).toMatchObject({
				"java.import.gradle.java.home": "/usr/lib/jvm/jdk-25",
				"java.configuration.runtimes": jdk25Runtimes,
				"student.setting": true,
			});
			expect(migrated["java.jdt.ls.java.home"]).toBeUndefined();
			expect(mergeSettings(migrated, mode)).toEqual(migrated);
		});
	}

	test("values a student chose are left alone", () => {
		const chosen: Settings = {
			"java.import.gradle.java.home": "/config/my-jdk",
			"java.jdt.ls.java.home": "/config/my-jdk",
			"java.configuration.runtimes": [
				{ name: "JavaSE-17", path: "/config/my-jdk", default: true },
			],
		};
		expect(mergeSettings(chosen)).toMatchObject(chosen);
	});
});

describe("Gradle cache seeding", () => {
	async function fixture() {
		const root = await mkdtemp(join(tmpdir(), "coderunner-gradle-cache-"));
		temporaryRoots.push(root);
		const image = join(root, "image");
		const home = join(root, "home");
		await mkdir(join(image, "caches"), { recursive: true });
		await mkdir(join(image, "permwrapper"));
		await mkdir(home);
		await writeFile(join(image, "caches/new"), "new");
		await symlink("permwrapper", join(image, "wrapper"));
		await writeFile(join(image, ".coderunner-cache-id"), "image-a\n");
		return {
			image,
			home,
			seed: () =>
				runSync([
					"bash",
					join(import.meta.dir, "seed-gradle-cache.sh"),
					image,
					home,
				]),
			has: (path: string) => Bun.file(join(home, path)).exists(),
		};
	}

	test("seeds an empty home once", async () => {
		const { home, seed, has } = await fixture();
		expect(seed()).toBe("changed");
		expect(await has("caches/new")).toBe(true);
		expect(await readlink(join(home, "wrapper"))).toBe("permwrapper");
		expect(seed()).toBe("unchanged");
	});

	test("replaces a cache from another image and keeps gradle.properties", async () => {
		const { image, home, seed, has } = await fixture();
		seed();
		await writeFile(join(home, "gradle.properties"), "mine=1\n");
		await writeFile(join(home, "caches/old"), "old");
		await writeFile(join(image, ".coderunner-cache-id"), "image-b\n");
		expect(seed()).toBe("changed");
		expect(await has("caches/old")).toBe(false);
		expect(await has("caches/new")).toBe(true);
		expect(await readFile(join(home, "gradle.properties"), "utf8")).toBe(
			"mine=1\n",
		);
	});

	test("replaces a cache with no stamp, such as a 2026 or half-copied one", async () => {
		const { home, seed, has } = await fixture();
		await mkdir(join(home, "caches"));
		await writeFile(join(home, "caches/partial"), "partial");
		expect(seed()).toBe("changed");
		expect(await has("caches/partial")).toBe(false);
	});

	test("reseeds after an idle workspace's cache was pruned", async () => {
		const { home, seed, has } = await fixture();
		seed();
		await rm(join(home, "caches"), { recursive: true });
		expect(seed()).toBe("changed");
		expect(await has("caches/new")).toBe(true);
	});
});
