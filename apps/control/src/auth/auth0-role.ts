/**
 * Carries the Auth0 role from the profile mapper to the user-row write.
 *
 * Better Auth (since 1.6.21) drops provider-profile values for `input: false`
 * fields such as `role`, so `mapProfileToUser` can't set it directly. It
 * resolves the role here instead, and the `user.create.before` /
 * `user.update.before` database hooks write it during the same request.
 * Every `/api/auth/*` request runs in its own store (see `app.ts`), so
 * concurrent sign-ins can't see each other's role.
 */
import { AsyncLocalStorage } from "node:async_hooks";

export type Auth0Role = "admin" | "student";

const store = new AsyncLocalStorage<{ role?: Auth0Role }>();

/** Run one auth request with its own, empty role store. */
export function runWithAuthRequest<T>(fn: () => T): T {
	return store.run({}, fn);
}

export function setAuth0Role(role: Auth0Role): void {
	const current = store.getStore();
	if (!current) {
		throw new Error("Auth0 role set outside an auth request");
	}
	current.role = role;
}

export function getAuth0Role(): Auth0Role | undefined {
	return store.getStore()?.role;
}
