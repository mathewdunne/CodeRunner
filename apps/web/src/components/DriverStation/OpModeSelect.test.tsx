import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, test, vi } from "vitest";
import type { OpMode } from "@/lib/contracts";
import { OpModeSelect } from "./OpModeSelect";

function opMode(id: string, name: string, extra: Partial<OpMode> = {}): OpMode {
	return { id, name, group: "", description: "", mode: "teleop", ...extra };
}

const OP_MODES = [
	opMode("1", "Drive"),
	opMode("2", "Arm Demo", {
		group: "Demos",
		description: "Moves the arm slowly",
	}),
	opMode("3", "Taxi", { mode: "auto" }),
];

describe("OpModeSelect", () => {
	test("shows nothing for a robot without op modes", () => {
		const { container } = render(
			<OpModeSelect
				mode="teleop"
				opModes={[]}
				opModeId={null}
				onSelect={() => {}}
			/>,
		);
		expect(container).toBeEmptyDOMElement();
	});

	test("asks for a pick, then lists only the current mode's op modes by group", async () => {
		const user = userEvent.setup();
		const onSelect = vi.fn();
		render(
			<OpModeSelect
				mode="teleop"
				opModes={OP_MODES}
				opModeId={null}
				onSelect={onSelect}
			/>,
		);
		const trigger = screen.getByTestId("ds-op-mode");
		expect(trigger).toHaveTextContent("Select an op mode");

		await user.click(trigger);
		expect(await screen.findAllByRole("menuitemradio")).toHaveLength(2);
		const demo = within(screen.getByRole("group", { name: "Demos" })).getByRole(
			"menuitemradio",
			{ name: "Arm Demo" },
		);
		expect(demo).toHaveAttribute("title", "Moves the arm slowly");

		await user.click(demo);
		expect(onSelect).toHaveBeenCalledWith("2");
	});

	test("names the selected op mode", () => {
		render(
			<OpModeSelect
				mode="auto"
				opModes={OP_MODES}
				opModeId="3"
				onSelect={() => {}}
			/>,
		);
		expect(screen.getByTestId("ds-op-mode")).toHaveTextContent("Taxi");
	});

	test("says when the current mode has none", () => {
		render(
			<OpModeSelect
				mode="utility"
				opModes={OP_MODES}
				opModeId={null}
				onSelect={() => {}}
			/>,
		);
		const trigger = screen.getByTestId("ds-op-mode");
		expect(trigger).toHaveTextContent("No Utility op modes");
		expect(trigger).toBeDisabled();
	});
});
