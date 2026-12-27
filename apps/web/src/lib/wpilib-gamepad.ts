import type { GamepadState } from "@/lib/contracts";

/**
 * WPILib 2027's gamepad numbering (`org.wpilib.driverstation.Gamepad`), which is
 * SDL's and not the browser's. Like WPILib's own simulator, the D-pad goes out
 * as buttons and no POV is sent.
 */
export const WPILIB_AXES = [
	"leftX",
	"leftY",
	"rightX",
	"rightY",
	"leftTrigger",
	"rightTrigger",
] as const;

export const WPILIB_BUTTONS = [
	"a",
	"b",
	"x",
	"y",
	"back",
	"guide",
	"start",
	"leftStick",
	"rightStick",
	"leftBumper",
	"rightBumper",
	"dpadUp",
	"dpadDown",
	"dpadLeft",
	"dpadRight",
] as const;

export type WpilibAxis = (typeof WPILIB_AXES)[number];
export type WpilibButton = (typeof WPILIB_BUTTONS)[number];

export function wpilibGamepadState(
	axis: (name: WpilibAxis) => number,
	button: (name: WpilibButton) => boolean,
): GamepadState {
	return {
		axes: WPILIB_AXES.map(axis),
		buttons: WPILIB_BUTTONS.map(button),
		povs: [],
	};
}
