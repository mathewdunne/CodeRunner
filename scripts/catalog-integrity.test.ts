import { describe, expect, test } from "bun:test";
import { access, readdir, stat } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
	flattenLessonModules,
	lessonCatalogSchema,
} from "../packages/contracts/src/index";

const repoRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));
const catalogRoot = resolve(repoRoot, "catalog");

async function expectCatalogFile(relativePath: string): Promise<void> {
	const path = resolve(catalogRoot, relativePath);
	await access(path);
	const fileStat = await stat(path);
	expect(fileStat.isFile()).toBe(true);
	expect(fileStat.size).toBeGreaterThan(0);
}

describe("bundled lesson catalog", () => {
	test("modules.json parses and matches the contract schema", async () => {
		const manifestPath = resolve(catalogRoot, "modules.json");
		const manifest = await Bun.file(manifestPath).json();
		const catalog = lessonCatalogSchema.parse(manifest);

		expect(catalog.schemaVersion).toBe(1);
		const ids = flattenLessonModules(catalog.modules)
			.map((module) => module.id)
			.sort();
		expect(ids).toEqual(["hello-world", "robot-starter"]);
	});

	test("every subdir module exists and is non-empty", async () => {
		const manifest = await Bun.file(
			resolve(catalogRoot, "modules.json"),
		).json();
		const catalog = lessonCatalogSchema.parse(manifest);

		for (const module of flattenLessonModules(catalog.modules)) {
			if (module.subdir === undefined) continue;
			const subdirPath = resolve(catalogRoot, module.subdir);
			const subdirStat = await stat(subdirPath);
			expect(subdirStat.isDirectory()).toBe(true);
			const entries = await readdir(subdirPath);
			expect(entries.length).toBeGreaterThan(0);
		}
	});

	test("hello-world plain-java module ships its sources and launch config", async () => {
		await Promise.all([
			expectCatalogFile("modules/hello-world/src/Main.java"),
			expectCatalogFile("modules/hello-world/.vscode/launch.json"),
		]);
	});

	test("robot-starter is a complete buildable robot project with a lesson README", async () => {
		await Promise.all([
			expectCatalogFile("modules/robot-starter/build.gradle"),
			expectCatalogFile("modules/robot-starter/gradlew"),
			expectCatalogFile(
				"modules/robot-starter/gradle/wrapper/gradle-wrapper.jar",
			),
			expectCatalogFile("modules/robot-starter/vendordeps/CommandsV3.json"),
			expectCatalogFile("modules/robot-starter/README.md"),
			expectCatalogFile(
				"modules/robot-starter/src/main/java/first/robot/Robot.java",
			),
		]);
	});

	test("robot-starter pins the WPILib 2027 toolchain", async () => {
		const root = resolve(catalogRoot, "modules/robot-starter");
		const read = (path: string) => Bun.file(resolve(root, path)).text();

		const build = await read("build.gradle");
		expect(build).toContain(
			'id "org.wpilib.GradleRIO" version "2027.1-1.0-beta"',
		);
		expect(build).toContain("sourceCompatibility = JavaVersion.VERSION_25");
		expect(await read("gradle/wrapper/gradle-wrapper.properties")).toContain(
			"gradle-9.4.1-bin.zip",
		);

		expect((await readdir(resolve(root, "vendordeps"))).sort()).toEqual([
			"AdvantageKit.json",
			"CommandsV3.json",
		]);
		expect(JSON.parse(await read("vendordeps/AdvantageKit.json")).version).toBe(
			"27.0.0-beta-1",
		);

		const files = await readdir(root, { recursive: true });
		for (const file of files) {
			if (!/\.(java|gradle|json|md)$/u.test(file)) continue;
			expect(await read(file)).not.toContain("edu.wpi.first");
		}
	});
});
