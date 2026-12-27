import { describe, expect, test } from "bun:test";
import { KEYBOARD_BINDINGS, keyboardCodesToWpilib } from "./keyboard-mapping";

describe("keyboardCodesToWpilib", () => {
	test("maps left and right stick axes", () => {
		expect(
			keyboardCodesToWpilib(["KeyW", "KeyD", "ArrowUp", "ArrowRight"]).axes,
		).toEqual([1, -1, 1, -1, 0, 0]);
		expect(
			keyboardCodesToWpilib(["KeyA", "KeyS", "ArrowLeft", "ArrowDown"]).axes,
		).toEqual([-1, 1, -1, 1, 0, 0]);
	});

	test("cancels opposite axis directions", () => {
		expect(
			keyboardCodesToWpilib(["KeyA", "KeyD", "KeyW", "KeyS"]).axes,
		).toEqual([0, 0, 0, 0, 0, 0]);
		expect(
			keyboardCodesToWpilib(["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"])
				.axes,
		).toEqual([0, 0, 0, 0, 0, 0]);
	});

	test("maps triggers to WPILib trigger axes", () => {
		expect(keyboardCodesToWpilib(["KeyQ", "KeyO"]).axes).toEqual([
			0, 0, 0, 0, 1, 1,
		]);
	});

	// Numbers from org.wpilib.driverstation.Gamepad$Button, 2027.1-1.0-beta.
	test.each([
		["KeyK", 0],
		["KeyL", 1],
		["KeyJ", 2],
		["KeyI", 3],
		["KeyR", 4],
		["KeyY", 6],
		["KeyF", 7],
		["KeyH", 8],
		["KeyE", 9],
		["KeyU", 10],
		["KeyZ", 11],
		["KeyX", 12],
		["KeyC", 13],
		["KeyV", 14],
	] as const)("%s presses WPILib button %i", (code, button) => {
		expect(keyboardCodesToWpilib([code])).toEqual({
			axes: [0, 0, 0, 0, 0, 0],
			buttons: Array.from({ length: 15 }, (_, i) => i === button),
			povs: [],
		});
	});

	test("keeps the exact Standard Xbox key assignments mapped", () => {
		const expectedCodes = [
			"KeyW",
			"KeyA",
			"KeyS",
			"KeyD",
			"ArrowUp",
			"ArrowDown",
			"ArrowLeft",
			"ArrowRight",
			"KeyQ",
			"KeyO",
			"KeyE",
			"KeyU",
			"KeyK",
			"KeyL",
			"KeyJ",
			"KeyI",
			"KeyR",
			"KeyY",
			"KeyF",
			"KeyH",
			"KeyZ",
			"KeyX",
			"KeyC",
			"KeyV",
		];

		expect(KEYBOARD_BINDINGS.map((binding) => binding.code)).toEqual(
			expectedCodes,
		);
	});
});
