import { describe, expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));
const initScript = resolve(
	repoRoot,
	"containers/code/root/etc/s6-overlay/s6-rc.d/init-frc-setup/run",
);
const settingsFilter = resolve(repoRoot, "containers/code/vscode-settings.jq");
const dockerfile = resolve(repoRoot, "containers/code/Dockerfile");
const robotSettings = resolve(
	repoRoot,
	"catalog/modules/robot-starter/.vscode/settings.json",
);

describe("Code container VS Code defaults", () => {
	test("seeds workbench and Java defaults as remote machine settings", async () => {
		const contents = await readFile(initScript, "utf8");
		const filter = await readFile(settingsFilter, "utf8");

		expect(contents).toContain(
			'MACHINE_SETTINGS="$' + '{HOME}/data/Machine/settings.json"',
		);
		expect(filter).toContain(
			'"workbench.colorTheme" //= "Default Dark Modern"',
		);
		expect(contents).toContain(
			'merge_vscode_settings "$' + '{MACHINE_SETTINGS}" defaults',
		);
		expect(contents).not.toContain("USER_SETTINGS=");
	});

	test("keeps Gradle daemon limits out of editor build arguments", async () => {
		const contents = await readFile(initScript, "utf8");
		const filter = await readFile(settingsFilter, "utf8");
		const settings = JSON.parse(await readFile(robotSettings, "utf8"));

		expect(contents).toContain(
			"org.gradle.jvmargs=$" + "{CODERUNNER_GRADLE_JVMARGS}",
		);
		expect(filter).toContain('then del(."java.import.gradle.jvmArguments")');
		expect(filter).not.toContain(
			'."java.import.gradle.jvmArguments" //= $gradleJvmargs',
		);
		expect(filter).toContain('then del(."java.import.gradle.arguments")');
		expect(settings["java.import.gradle.jvmArguments"]).toBeUndefined();
		expect(settings["java.import.gradle.arguments"]).toBeUndefined();
	});

	test("retains the imported-project JDT memory migration", async () => {
		const contents = await readFile(settingsFilter, "utf8");

		expect(contents).toContain('contains("-Xmx8G")');
		expect(contents).toContain('contains("-Xmx2G")');
	});

	test("runs the language server, Gradle and projects on one Java 25", async () => {
		const contents = await readFile(dockerfile, "utf8");

		expect(contents).toContain("ENV JAVA_HOME=/usr/lib/jvm/jdk-25");
		expect(contents).toContain("ENV JDK_HOME=/usr/lib/jvm/jdk-25");
		expect(contents).not.toMatch(/JDK(17|21)_VERSION/);
	});

	test("ships one directly primed Gradle cache layer", async () => {
		const contents = await readFile(dockerfile, "utf8");

		expect(contents).toContain(
			"GRADLE_USER_HOME=/opt/frc-gradle-cache ./gradlew",
		);
		expect(contents).toContain(
			"COPY --chown=abc:abc catalog/ /opt/frc-catalog/",
		);
		expect(contents).not.toContain("cp -a /config/.gradle/.");
	});

	test("builds Spotless from pinned publisher source", async () => {
		const contents = await readFile(dockerfile, "utf8");

		expect(contents).toContain(
			"SPOTLESS_GRADLE_COMMIT=c11a273a11454bfc06fc9cbb19290d5c330e884c",
		);
		expect(contents).toContain("FROM node:24-slim AS spotless-builder");
		expect(contents).not.toContain("gallery.vsassets.io");
	});

	test("trusts repository LF normalization at image build time", async () => {
		const contents = await readFile(dockerfile, "utf8");

		expect(contents).not.toContain("sed -i 's/\\r$//' ");
	});

	test("pairs the webview CDN bootstrap with the VSCodium build", async () => {
		const contents = await readFile(dockerfile, "utf8");

		expect(contents).toContain(
			"VSCODE_WEBVIEW_COMMIT=e646868227c3e3a9e3f24277c8c7220be42c0be7",
		);
		expect(contents).toContain(
			"STALE_WEBVIEW_COMMIT=ef65ac1ba57f57f2a3961bfe94aa20481caca4c6",
		);
		expect(contents).toContain(
			"s#insider/$" +
				"{STALE_WEBVIEW_COMMIT}#stable/$" +
				"{VSCODE_WEBVIEW_COMMIT}#g",
		);
		expect(contents).toContain(
			'grep -rhoF "$' +
				'{STALE_WEBVIEW_COMMIT}" $' +
				'{VSCODE_PRODUCT_PATHS} | wc -l)" -eq 0',
		);
	});
});
