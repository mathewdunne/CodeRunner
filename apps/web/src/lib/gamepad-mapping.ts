import type { GamepadFrame } from "@/hooks/useGamepad";
import type { GamepadState } from "@/lib/contracts";
import {
	WPILIB_AXES,
	WPILIB_BUTTONS,
	type WpilibButton,
	wpilibGamepadState,
} from "./wpilib-gamepad";

// Maps between a browser Gamepad API frame (standard mapping) and the WPILib
// gamepad that HALSim consumes. See https://w3c.github.io/gamepad/#remapping for
// the layout browsers report for Xbox / PS / DInput-style controllers. Its
// triggers are buttons 6 and 7; WPILib's are axes.

const BROWSER_BUTTONS: Record<WpilibButton, number> = {
	a: 0,
	b: 1,
	x: 2,
	y: 3,
	leftBumper: 4,
	rightBumper: 5,
	back: 8,
	start: 9,
	leftStick: 10,
	rightStick: 11,
	dpadUp: 12,
	dpadDown: 13,
	dpadLeft: 14,
	dpadRight: 15,
	guide: 16,
};
const BROWSER_LEFT_TRIGGER = 6;
const BROWSER_RIGHT_TRIGGER = 7;

function round4(n: number): number {
	return Math.round(n * 10000) / 10000;
}

function clamp(n: number, lo: number, hi: number): number {
	return n < lo ? lo : Math.min(n, hi);
}

export function gamepadFrameToWpilib(frame: GamepadFrame): GamepadState {
	const stick = (i: number) => round4(clamp(frame.axes[i] ?? 0, -1, 1));
	const trigger = (i: number) =>
		round4(clamp(frame.buttons[i]?.value ?? 0, 0, 1));
	const axes = {
		leftX: stick(0),
		leftY: stick(1),
		rightX: stick(2),
		rightY: stick(3),
		leftTrigger: trigger(BROWSER_LEFT_TRIGGER),
		rightTrigger: trigger(BROWSER_RIGHT_TRIGGER),
	};
	return wpilibGamepadState(
		(name) => axes[name],
		(name) => frame.buttons[BROWSER_BUTTONS[name]]?.pressed ?? false,
	);
}

/** The inverse, for drawing keyboard input on the controller picture. */
export function gamepadStateToVisualizerFrame(
	state: GamepadState,
): GamepadFrame {
	const buttons = Array.from({ length: 17 }, () => ({
		pressed: false,
		value: 0,
	}));
	WPILIB_BUTTONS.forEach((name, i) => {
		const pressed = state.buttons[i] ?? false;
		buttons[BROWSER_BUTTONS[name]] = { pressed, value: pressed ? 1 : 0 };
	});
	const axis = (name: (typeof WPILIB_AXES)[number]) =>
		state.axes[WPILIB_AXES.indexOf(name)] ?? 0;
	const left = axis("leftTrigger");
	const right = axis("rightTrigger");
	buttons[BROWSER_LEFT_TRIGGER] = { pressed: left > 0, value: left };
	buttons[BROWSER_RIGHT_TRIGGER] = { pressed: right > 0, value: right };
	return {
		axes: [axis("leftX"), axis("leftY"), axis("rightX"), axis("rightY")],
		buttons,
	};
}
