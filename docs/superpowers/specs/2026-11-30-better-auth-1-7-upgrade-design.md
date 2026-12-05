# better-auth 1.7 upgrade (gh #38) — design

## Intent

Move `better-auth` off the exact `1.6.20` pin (#34) to `^1.7.29` so every
provider (GitHub, Google, Auth0, classroom guests) gets the security fixes
shipped since 1.6.21. At least one external operator runs Auth0 in
production, so Auth0 sign-in must behave exactly as it does today
(decisions 044/048); the only thing allowed to change for them is a one-time
Auth0 dashboard edit, documented, that they make before upgrading.

## Goals

- `better-auth` and the web client on `^1.7.29` (both `apps/control` and
  `apps/web`), lockfile updated.
- Auth0 behaviour unchanged:
  - role re-read from access-token RBAC `permissions` at **every** sign-in,
    and the session handed out by that sign-in carries the new role;
  - users with no permission rejected **before** any user, account, or
    session row is written, redirected to `/login?error=<message>`;
  - an ID-token `permissions` claim grants nothing;
  - each linked Auth0 identity is judged on its own permissions;
  - verified `CODERUNNER_ADMIN_EMAIL` addresses are admin.
- GitHub/Google allowlist flow and classroom guest flow unchanged.
- `bun run test`, `bun run test:web`, `bun run e2e`, `bun run e2e:security`,
  `bun run verify` all green.

## Non-goals

- Keeping the old `/api/auth/oauth2/callback/auth0` URL working (decided:
  the admin updates the tenant — see below).
- Adopting other 1.7 features (`validateUserInfo`, account cookies, etc.).
- Changing how roles are mapped (`resolveAuth0Role` stays as is).

## Anti-goals

- Any path where an Auth0 user lands as `student` when they should be admin,
  or as admin when they should be denied — silently. A missing role on the
  Auth0 path must fail closed (sign-in refused), never fall back to the
  `student` default.
- Making `role` writable from client input (e.g. `input: true`), even
  guarded: `update-user` and any future input-taking endpoint would become a
  privilege-escalation path.

## What 1.7 changes that touches us

Verified against the 1.7.29 package source and the official 1.7 upgrade guide.

1. **`input: false` fields are dropped from provider profiles** (since
   1.6.21, better-auth#10196). `parseAdditionalUserInputFromProviderProfile`
   skips them on both create and the sign-in `overrideUserInfo` update, so the
   `role` returned by `mapProfileToUser` never reaches the row.
2. **genericOAuth is rebuilt on the social-provider path.** Providers are
   registered into `ctx.socialProviders`; sign-in is `signIn.social({ provider:
   "auth0" })` (the `provider` type is `(string & {}) | ...`, so `"auth0"`
   type-checks); callback is the core `/callback/:id` endpoint, i.e.
   `/api/auth/callback/auth0`. `/oauth2/callback/:providerId` and
   `genericOAuthClient()` are gone.
3. **Discovery providers verify the ID token.** Auth0's discovery document
   has `jwks_uri`, `issuer`, and `id_token_signing_alg_values_supported`, so
   1.7 verifies the ID token signature/issuer/audience against the JWKS and
   binds a nonce (sent on the authorize URL). Our custom `getUserInfo` still
   runs, after verification; its `sub` must equal the verified token's `sub`
   (it does — it spreads the ID-token claims).
4. PKCE now defaults on (Auth0 supports it). `authorizationUrlParams` must be
   a plain string map (ours is `{ audience }`). `mapProfileToUser` may not
   return `id` (ours returns only `role`).
5. Account schema is unchanged from 1.6 as of 1.7.3; existing Auth0 account
   rows (`providerId = "auth0"`, `accountId = sub`) keep matching.
   `storage.ts` already runs `getMigrations` at startup.
6. A `mapProfileToUser` throw still propagates out of the callback before
   `handleOAuthUserInfo`, so the existing `APIError("FOUND", …)` redirect
   remains the pre-creation denial.

## Approaches considered (role write)

- **A. Request-scoped carry + database hooks (chosen).** `mapProfileToUser`
  stays the gate and resolves the role; it puts the role in a per-request
  `AsyncLocalStorage` store. `databaseHooks.user.create.before` (new users)
  and a new `databaseHooks.user.update.before` (returning/linking users —
  1.7 calls `updateUser` on every sign-in because `overrideUserInfo` is on)
  write it onto the row. The session cookie is built from the row those
  calls return, so the new role is in the session immediately. Uses only
  public better-auth API, and matches upstream's stated intent in
  better-auth#10196: server-owned (`input: false`) fields are set by server
  code, not by provider profiles. The cost is an implicit link between two
  callbacks through request-scoped state; it is kept small (one module, one
  value, fail-closed on create) and every path (create, update, link) is
  covered by the round-trip tests.
- **B. After-hook rewrite.** Update the role in `hooks.after` on the
  callback. Leaves a window where the row and the 5-minute cookie cache hold
  the stale role unless we re-issue the session cookie by hand; more moving
  parts.
- **C. `input: true` on `role` + block it on input endpoints.** Fails open
  for any endpoint we forget. Rejected (anti-goal).

Also considered and rejected: carrying the role via better-auth's internal
endpoint-context ALS (`@better-auth/core/context`) — works, but couples us to
a non-public module.

## Decided

- **Callback URL:** the Auth0 admin adds
  `<BETTER_AUTH_URL>/api/auth/callback/auth0` to the Auth0 application's
  *Allowed Callback URLs* **before** upgrading (Auth0 accepts a list, so
  adding it early means no downtime); the old URL can be removed afterwards.
  No compatibility shim.
- **Role write:** approach A.

## Design

### Server (`apps/control/src/auth/`)

- **Role carrier** (in `providers.ts` or a small sibling module): one
  `AsyncLocalStorage<{ auth0Role?: "admin" | "student" }>`, with
  `runWithAuthRequest(fn)`, `setAuth0Role(role)`, `takeAuth0Role()` /
  `getAuth0Role()`. Used only by `auth.ts`, `providers.ts`, and the one
  dispatch line in `app.ts`.
- **`app.ts`**: the single `/api/auth/*` dispatch becomes
  `runWithAuthRequest(() => storage.auth.handler(request))`, so every auth
  request runs inside a fresh store. Done at the call site rather than by
  wrapping/spreading the `betterAuth` instance, which would be fragile.
  Tests going through `app.fetch` exercise it.
- **`mapProfileToUser`**: unchanged gate (deny → `APIError("FOUND")` redirect
  with the same message). On success, `setAuth0Role(role)` and return `{}`
  (or keep returning `{ role }` — harmless, it's dropped; prefer `{}` so
  nothing relies on it).
- **`isAuth0Callback`**: match `ctx.path === "/callback/:id" &&
  ctx.params?.id === "auth0"`.
- **`databaseHooks.user.create.before`**: on the Auth0 callback, take the
  role from the carrier; if absent, throw (fail closed — should be
  unreachable). Classroom and allowlist branches unchanged.
- **`databaseHooks.user.update.before`** (new): if the carrier holds an Auth0
  role, return `{ data: { ...data, role } }`; otherwise pass `data` through
  untouched. This covers plain sign-in and link-by-email (1.7 runs the
  `overrideUserInfo` update after linking too).
- **`hooks.after`**: logic unchanged; it already excludes the Auth0 callback
  from the allowlist check via `isAuth0Callback`, which now matches the same
  `/callback/:id` path as GitHub/Google.
- **`buildAuth0Plugin`**: no structural change; `auth0({...})` +
  `overrideUserInfo` + `authorizationUrlParams` + custom `getUserInfo` all
  carry over. Update the comment block (ID token is now verified by
  better-auth).
- **`classroom-plugin.ts`**: expected to compile unchanged
  (`internalAdapter.createUser/findUserById/createSession`,
  `setSessionCookie`); fix only if typecheck or tests say otherwise.

### Web (`apps/web/src/`)

- `lib/auth-client.ts`: drop `genericOAuthClient()` (and the plugins array if
  it becomes empty).
- `routes/LoginPage.tsx`: Auth0 uses the same `authClient.signIn.social({
  provider, callbackURL, errorCallbackURL })` call as GitHub/Google; delete
  the `provider === "auth0"` special case.

### Tests (`apps/control/src/__tests__/auth0.test.ts`)

- The fake Auth0 tenant becomes a real OIDC issuer so tests run the
  production path: generate an RS256 key pair once, serve it at `jwks_uri`,
  advertise `issuer`, `jwks_uri`, and `id_token_signing_alg_values_supported`
  in discovery, and sign ID tokens with `iss`, `aud` (client id), `iat`,
  `exp`, and the `nonce` taken from the authorize URL. Access tokens stay
  unsigned JWTs (better-auth doesn't verify them; neither do we — 048).
  Use `jose` (already in the tree via better-auth) as an explicit
  `devDependency` of `apps/control`.
- `auth0Login` hits `/api/auth/sign-in/social` with `{ provider: "auth0" }`
  and calls back on `/api/auth/callback/auth0`.
- All existing round-trip tests keep their assertions. Add one: an unsigned
  ID token is rejected and creates no user (guards the trust-model change
  recorded in 053). Don't add tests that only re-check better-auth itself
  (PKCE params, the old route's absence).
- Regression guard for the actual bug: "new admin-permission user is admin"
  and "promotion lands in the DB and the session" already fail on ≥1.6.21
  without the fix — confirm they fail before the change and pass after.
- Rest of the suites: run all tiers; fix fallout from 1.7 (e.g. cookie-cache
  binding to the session-token cookie in `e2e/fixtures/auth.ts` `loginAs`)
  as it surfaces, keeping changes minimal.

### Pin

- `apps/control/package.json` and `apps/web/package.json`:
  `"better-auth": "^1.7.29"`; `bun install`; commit `bun.lock`.

### Docs

- `docs/deploying/oauth-credentials.md`: Auth0 callback becomes
  `<BETTER_AUTH_URL>/api/auth/callback/auth0` (table + setup steps), plus an
  **Upgrading** admonition: add the new URL to Allowed Callback URLs before
  updating to this release, remove the old one after; note ID tokens are now
  signature-verified (no action needed for standard Auth0 tenants).
- Same URL fix in `docs/reference/configuration.md`, `docs/deploying/gcloud.md`,
  `.env.example`.
- New decision `docs/decisions/053-better-auth-1-7.md`: why the role moved
  from `mapProfileToUser` output to the request-scoped carrier + db hooks
  (approaches A/B/C), the callback-URL break and its operator step, and that
  048's "neither token's signature is checked" is now "the ID token is
  verified by better-auth; the access token is still trusted from the token
  endpoint". Add a one-line pointer at the top of 048 to 053.
- `AGENTS.md` Auth0 paragraph: "via Better Auth's `genericOAuth` (social
  provider path since 1.7)" and point to 053; bump the decision range
  (011–053).
- Release notes for the tag that ships this: call out the Auth0 callback URL
  step.

## Left to the builder

- Exact module/function names for the role carrier.
- Whether `update.before` also needs to guard on `isAuth0Callback(ctx)`
  (the carrier is only ever populated on that path, so it's belt and braces).
- How to source the authorize-URL `nonce` in the test helper (parse it from
  the returned `url`, the same way `state` is parsed today).

## Validation

- Mocked tiers above, all green, plus `bun run verify`.
- Not covered by automation: a real Auth0 tenant round trip (never run, per
  048). With ID-token verification now on, recommend one manual sign-in
  against a dev tenant before the release is tagged.
