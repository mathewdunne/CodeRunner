# 053 — better-auth 1.7 and the Auth0 role write

## Decision

Upgrade `better-auth` from the exact `1.6.20` pin (#34) to the exact `1.7.29`
pin (gh #38), for the security fixes since 1.6.21. It stays pinned exactly
because a patch release (1.6.21) silently broke Auth0 roles. Bump it on
purpose, and run `auth0.test.ts` when you do. Two changes were needed to keep
Auth0 sign-in behaving as decisions 044 and 048 describe.

**The role reaches the user row through database hooks, not
`mapProfileToUser`.** Since 1.6.21 better-auth drops provider-profile values
for `input: false` fields (better-auth#10196: server-owned fields are set by
server code, not by provider profiles). `role` is `input: false`, so the role
`mapProfileToUser` returned was silently dropped and every Auth0 user became
`student`.

- `mapProfileToUser` is still the gate. It runs before better-auth creates,
  links, or updates anything, and it still rejects users with no permission
  by throwing the `/login?error=…` redirect.
- On success it puts the role in a request-scoped carrier
  (`apps/control/src/auth/auth0-role.ts`, an `AsyncLocalStorage`). `app.ts`
  enters a fresh store for every `/api/auth/*` request, so concurrent
  sign-ins can't see each other's role.
- `databaseHooks.user.create.before` writes the role for new users. If it
  finds no role on an Auth0 callback it throws rather than fall back to the
  `student` default.
- `databaseHooks.user.update.before` writes it for returning users and for
  linked identities. better-auth updates the user row on every sign-in because
  `overrideUserInfo` is on. Other updates leave the carrier empty and pass
  through untouched.
- The session cookie is built from the row those calls return, so a promotion
  or demotion is in the session that sign-in hands out.

Rejected alternatives:

- **Rewrite the role in the `hooks.after` callback.** The row and the
  5-minute cookie cache would hold the stale role unless we re-issued the
  session cookie by hand.
- **`input: true` on `role`, blocked on input endpoints.** This fails open
  for any endpoint we forget; `update-user` alone would let a user make
  themselves admin.
- **Carry the role in better-auth's own endpoint-context ALS
  (`@better-auth/core/context`).** It works, but it isn't a published API.

**Auth0 is on the social-provider path.** 1.7 rebuilds genericOAuth on the
social-provider path:

- The web client signs in with `signIn.social({ provider: "auth0" })`, and
  `genericOAuthClient()` is gone.
- The callback moves from `/api/auth/oauth2/callback/auth0` to
  `/api/auth/callback/auth0`. The old route no longer exists and there is no
  shim, so operators must add the new URL to the Auth0 application's Allowed
  Callback URLs before updating. Auth0 takes a list, so adding it first means
  no downtime. The step is documented in `docs/deploying/oauth-credentials.md`.
- `isAuth0Callback` now matches `/callback/:id` with `id === "auth0"`.

**Trust model.** 048 said neither token's signature was checked. That changes
for the ID token: Auth0's discovery document publishes `jwks_uri`, so 1.7
verifies the ID token's signature, issuer, audience, and nonce before our
`getUserInfo` runs. `requireIdTokenVerification: true` makes that a
requirement: if discovery ever lacks `jwks_uri` or `issuer`, the provider is
skipped instead of falling back to unverified tokens. The access token is still trusted as delivered by the
token endpoint, over TLS and in exchange for the code and client secret.

Operators also need the application's ID token signature algorithm at RS256,
Auth0's default. An HS256 token can't verify against the JWKS. The docs say so.

**New 1.7 entry points are closed.** One `hooks.before` on `/sign-in/social`
and `/link-social` answers 400 to each of these, so sign-in comes only through
the redirect flow, as in 1.6:

- **Client-chosen authorize params (auth0).** `/sign-in/social` takes client
  `additionalParams`, and the generic plugin merges them over our
  `authorizationUrlParams`. A user could swap `audience` for another API in
  the tenant where they hold a `coderunner:admin`-named permission, or add
  `organization` to get one org's RBAC permissions. 048's per-API scoping
  relied on the audience being ours. The client never sends them.
- **Bare ID-token sign-in (every provider).** 1.7 accepts
  `POST /sign-in/social` with an `idToken` for providers that have a JWKS
  (Auth0 and Google). That path never reaches the callback, so it
  skips the returning-user allowlist check and workspace creation; for Auth0
  it also carries no access token, so no permissions.
- **Auth0 linking.** `/link-social` with auth0 is unused. It is harmless today
  (`updateUserInfoOnLink` is off, and linking requires matching emails, which
  guests' `@classroom.invalid` addresses never have), but enabling that option
  would let the role carrier write an Auth0 role onto the linking user, guests
  included.

Existing Auth0 users keep matching their account rows: `providerId = "auth0"`
and `accountId = <sub>`. The account schema is unchanged from 1.6 as of 1.7.3.

## Validation

`apps/control/src/__tests__/auth0.test.ts`:

- The fake tenant is now a real OIDC issuer. It publishes an RS256 JWKS,
  signs ID tokens with the nonce from the authorize URL, and is keyed per
  authorization code.
- On 1.7 without the fix, five tests failed with `admin` expected and
  `student` received: new admin, admin email, promotion, linked identity, and
  concurrency. They pass with the fix.
- New tests:
  - an unsigned ID token is rejected and creates no user;
  - accounts are keyed `auth0` / `sub` as in 1.6;
  - a second linked Auth0 identity's permission sets the role in both the row
    and the session;
  - two concurrent sign-ins each get their own role;
  - client `additionalParams` (`audience`, `organization`) are refused;
  - a bare ID-token sign-in is refused, for auth0 and for Google;
  - linking an Auth0 identity is refused.
- `apps/web/src/routes/LoginPage.test.tsx` covers the client call.

`bun run verify` passes. A real Auth0 tenant round trip has not been run. Do
one before tagging, with the application on RS256:

- user permission → `student`;
- add the admin permission, sign in again → `admin` at once;
- no permission → the `/login?error=…` message.
