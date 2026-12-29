import { render, screen } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import type { SimRunStatus, SimStatusResponse } from "@/lib/contracts";
import { WorkbenchPanel } from "./WorkbenchPanel";

function panel(
	runStatus: SimRunStatus,
	driverStation: Partial<SimStatusResponse["driverStation"]> = {},
) {
	const status = {
		driverStation: {
			enabled: false,
			mode: "teleop",
			opModes: [],
			opModeId: null,
			eStopped: false,
			alliance: "blue1",
			...driverStation,
		},
		halsim: { connection: "connected" },
		comms: { canEnable: true, enableBlockedReason: null },
		joysticks: { status: "unknown" },
	} as unknown as SimStatusResponse;
	return (
		<WorkbenchPanel
			runStatus={runStatus}
			sessionReady
			simulationStatus={status}
			runConnection="connected"
			inputMode="controller"
			keyboardCaptureActive={false}
			onStartRun={vi.fn()}
			onStopRun={vi.fn()}
			onRestartRun={vi.fn()}
			onSetDriverStation={vi.fn()}
		/>
	);
}

const listed = {
	opModes: ["Drive", "Demo"].map((name) => ({
		id: name,
		name,
		group: "",
		description: "",
		mode: "teleop" as const,
	})),
	opModeId: "Demo",
};

test("keeps the op mode selector, turned off, between runs", () => {
	const { rerender } = render(panel("idle"));
	expect(screen.queryByTestId("ds-op-mode")).toBeNull();

	rerender(panel("running", listed));
	expect(screen.getByTestId("ds-op-mode")).toBeEnabled();

	for (const status of ["idle", "building", "running"] as const) {
		rerender(panel(status));
		expect(screen.getByTestId("ds-op-mode")).toBeDisabled();
		expect(screen.getByTestId("ds-op-mode")).toHaveTextContent("Demo");
	}

	rerender(panel("running", listed));
	expect(screen.getByTestId("ds-op-mode")).toBeEnabled();
});

test("drops the selector once a robot without op modes is enabled", () => {
	const { rerender } = render(panel("running", listed));
	rerender(panel("running", { enabled: true }));
	expect(screen.queryByTestId("ds-op-mode")).toBeNull();
});
