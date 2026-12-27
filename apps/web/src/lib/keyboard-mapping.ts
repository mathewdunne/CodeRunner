import type { GamepadState } from "@/lib/contracts";
import { type WpilibButton, wpilibGamepadState } from "./wpilib-gamepad";

export const KEYBOARD_GAMEPAD_ID = "keyboard-standard-xbox";
export const KEYBOARD_GAMEPAD_LABEL = "Keyboard";

export const NEUTRAL_GAMEPAD_STATE: GamepadState = wpilibGamepadState(
	() => 0,
	() => false,
);

export const KEYBOARD_BINDINGS = [
	{ code: "KeyW", key: "W", action: "Left stick up", group: "Sticks" },
	{ code: "KeyA", key: "A", action: "Left stick left", group: "Sticks" },
	{ code: "KeyS", key: "S", action: "Left stick down", group: "Sticks" },
	{ code: "KeyD", key: "D", action: "Left stick right", group: "Sticks" },
	{
		code: "ArrowUp",
		key: "Arrow Up",
		action: "Right stick up",
		group: "Sticks",
	},
	{
		code: "ArrowDown",
		key: "Arrow Down",
		action: "Right stick down",
		group: "Sticks",
	},
	{
		code: "ArrowLeft",
		key: "Arrow Left",
		action: "Right stick left",
		group: "Sticks",
	},
	{
		code: "ArrowRight",
		key: "Arrow Right",
		action: "Right stick right",
		group: "Sticks",
	},
	{ code: "KeyQ", key: "Q", action: "Left trigger", group: "Shoulders" },
	{ code: "KeyO", key: "O", action: "Right trigger", group: "Shoulders" },
	{ code: "KeyE", key: "E", action: "Left bumper", group: "Shoulders" },
	{ code: "KeyU", key: "U", action: "Right bumper", group: "Shoulders" },
	{ code: "KeyK", key: "K", action: "A button", group: "Buttons" },
	{ code: "KeyL", key: "L", action: "B button", group: "Buttons" },
	{ code: "KeyJ", key: "J", action: "X button", group: "Buttons" },
	{ code: "KeyI", key: "I", action: "Y button", group: "Buttons" },
	{ code: "KeyR", key: "R", action: "Back button", group: "Buttons" },
	{ code: "KeyY", key: "Y", action: "Start button", group: "Buttons" },
	{ code: "KeyF", key: "F", action: "Left stick click", group: "Buttons" },
	{ code: "KeyH", key: "H", action: "Right stick click", group: "Buttons" },
	{ code: "KeyZ", key: "Z", action: "D-pad up", group: "D-pad" },
	{ code: "KeyX", key: "X", action: "D-pad down", group: "D-pad" },
	{ code: "KeyC", key: "C", action: "D-pad left", group: "D-pad" },
	{ code: "KeyV", key: "V", action: "D-pad right", group: "D-pad" },
] as const;

export type KeyboardBindingGroup = (typeof KEYBOARD_BINDINGS)[number]["group"];

const MAPPED_CODES: ReadonlySet<string> = new Set(
	KEYBOARD_BINDINGS.map((binding) => binding.code),
);

function pressed(codes: ReadonlySet<string>, code: string): boolean {
	return codes.has(code);
}

function digitalAxis(
	codes: ReadonlySet<string>,
	negativeCode: string,
	positiveCode: string,
): number {
	const negative = pressed(codes, negativeCode);
	const positive = pressed(codes, positiveCode);
	if (negative === positive) return 0;
	return negative ? -1 : 1;
}

export function isMappedKeyboardCode(code: string): boolean {
	return MAPPED_CODES.has(code);
}

/** Guide has no key. */
const BUTTON_CODES: Partial<Record<WpilibButton, string>> = {
	a: "KeyK",
	b: "KeyL",
	x: "KeyJ",
	y: "KeyI",
	back: "KeyR",
	start: "KeyY",
	leftStick: "KeyF",
	rightStick: "KeyH",
	leftBumper: "KeyE",
	rightBumper: "KeyU",
	dpadUp: "KeyZ",
	dpadDown: "KeyX",
	dpadLeft: "KeyC",
	dpadRight: "KeyV",
};

export function keyboardCodesToWpilib(codes: Iterable<string>): GamepadState {
	const pressedCodes = codes instanceof Set ? codes : new Set(codes);
	const axes = {
		leftX: digitalAxis(pressedCodes, "KeyA", "KeyD"),
		leftY: digitalAxis(pressedCodes, "KeyW", "KeyS"),
		rightX: digitalAxis(pressedCodes, "ArrowLeft", "ArrowRight"),
		rightY: digitalAxis(pressedCodes, "ArrowUp", "ArrowDown"),
		leftTrigger: pressed(pressedCodes, "KeyQ") ? 1 : 0,
		rightTrigger: pressed(pressedCodes, "KeyO") ? 1 : 0,
	};
	return wpilibGamepadState(
		(name) => axes[name],
		(name) => pressed(pressedCodes, BUTTON_CODES[name] ?? ""),
	);
}
