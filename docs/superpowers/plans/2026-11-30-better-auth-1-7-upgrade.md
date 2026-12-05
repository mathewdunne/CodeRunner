# better-auth 1.7 Upgrade Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Move `better-auth` from the exact `1.6.20` pin to `^1.7.29` (gh #38) with Auth0 sign-in behaving exactly as today.

**Architecture:** Auth0 moves onto better-auth 1.7's social-provider path (`signIn.social`, `/api/auth/callback/auth0`). Because 1.6.21+ drops provider-profile values for `input: false` fields, `mapProfileToUser` stays the deny gate but hands the resolved role to `databaseHooks.user.create.before` / `update.before` through a request-scoped `AsyncLocalStorage` carrier entered at the single `/api/auth/*` dispatch in `app.ts`.

**Tech Stack:** Bun, TypeScript, better-auth 1.7.29, `jose` (test-only, fake OIDC issuer), React (web client).

**Spec:** `docs/superpowers/specs/2026-11-30-better-auth-1-7-upgrade-design.md`

## Global Constraints

- `"better-auth": "^1.7.29"` in both `apps/control/package.json` and `apps/web/package.json`; `bun.lock` committed.
- Auth0 invariants (decisions 044/048) must hold: role re-read from access-token `permissions` on every sign-in and present in the session that sign-in issues; no-permission users rejected before any user/account/session row, redirected to exactly `/login?error=Your_Auth0_account_has_no_CodeRunner_role._Ask_your_coach_for_access.`; an ID-token `permissions` claim grants nothing; each linked Auth0 identity judged on its own permissions; verified `CODERUNNER_ADMIN_EMAIL` addresses are admin.
- The Auth0 path fails closed: never falls back to the `student` default when the role is missing.
- `role` stays `input: false`.
- No shim for the old `/api/auth/oauth2/callback/auth0` URL.
- Run control-plane tests with `LESSONS_CATALOG_REPO=` prefixed (local `.env` points at the remote catalog and breaks catalog tests).
- Run `bun install` after switching branches before `bun run check:fix` (stale Biome reformats ~70 files otherwise).
- Run `bun run check:fix` before every commit.
- Work on branch `chore/better-auth-1-7`, not `main`.

## Review Focus

1. Two Auth0 callbacks in flight at once must each get their own role (the carrier's whole job) → concurrency test in Task 1.
2. An existing user linking a second Auth0 identity that *has* a permission must get that identity's role in the row and session (link path runs `update.before`, not `create.before`) → test in Task 1.
3. Existing 1.6-era Auth0 users must keep matching their account rows (`providerId = "auth0"`, `accountId = <sub>`), not get duplicated → account-key test in Task 1.
4. A GitHub/Google or classroom sign-in must never have its role touched by the new `update.before` hook (carrier empty) → covered by the unchanged `auth.test.ts` / classroom suites in Task 1 Step 9; no new test.
5. A real Auth0 tenant now verifies the ID token signature + nonce; the mocked tier can't prove a real tenant passes → manual check in Task 4.

---

### Task 1: Upgrade better-auth and move the Auth0 role write to database hooks

**Files:**
- Modify: `apps/control/package.json`, `apps/web/package.json`, `bun.lock`
- Create: `apps/control/src/auth/auth0-role.ts`
- Modify: `apps/control/src/auth/auth.ts` (`isAuth0Callback`, `databaseHooks`)
- Modify: `apps/control/src/auth/providers.ts` (`buildAuth0Plugin` → `mapProfileToUser`, comment block)
- Modify: `apps/control/src/app.ts:439` (the `return storage.auth.handler(request);` line)
- Test: `apps/control/src/__tests__/auth0.test.ts`

**Interfaces:**
- Produces (`apps/control/src/auth/auth0-role.ts`):
  - `type Auth0Role = "admin" | "student"`
  - `runWithAuthRequest<T>(fn: () => T): T` — runs `fn` inside a fresh `AsyncLocalStorage<{ role?: Auth0Role }>` store.
  - `setAuth0Role(role: Auth0Role): void` — throws `Error("Auth0 role set outside an auth request")` when there is no store.
  - `getAuth0Role(): Auth0Role | undefined`

- [ ] **Step 1: Branch and confirm a green baseline**

Run: `git switch -c chore/better-auth-1-7 && bun install && LESSONS_CATALOG_REPO= bun test apps/control/src/__tests__/auth0.test.ts`
Expected: all pass on 1.6.20.

- [ ] **Step 2: Bump the dependency**

Set `"better-auth": "^1.7.29"` in `apps/control/package.json` and `apps/web/package.json`; add `"jose": "^6.2.3"` to `apps/control` `devDependencies`. Run `bun install`.
Expected: `bun.lock` resolves `better-auth@1.7.29` (`grep -c '"better-auth@1.7' bun.lock` ≥ 1).

- [ ] **Step 3: Point `isAuth0Callback` at the 1.7 route**

In `apps/control/src/auth/auth.ts`, `isAuth0Callback` matches `ctx?.path === "/callback/:id" && ctx.params?.id === "auth0"` (the `params` type becomes `{ id?: unknown }`-compatible). Nothing else in `auth.ts` changes yet.

- [ ] **Step 4: Turn the fake Auth0 tenant into a real OIDC issuer**

In `auth0.test.ts`, replace the `nextIdTokenClaims` / `nextPermissions` globals with a `Map<string, PendingLogin>` keyed by authorization code, where `PendingLogin = { claims: Record<string, unknown>; permissions?: unknown; nonce: string; signed: boolean }`. So concurrent logins don't share state.

- `beforeAll` (now `async`): `generateKeyPair("RS256")` from `jose`; the public JWK gets `kid: "test-key"`, `alg: "RS256"`, `use: "sig"`.
- Discovery adds `jwks_uri: ${AUTH0_ORIGIN}/.well-known/jwks.json` and `id_token_signing_alg_values_supported: ["RS256"]`. Serve `{ keys: [jwk] }` at that path.
- Token endpoint: read `code` from `new URLSearchParams(String(init?.body))`, look up the `PendingLogin`. If `signed`, the ID token is `new SignJWT({ ...claims, nonce })` with header `{ alg: "RS256", kid: "test-key" }`, issuer `${AUTH0_ORIGIN}/`, audience `auth0Options.auth0ClientId`, `setIssuedAt()`, `setExpirationTime("5m")`. Otherwise use the existing `unsignedJwt`. The access token is unchanged (unsigned JWT with `permissions`, or the opaque string when `permissions === undefined`).
- `auth0Login(app, claims, permissions?, { signed = true } = {})`:
  - POST `/api/auth/sign-in/social` with `{ provider: "auth0", callbackURL: "/", errorCallbackURL: "/login" }`.
  - Read `state` and `nonce` from the returned `url`, keep the existing `audience` assertion, and generate `code = crypto.randomUUID()`.
  - Register the `PendingLogin`, then GET `/api/auth/callback/auth0?code=${code}&state=${state}`.

- [ ] **Step 5: Add the new tests**

In `describe("Auth0 sign-in")`:

```ts
test("an unsigned ID token is rejected and creates no user", async () => {
	await withApp(async (app) => {
		const response = await auth0Login(app, auth0User("auth0|unsigned", "unsigned@team.test"), ["coderunner:admin"], { signed: false });
		expect(response.headers.get("location")).toContain("error=");
		expect(userRow(app, "unsigned@team.test")).toBeNull();
	}, auth0Options);
});

test("accounts are keyed by provider id and Auth0 subject, as in 1.6", async () => {
	await withApp(async (app) => {
		expectSignedIn(await auth0Login(app, auth0User("auth0|keyed", "keyed@team.test"), ["coderunner:user"]));
		const account = app.storage.db.query("SELECT providerId, accountId FROM account WHERE userId = ?").get(userRow(app, "keyed@team.test")?.id ?? "");
		expect(account).toEqual({ providerId: "auth0", accountId: "auth0|keyed" });
	}, auth0Options);
});

test("a second linked Auth0 identity's permission sets the role", async () => {
	await withApp(async (app) => {
		const email = "linker@team.test";
		expectSignedIn(await auth0Login(app, auth0User("auth0|linker", email), ["coderunner:user"]));
		const linked = await auth0Login(app, auth0User("google-oauth2|linker", email), ["coderunner:admin"]);
		expectSignedIn(linked);
		expect(userRow(app, email)?.role).toBe("admin");
		expect(await sessionRole(app, linked)).toBe("admin");
	}, auth0Options);
});

test("concurrent sign-ins each get their own role", async () => {
	await withApp(async (app) => {
		const [student, admin] = await Promise.all([
			auth0Login(app, auth0User("auth0|par-s", "par-s@team.test"), ["coderunner:user"]),
			auth0Login(app, auth0User("auth0|par-a", "par-a@team.test"), ["coderunner:admin"]),
		]);
		expect(await sessionRole(app, student)).toBe("student");
		expect(await sessionRole(app, admin)).toBe("admin");
		expect(userRow(app, "par-s@team.test")?.role).toBe("student");
		expect(userRow(app, "par-a@team.test")?.role).toBe("admin");
	}, auth0Options);
});
```

If the link test is refused by 1.7's implicit-linking rules, adjust only the harness (e.g. `auth0User` already sets `email_verified: true`). Don't change the config to loosen linking without flagging it in review: today's behaviour links verified Auth0 emails.

- [ ] **Step 6: Run the suite to confirm the bug reproduces**

Run: `LESSONS_CATALOG_REPO= bun test apps/control/src/__tests__/auth0.test.ts`
Expected FAIL: "a new user with the admin permission becomes admin" (role `student`), "permissions are re-read on every sign-in", "a second linked Auth0 identity's permission sets the role", and the concurrency test's admin half.
Expected PASS: the deny, forged-claim, unsigned-token, account-key, and `resolveAuth0Role` tests.
If anything else fails, it's harness fallout from Steps 3–4; fix it before going on.

- [ ] **Step 7: Implement the carrier and hooks**

- Create `apps/control/src/auth/auth0-role.ts` with the Interfaces above.
- `app.ts`: the `/api/auth/*` dispatch becomes `return runWithAuthRequest(() => storage.auth.handler(request));`.
- `providers.ts` `mapProfileToUser`: the deny branch is unchanged. On success, call `setAuth0Role(role)` and return `{}`. Rewrite the comment above it to say the role reaches the row through the carrier and database hooks, because better-auth ≥1.6.21 drops `input: false` fields from profiles. Update the `getUserInfo` comment: better-auth 1.7 has already verified the ID token's signature, issuer, audience and nonce before this runs.
- `auth.ts` `databaseHooks.user.create.before`: in the `isAuth0Callback(ctx)` branch, `role = getAuth0Role()`. If it's undefined, log an error and `throw new Error("Auth0 sign-in reached user creation without a role")`. Otherwise return `{ data: { ...user, slug, role } }` as now.
- `auth.ts` add `databaseHooks.user.update.before: async (data) => { const role = getAuth0Role(); if (role) return { data: { ...data, role } }; }`.

- [ ] **Step 8: Run the Auth0 suite**

Run: `LESSONS_CATALOG_REPO= bun test apps/control/src/__tests__/auth0.test.ts`
Expected: all pass.

- [ ] **Step 9: Run the full control-plane suite and typecheck**

Run: `LESSONS_CATALOG_REPO= bun run test && bun run typecheck`
Expected: all pass. Fix 1.7 fallout elsewhere minimally, e.g. `classroom-plugin.ts` internals, `auth.test.ts`, `auth-demo.test.ts`. Typecheck errors in `apps/web` from `signIn.oauth2` are expected here and are fixed in Task 2. If they block `bun run typecheck`, run `bunx tsc -b apps/control` instead and leave web for Task 2.

- [ ] **Step 10: Commit**

```bash
bun run check:fix
git add apps/control apps/web/package.json bun.lock
git commit -m "chore(auth): upgrade better-auth to 1.7; write Auth0 role via db hooks"
```

---

### Task 2: Web client on the social sign-in path

**Files:**
- Modify: `apps/web/src/lib/auth-client.ts`
- Modify: `apps/web/src/routes/LoginPage.tsx:112-129` (`signIn`)

**Interfaces:**
- Consumes: the server's 1.7 `/api/auth/sign-in/social` accepting `provider: "auth0"` (Task 1).

- [ ] **Step 1: Drop the generic OAuth client plugin**

`auth-client.ts`: remove the `genericOAuthClient` import and the `plugins` entry, so it's `createAuthClient({ baseURL: window.location.origin })`.

- [ ] **Step 2: One sign-in call for all providers**

`LoginPage.tsx` `signIn`: delete the `provider === "auth0"` branch and its comment. All providers call `authClient.signIn.social({ provider, callbackURL: "/", errorCallbackURL: "/login" })`.

- [ ] **Step 3: Verify**

Run: `bun run typecheck && bun run test:web`
Expected: all pass.

- [ ] **Step 4: Commit**

```bash
bun run check:fix
git add apps/web
git commit -m "chore(web): sign in to Auth0 through signIn.social"
```

---

### Task 3: Full verification tier

**Files:**
- Modify only as fallout requires; most likely `e2e/fixtures/auth.ts` (`loginAs`), because 1.7 binds the cookie cache to the `session_token` cookie.

- [ ] **Step 1: Run the E2E tiers**

Run: `bun run e2e && bun run e2e:security`
Expected: all pass. For a failure, find whether 1.7 changed the cookie or session shape, and adjust the fixture to match what better-auth now issues. Do not weaken assertions.

- [ ] **Step 2: Run the gate**

Run: `LESSONS_CATALOG_REPO= bun run verify`
Expected: exits 0.

- [ ] **Step 3: Commit (skip if nothing changed)**

```bash
bun run check:fix
git add e2e
git commit -m "test(e2e): adapt fixtures to better-auth 1.7 sessions"
```

---

### Task 4: Docs, decision log, operator note

**Files:**
- Create: `docs/decisions/053-better-auth-1-7.md`
- Modify: `docs/decisions/048-auth0-rbac-permissions.md` (pointer at top)
- Modify: `docs/deploying/oauth-credentials.md:38,96` (+ upgrade note)
- Modify: `docs/reference/configuration.md:57`, `docs/deploying/gcloud.md:132`, `.env.example:73`
- Modify: `AGENTS.md` (Auth0 paragraph; decision range `011–052` → `011–053` in Key References)

- [ ] **Step 1: Replace the callback URL everywhere**

Every `/api/auth/oauth2/callback/auth0` becomes `/api/auth/callback/auth0` in the files listed above (not in `docs/decisions/044`, which is history).
Verify: `grep -rn "oauth2/callback" --exclude-dir=node_modules --exclude-dir=graphify-out --exclude-dir=vendor . | grep -v docs/decisions/0` prints nothing.

- [ ] **Step 2: Operator upgrade note in `oauth-credentials.md`**

In the Auth0 section, add a Docusaurus `:::warning Upgrading to <release>` admonition. It says:
- Before updating, add `<BETTER_AUTH_URL>/api/auth/callback/auth0` to the Auth0 application's **Allowed Callback URLs**. Auth0 accepts a comma-separated list, so keep the old URL until the update is done, then remove it.
- Sign-in fails with a callback-URL mismatch until the new URL is added.
- ID tokens are now signature-checked against the tenant's published keys. Standard Auth0 tenants need no change.

Use the next release tag if known; otherwise write "the release that upgrades to better-auth 1.7" and flag it in the PR. Put the same operator step in the PR description so it carries into the release notes.

- [ ] **Step 3: Write decision 053**

Follow the shape of 048 (`## Decision`, bullets, `## Validation`). Content:
- why 1.7 (security fixes; #34 pin);
- the role write moved from `mapProfileToUser` output to the request-scoped carrier plus `user.create.before` / `user.update.before`, with alternatives B (after-hook plus cookie re-issue) and C (`input: true`) and why each was rejected, citing better-auth#10196;
- the carrier is entered in `app.ts` and is fail-closed on create;
- the callback URL change and its operator step;
- the trust model: the ID token is now verified by better-auth (JWKS, issuer, audience, nonce); the access token is still trusted as delivered by the token endpoint;
- Validation: the `auth0.test.ts` fake issuer now signs ID tokens; list the new tests; a real-tenant round trip is still outstanding (or record it if Step 6 ran).

Add one line at the top of 048: `> The "neither token's signature is checked" point is superseded for the ID token by [053](./053-better-auth-1-7.md).`

- [ ] **Step 4: AGENTS.md**

In the Auth0 SSO paragraph:
- replace "via Better Auth's `genericOAuth`" with "via Better Auth's `genericOAuth` (on the social-provider path since 1.7; callback `/api/auth/callback/auth0`)";
- append `053-better-auth-1-7.md` to its "See" list;
- add after the `mapProfileToUser` sentence: "the role reaches the user row through a request-scoped carrier and `user.create`/`update.before` hooks, since better-auth drops `input: false` fields from provider profiles".

Bump the Key References range to `011–053`.

- [ ] **Step 5: Build docs and commit**

Run: `bun run docs:build`
Expected: succeeds with no broken-link errors.

```bash
bun run check:fix
git add docs AGENTS.md .env.example
git commit -m "docs(auth): better-auth 1.7 Auth0 callback URL and decision 053"
```

- [ ] **Step 6: Real-tenant check (human, before tagging)**

Not automatable. Against a dev Auth0 tenant, with the new callback URL added:
- sign in with the user permission → `student`;
- grant the admin permission and sign in again → `admin` immediately;
- remove all permissions → the `/login?error=…` message.

Record the result in decision 053's Validation section.

- [ ] **Step 7: Refresh the knowledge graph**

Run: `graphify update .`
