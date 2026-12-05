import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { exportJWK, generateKeyPair, type JWK, SignJWT } from "jose";
import type { ControlApp } from "../app";
import { resolveAuth0Role } from "../auth/providers";
import { loadControlConfig } from "../config";
import { withApp } from "./helpers";

const AUTH0_DOMAIN = "tenant.auth0.test";
const AUTH0_ORIGIN = `https://${AUTH0_DOMAIN}`;
const BASE_URL = "http://localhost:4000";
const AUDIENCE = "https://coderunner.test/api";

const auth0Options = {
	auth0Domain: AUTH0_DOMAIN,
	auth0ClientId: "auth0-client-id",
	auth0ClientSecret: "auth0-client-secret",
	auth0Audience: AUDIENCE,
};

function unsignedJwt(claims: Record<string, unknown>): string {
	const encode = (value: unknown) =>
		Buffer.from(JSON.stringify(value)).toString("base64url");
	return `${encode({ alg: "none", typ: "JWT" })}.${encode(claims)}.`;
}

type PendingLogin = {
	claims: Record<string, unknown>;
	/** Undefined: the opaque, non-JWT access token Auth0 issues when no audience is requested. */
	permissions?: unknown;
	nonce: string;
	/** The `audience` the authorize URL asked for; Auth0 stamps it on the access token. */
	audience: string | null;
	/** False: issue an unsigned ID token, which a real tenant never does. */
	signed: boolean;
};

// What the fake Auth0 token endpoint issues for each authorization code.
// Keyed by code so concurrent sign-ins don't share state.
const pendingLogins = new Map<string, PendingLogin>();
const KEY_ID = "test-key";
let signingKey: CryptoKey;
let publicJwk: JWK;
const realFetch = globalThis.fetch;

async function idTokenFor(login: PendingLogin): Promise<string> {
	if (!login.signed) {
		return unsignedJwt({
			iss: `${AUTH0_ORIGIN}/`,
			aud: auth0Options.auth0ClientId,
			nonce: login.nonce,
			...login.claims,
		});
	}
	return new SignJWT({ ...login.claims, nonce: login.nonce })
		.setProtectedHeader({ alg: "RS256", kid: KEY_ID })
		.setIssuer(`${AUTH0_ORIGIN}/`)
		.setAudience(auth0Options.auth0ClientId)
		.setIssuedAt()
		.setExpirationTime("5m")
		.sign(signingKey);
}

beforeAll(async () => {
	const keys = await generateKeyPair("RS256");
	signingKey = keys.privateKey;
	publicJwk = {
		...(await exportJWK(keys.publicKey)),
		kid: KEY_ID,
		alg: "RS256",
		use: "sig",
	};
	// Stand in for the Auth0 tenant: discovery, JWKS, and token endpoint.
	// Better Auth talks to these over fetch; everything else passes through.
	globalThis.fetch = (async (
		input: Parameters<typeof fetch>[0],
		init?: Parameters<typeof fetch>[1],
	) => {
		const url = new URL(
			typeof input === "string" || input instanceof URL ? input : input.url,
		);
		if (url.origin !== AUTH0_ORIGIN) {
			return realFetch(input, init);
		}
		if (url.pathname === "/.well-known/openid-configuration") {
			return Response.json({
				issuer: `${AUTH0_ORIGIN}/`,
				authorization_endpoint: `${AUTH0_ORIGIN}/authorize`,
				token_endpoint: `${AUTH0_ORIGIN}/oauth/token`,
				userinfo_endpoint: `${AUTH0_ORIGIN}/userinfo`,
				jwks_uri: `${AUTH0_ORIGIN}/.well-known/jwks.json`,
				id_token_signing_alg_values_supported: ["RS256"],
			});
		}
		if (url.pathname === "/.well-known/jwks.json") {
			return Response.json({ keys: [publicJwk] });
		}
		if (url.pathname === "/oauth/token") {
			const code = new URLSearchParams(String(init?.body)).get("code") ?? "";
			const login = pendingLogins.get(code);
			if (!login) {
				return Response.json({ error: "invalid_grant" }, { status: 400 });
			}
			return Response.json({
				access_token:
					login.permissions === undefined
						? "opaque-access-token"
						: unsignedJwt({
								iss: `${AUTH0_ORIGIN}/`,
								aud: [login.audience, `${AUTH0_ORIGIN}/userinfo`],
								sub: login.claims.sub,
								permissions: login.permissions,
							}),
				token_type: "Bearer",
				expires_in: 3600,
				id_token: await idTokenFor(login),
			});
		}
		return new Response("not found", { status: 404 });
	}) as typeof fetch;
});

afterAll(() => {
	globalThis.fetch = realFetch;
});

/** Run the full Auth0 sign-in round trip; returns the callback response. */
async function auth0Login(
	app: ControlApp,
	claims: Record<string, unknown>,
	permissions?: unknown,
	{ signed = true }: { signed?: boolean } = {},
): Promise<Response> {
	const signIn = await app.fetch(
		new Request(`${BASE_URL}/api/auth/sign-in/social`, {
			method: "POST",
			headers: { "content-type": "application/json", origin: BASE_URL },
			body: JSON.stringify({
				provider: "auth0",
				callbackURL: "/",
				errorCallbackURL: "/login",
			}),
		}),
	);
	expect(signIn.status).toBe(200);
	const { url } = (await signIn.json()) as { url: string };
	const params = new URL(url).searchParams;
	expect(params.get("audience")).toBe(AUDIENCE);
	const code = crypto.randomUUID();
	pendingLogins.set(code, {
		claims,
		permissions,
		nonce: params.get("nonce") ?? "",
		audience: params.get("audience"),
		signed,
	});
	const cookies = signIn.headers
		.getSetCookie()
		.map((cookie) => cookie.split(";")[0])
		.join("; ");
	return app.fetch(
		new Request(
			`${BASE_URL}/api/auth/callback/auth0?code=${code}&state=${params.get("state")}`,
			{ headers: { cookie: cookies } },
		),
	);
}

function auth0User(sub: string, email: string) {
	return {
		sub,
		email,
		email_verified: true,
		name: email.split("@")[0],
	};
}

function userRow(app: ControlApp, email: string) {
	return app.storage.db
		.query("SELECT id, role, slug FROM user WHERE email = ?")
		.get(email) as { id: string; role: string; slug: string } | null;
}

function sessionCount(app: ControlApp, userId: string): number {
	return (
		app.storage.db
			.query("SELECT COUNT(*) AS count FROM session WHERE userId = ?")
			.get(userId) as { count: number }
	).count;
}

/** The role in the session that `response`'s cookies grant, or null. */
async function sessionRole(
	app: ControlApp,
	response: Response,
): Promise<string | null> {
	const cookie = response.headers
		.getSetCookie()
		.map((value) => value.split(";")[0])
		.join("; ");
	const session = await app.fetch(
		new Request(`${BASE_URL}/api/auth/get-session`, { headers: { cookie } }),
	);
	const body = (await session.json()) as { user?: { role?: string } } | null;
	return body?.user?.role ?? null;
}

function expectSignedIn(response: Response) {
	expect(response.status).toBe(302);
	expect(response.headers.get("location")).not.toContain("error");
}

describe("resolveAuth0Role", () => {
	const config = loadControlConfig({ adminEmails: ["coach@test.local"] });

	test("maps the configured permissions", () => {
		expect(
			resolveAuth0Role(
				{ permissions: ["coderunner:user"] },
				"a@x.test",
				config,
			),
		).toBe("student");
		expect(
			resolveAuth0Role(
				{ permissions: ["coderunner:admin"] },
				"a@x.test",
				config,
			),
		).toBe("admin");
		expect(
			resolveAuth0Role(
				{ permissions: ["coderunner:user", "coderunner:admin"] },
				"a@x.test",
				config,
			),
		).toBe("admin");
	});

	test("returns null without a matching permission", () => {
		expect(resolveAuth0Role({}, "a@x.test", config)).toBeNull();
		expect(
			resolveAuth0Role({ permissions: [] }, "a@x.test", config),
		).toBeNull();
		expect(
			resolveAuth0Role({ permissions: ["read:other"] }, "a@x.test", config),
		).toBeNull();
		expect(
			resolveAuth0Role({ permissions: "coderunner:user" }, "a@x.test", config),
		).toBeNull();
	});

	test("verified admin emails are admin regardless of permissions", () => {
		expect(
			resolveAuth0Role({ email_verified: true }, "Coach@Test.local", config),
		).toBe("admin");
	});

	test("unverified admin emails fall back to permissions", () => {
		expect(
			resolveAuth0Role({ email_verified: false }, "coach@test.local", config),
		).toBeNull();
		expect(
			resolveAuth0Role(
				{ email_verified: false, permissions: ["coderunner:user"] },
				"coach@test.local",
				config,
			),
		).toBe("student");
	});

	test("honours custom permission names", () => {
		const custom = loadControlConfig({
			auth0UserPermission: "use:ide",
			auth0AdminPermission: "manage:ide",
		});
		expect(
			resolveAuth0Role({ permissions: ["use:ide"] }, "a@x.test", custom),
		).toBe("student");
		expect(
			resolveAuth0Role({ permissions: ["manage:ide"] }, "a@x.test", custom),
		).toBe("admin");
		expect(
			resolveAuth0Role(
				{ permissions: ["coderunner:user"] },
				"a@x.test",
				custom,
			),
		).toBeNull();
	});
});

describe("Auth0 sign-in", () => {
	test("a new user with the user permission gets in without being on the allowlist", async () => {
		await withApp(async (app) => {
			const response = await auth0Login(
				app,
				auth0User("auth0|student", "student@team.test"),
				["coderunner:user"],
			);
			expectSignedIn(response);
			const user = userRow(app, "student@team.test");
			expect(user?.role).toBe("student");
			expect(user?.slug).toBe("student");
			const workspace = app.storage.db
				.query("SELECT slug FROM workspaces WHERE user_id = ?")
				.get(user?.id ?? "");
			expect(workspace).toBeTruthy();
		}, auth0Options);
	});

	test("a new user with the admin permission becomes admin", async () => {
		await withApp(async (app) => {
			expectSignedIn(
				await auth0Login(app, auth0User("auth0|coach", "coach@team.test"), [
					"coderunner:admin",
				]),
			);
			expect(userRow(app, "coach@team.test")?.role).toBe("admin");
		}, auth0Options);
	});

	test("a new user with no permission is denied and no user row is created", async () => {
		await withApp(async (app) => {
			const response = await auth0Login(
				app,
				auth0User("auth0|nobody", "nobody@team.test"),
			);
			expect(response.status).toBe(302);
			expect(response.headers.get("location")).toContain("/login?error=");
			expect(userRow(app, "nobody@team.test")).toBeNull();
		}, auth0Options);
	});

	test("CODERUNNER_ADMIN_EMAIL is admin even without Auth0 permissions", async () => {
		await withApp(
			async (app) => {
				expectSignedIn(
					await auth0Login(app, auth0User("auth0|boss", "boss@team.test")),
				);
				expect(userRow(app, "boss@team.test")?.role).toBe("admin");
			},
			{ ...auth0Options, adminEmails: ["boss@team.test"] },
		);
	});

	test("permissions are re-read on every sign-in", async () => {
		await withApp(async (app) => {
			const email = "mover@team.test";
			expectSignedIn(
				await auth0Login(app, auth0User("auth0|mover", email), [
					"coderunner:user",
				]),
			);
			expect(userRow(app, email)?.role).toBe("student");

			// Promotion lands in the DB and in the session the sign-in hands out.
			const promoted = await auth0Login(app, auth0User("auth0|mover", email), [
				"coderunner:admin",
			]);
			expectSignedIn(promoted);
			expect(userRow(app, email)?.role).toBe("admin");
			expect(await sessionRole(app, promoted)).toBe("admin");

			expectSignedIn(
				await auth0Login(app, auth0User("auth0|mover", email), [
					"coderunner:user",
				]),
			);
			expect(userRow(app, email)?.role).toBe("student");

			// Permission removed in Auth0: denied before any session or cookie exists.
			const userId = userRow(app, email)?.id ?? "";
			const sessionsBefore = sessionCount(app, userId);
			const denied = await auth0Login(app, auth0User("auth0|mover", email));
			expect(denied.status).toBe(302);
			expect(denied.headers.get("location")).toBe(
				"/login?error=Your_Auth0_account_has_no_CodeRunner_role._Ask_your_coach_for_access.",
			);
			expect(sessionCount(app, userId)).toBe(sessionsBefore);
			expect(await sessionRole(app, denied)).toBeNull();
		}, auth0Options);
	});

	test("each linked Auth0 identity is checked on its own permissions", async () => {
		await withApp(async (app) => {
			const email = "dual@team.test";
			expectSignedIn(
				await auth0Login(app, auth0User("auth0|dual", email), [
					"coderunner:admin",
				]),
			);
			// Same verified email, different Auth0 identity, no role: denied,
			// not waved through on the first identity's admin permission.
			const denied = await auth0Login(
				app,
				auth0User("google-oauth2|dual", email),
			);
			expect(denied.headers.get("location")).toContain("/login?error=");
			expect(await sessionRole(app, denied)).toBeNull();
		}, auth0Options);
	});

	test("permissions only count from the access token", async () => {
		await withApp(async (app) => {
			// An ID-token claim (e.g. from an Action) can't stand in for RBAC.
			const forged = await auth0Login(app, {
				...auth0User("auth0|forger", "forger@team.test"),
				permissions: ["coderunner:admin"],
			});
			expect(forged.headers.get("location")).toContain("/login?error=");
			expect(userRow(app, "forger@team.test")).toBeNull();

			// Permissions that aren't CodeRunner's don't grant anything.
			const other = await auth0Login(
				app,
				auth0User("auth0|other", "other@team.test"),
				["read:reports"],
			);
			expect(other.headers.get("location")).toContain("/login?error=");
			expect(userRow(app, "other@team.test")).toBeNull();
		}, auth0Options);
	});
	test("an unsigned ID token is rejected and creates no user", async () => {
		await withApp(async (app) => {
			const response = await auth0Login(
				app,
				auth0User("auth0|unsigned", "unsigned@team.test"),
				["coderunner:admin"],
				{ signed: false },
			);
			expect(response.headers.get("location")).toContain("error=");
			expect(userRow(app, "unsigned@team.test")).toBeNull();
		}, auth0Options);
	});

	test("accounts are keyed by provider id and Auth0 subject, as in 1.6", async () => {
		await withApp(async (app) => {
			expectSignedIn(
				await auth0Login(app, auth0User("auth0|keyed", "keyed@team.test"), [
					"coderunner:user",
				]),
			);
			const account = app.storage.db
				.query("SELECT providerId, accountId FROM account WHERE userId = ?")
				.get(userRow(app, "keyed@team.test")?.id ?? "");
			expect(account).toEqual({
				providerId: "auth0",
				accountId: "auth0|keyed",
			});
		}, auth0Options);
	});

	test("a second linked Auth0 identity's permission sets the role", async () => {
		await withApp(async (app) => {
			const email = "linker@team.test";
			expectSignedIn(
				await auth0Login(app, auth0User("auth0|linker", email), [
					"coderunner:user",
				]),
			);
			const linked = await auth0Login(
				app,
				auth0User("google-oauth2|linker", email),
				["coderunner:admin"],
			);
			expectSignedIn(linked);
			expect(userRow(app, email)?.role).toBe("admin");
			expect(await sessionRole(app, linked)).toBe("admin");
		}, auth0Options);
	});

	test("concurrent sign-ins each get their own role", async () => {
		await withApp(async (app) => {
			const [student, admin] = await Promise.all([
				auth0Login(app, auth0User("auth0|par-s", "par-s@team.test"), [
					"coderunner:user",
				]),
				auth0Login(app, auth0User("auth0|par-a", "par-a@team.test"), [
					"coderunner:admin",
				]),
			]);
			expect(await sessionRole(app, student)).toBe("student");
			expect(await sessionRole(app, admin)).toBe("admin");
			expect(userRow(app, "par-s@team.test")?.role).toBe("student");
			expect(userRow(app, "par-a@team.test")?.role).toBe("admin");
		}, auth0Options);
	});
	test("client-chosen authorize params are refused", async () => {
		await withApp(async (app) => {
			// They would merge over our `audience` (or add `organization`) and
			// change which permissions the access token carries.
			for (const additionalParams of [
				{ audience: "https://staging.coderunner.test/api" },
				{ organization: "org_other" },
			]) {
				const response = await app.fetch(
					new Request(`${BASE_URL}/api/auth/sign-in/social`, {
						method: "POST",
						headers: { "content-type": "application/json", origin: BASE_URL },
						body: JSON.stringify({
							provider: "auth0",
							callbackURL: "/",
							additionalParams,
						}),
					}),
				);
				expect(response.status).toBe(400);
			}
		}, auth0Options);
	});
	test("linking an Auth0 identity is refused", async () => {
		await withApp(async (app) => {
			const response = await app.fetch(
				new Request(`${BASE_URL}/api/auth/link-social`, {
					method: "POST",
					headers: { "content-type": "application/json", origin: BASE_URL },
					body: JSON.stringify({ provider: "auth0", callbackURL: "/" }),
				}),
			);
			expect(response.status).toBe(400);
		}, auth0Options);
	});
	test("signing in with a bare ID token is refused", async () => {
		await withApp(
			async (app) => {
				// 1.7 offers ID-token sign-in for providers with a JWKS. Auth0 must
				// only come through the redirect flow, where permissions are read.
				const token = await idTokenFor({
					claims: auth0User("auth0|bare", "bare@team.test"),
					nonce: "",
					audience: null,
					signed: true,
				});
				const response = await app.fetch(
					new Request(`${BASE_URL}/api/auth/sign-in/social`, {
						method: "POST",
						headers: { "content-type": "application/json", origin: BASE_URL },
						body: JSON.stringify({ provider: "auth0", idToken: { token } }),
					}),
				);
				expect(response.status).toBe(400);
				expect(userRow(app, "bare@team.test")).toBeNull();
			},
			{ ...auth0Options, adminEmails: ["bare@team.test"] },
		);
	});
	test("a bare ID token is refused for social providers too", async () => {
		await withApp(
			async (app) => {
				// Google's ID-token path would skip the callback's allowlist check
				// for returning users.
				const response = await app.fetch(
					new Request(`${BASE_URL}/api/auth/sign-in/social`, {
						method: "POST",
						headers: { "content-type": "application/json", origin: BASE_URL },
						body: JSON.stringify({
							provider: "google",
							idToken: { token: "header.payload.signature" },
						}),
					}),
				);
				expect(response.status).toBe(400);
			},
			{
				googleClientId: "google-client-id",
				googleClientSecret: "google-secret",
			},
		);
	});
});
