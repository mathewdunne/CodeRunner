import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const controlPlane = "http://localhost:4000";
const proxyOpts = { target: controlPlane, ws: true, changeOrigin: true };

// https://vite.dev/config/
export default defineConfig({
	plugins: [react(), tailwindcss()],
	base: "/",
	resolve: {
		alias: {
			"@": path.resolve(import.meta.dirname, "./src"),
		},
	},
	server: {
		port: 5173,
		proxy: {
			"/api": proxyOpts,
			"/healthz": controlPlane,
			"/metrics": controlPlane,
			"/scope": controlPlane,
			"/pathplanner": controlPlane,
			"/coderunner-icon.png": controlPlane,
			"/favicon.ico": controlPlane,
			// Keep this list in sync with every `/admin/...` API prefix. Anything
			// missing here falls through to Vite's SPA fallback and the browser
			// tries to parse index.html as JSON.
			"^/admin/(assets|allowlist|audit-log|users|containers|workspaces|config|status|classrooms|server-update)(/.*)?$":
				proxyOpts,
			"^/u/[^/]+/(api|ws|sim|vscode|assets|coderunner-icon\\.png|favicon\\.ico)(/.*)?$":
				proxyOpts,
		},
	},
});
