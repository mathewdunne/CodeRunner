import { describe, expect, test } from "vitest";
import type { GamepadFrame } from "@/hooks/useGamepad";
import {
	gamepadFrameToWpilib,
	gamepadStateToVisualizerFrame,
} from "./gamepad-mapping";

function frame(
	axes: number[] = [0, 0, 0, 0],
	pressed: Record<number, number> = {},
): GamepadFrame {
	return {
		axes,
		buttons: Array.from({ length: 17 }, (_, i) => ({
			pressed: i in pressed,
			value: pressed[i] ?? 0,
		})),
	};
}

describe("gamepadFrameToWpilib", () => {
	test("axes are left stick, right stick, then triggers", () => {
		expect(
			gamepadFrameToWpilib(frame([0.5, -0.25, 0.1, -0.9], { 6: 1, 7: 0.4 }))
				.axes,
		).toEqual([0.5, -0.25, 0.1, -0.9, 1, 0.4]);
	});

	// Numbers from org.wpilib.driverstation.Gamepad$Button, 2027.1-1.0-beta.
	test.each([
		["A", 0, 0],
		["B", 1, 1],
		["X", 2, 2],
		["Y", 3, 3],
		["Back", 8, 4],
		["Guide", 16, 5],
		["Start", 9, 6],
		["left stick", 10, 7],
		["right stick", 11, 8],
		["left bumper", 4, 9],
		["right bumper", 5, 10],
		["D-pad up", 12, 11],
		["D-pad down", 13, 12],
		["D-pad left", 14, 13],
		["D-pad right", 15, 14],
	])("%s is browser button %i and WPILib button %i", (_name, from, to) => {
		const input = frame([0, 0, 0, 0], { [from]: 1 });
		const state = gamepadFrameToWpilib(input);
		expect(state.buttons).toEqual(
			Array.from({ length: 15 }, (_, i) => i === to),
		);
		expect(gamepadStateToVisualizerFrame(state)).toEqual(input);
	});

	test("the picture shows sticks and triggers", () => {
		const input = frame([0.5, -0.25, 0.1, -0.9], { 6: 1, 7: 0.4 });
		expect(gamepadStateToVisualizerFrame(gamepadFrameToWpilib(input))).toEqual(
			input,
		);
	});

	test("clamps out-of-range axes", () => {
		expect(gamepadFrameToWpilib(frame([2, -2, 3, -3])).axes).toEqual([
			1, -1, 1, -1, 0, 0,
		]);
	});

	test("missing values default to 0/false, with no POV", () => {
		expect(gamepadFrameToWpilib({ axes: [], buttons: [] })).toEqual({
			axes: [0, 0, 0, 0, 0, 0],
			buttons: Array(15).fill(false),
			povs: [],
		});
	});
});
