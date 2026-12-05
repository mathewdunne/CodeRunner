import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, test, vi } from "vitest";

const { socialSignIn } = vi.hoisted(() => ({
	socialSignIn: vi.fn(),
}));

vi.mock("../lib/auth-client", () => ({
	authClient: { signIn: { social: socialSignIn } },
}));

import { LoginPage } from "./LoginPage";

describe("LoginPage", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
		socialSignIn.mockReset();
	});

	test("Auth0 signs in through the social provider path", async () => {
		vi.stubGlobal(
			"fetch",
			vi.fn().mockResolvedValue({
				ok: true,
				json: async () => ({ providers: ["auth0"] }),
			}),
		);
		render(
			<MemoryRouter initialEntries={["/login"]}>
				<LoginPage />
			</MemoryRouter>,
		);

		await userEvent.click(
			await screen.findByRole("button", { name: /Sign in with Auth0/ }),
		);

		expect(socialSignIn).toHaveBeenCalledWith({
			provider: "auth0",
			callbackURL: "/",
			errorCallbackURL: "/login",
		});
	});
});
