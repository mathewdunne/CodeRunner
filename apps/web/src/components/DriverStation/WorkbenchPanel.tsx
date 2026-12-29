import { useState } from "react";
import type { RunConnection } from "@/hooks/useRunChannel";
import type {
	DriverStationPatch,
	SimRunMode,
	SimRunStatus,
	SimStatusResponse,
} from "@/lib/contracts";
import type { InputMode } from "@/state/store";
import { AllianceToggle } from "./AllianceToggle";
import { EnableDisableRow } from "./EnableDisableRow";
import { ModeColumn } from "./ModeColumn";
import { OpModeSelect } from "./OpModeSelect";
import { SimControlsBlock } from "./SimControlsBlock";
import { StatusTileRow } from "./StatusTile";

interface WorkbenchPanelProps {
	runStatus: SimRunStatus;
	sessionReady: boolean;
	simulationStatus: SimStatusResponse | null;
	runConnection: RunConnection;
	inputMode: InputMode;
	keyboardCaptureActive: boolean;
	onStartRun: (mode: SimRunMode) => void;
	onStopRun: () => void;
	onRestartRun: () => void;
	onSetDriverStation: (patch: DriverStationPatch) => void;
}

export function WorkbenchPanel({
	runStatus,
	sessionReady,
	simulationStatus,
	runConnection,
	inputMode,
	keyboardCaptureActive,
	onStartRun,
	onStopRun,
	onRestartRun,
	onSetDriverStation,
}: WorkbenchPanelProps) {
	const driverStation = simulationStatus?.driverStation ?? {
		enabled: false,
		mode: "teleop" as const,
		opModes: [],
		opModeId: null,
		eStopped: false,
		alliance: "blue1" as const,
	};
	// The robot only lists its op modes while it runs. Keep showing the last list
	// so the selector doesn't come and go with every run.
	const [lastListed, setLastListed] = useState<typeof driverStation | null>(
		null,
	);
	const listsOpModes = driverStation.opModes.length > 0;
	if (listsOpModes && lastListed !== driverStation) {
		setLastListed(driverStation);
	} else if (!listsOpModes && driverStation.enabled && lastListed) {
		// Only a robot without op modes stays enabled with none listed.
		setLastListed(null);
	}
	const shownOpModes = listsOpModes ? driverStation : lastListed;

	const halConnection = simulationStatus?.halsim.connection ?? "disconnected";
	const canEnable = Boolean(simulationStatus?.comms.canEnable && sessionReady);

	return (
		<div
			className="grid h-full min-h-0 w-[560px] shrink-0 overflow-hidden gap-2.5 border-r border-border p-3"
			style={{
				gridTemplateColumns: "1fr 130px",
				gridTemplateRows:
					"minmax(60px, 0.7fr) minmax(64px, 0.95fr) minmax(48px, 1fr)",
			}}
		>
			{/* Row 1, col 1: Sim controls */}
			<div className="min-h-0">
				<SimControlsBlock
					runStatus={runStatus}
					sessionReady={sessionReady}
					onStart={onStartRun}
					onStop={onStopRun}
					onRestart={onRestartRun}
				/>
			</div>

			{/* Right column spans all rows: Mode + Alliance */}
			<div className="row-span-3 flex min-h-0 flex-col gap-1.5 overflow-hidden rounded-lg border border-border bg-card p-1.5">
				<ModeColumn
					mode={driverStation.mode}
					onSelect={(mode) =>
						onSetDriverStation(
							driverStation.enabled ? { enabled: false, mode } : { mode },
						)
					}
				/>
				<AllianceToggle
					alliance={driverStation.alliance}
					enabled={driverStation.enabled}
					onSelect={(alliance) => onSetDriverStation({ alliance })}
				/>
			</div>

			{/* Row 2, col 1: Status tiles */}
			<div className="min-h-0">
				<StatusTileRow
					halConnection={halConnection}
					runConnection={runConnection}
					runStatus={runStatus}
					joystickStatus={simulationStatus?.joysticks.status ?? "unknown"}
					inputMode={inputMode}
					keyboardCaptureActive={keyboardCaptureActive}
				/>
			</div>

			{/* Row 3, col 1: Op mode, then Enable / Disable */}
			<div className="flex min-h-0 gap-2.5">
				<OpModeSelect
					mode={driverStation.mode}
					opModes={shownOpModes?.opModes ?? []}
					opModeId={shownOpModes?.opModeId ?? null}
					disabled={!listsOpModes || runStatus !== "running"}
					onSelect={(opModeId) => onSetDriverStation({ opModeId })}
				/>
				<div className="min-w-0 flex-[2]">
					<EnableDisableRow
						enabled={driverStation.enabled}
						canEnable={canEnable}
						blockedReason={simulationStatus?.comms.enableBlockedReason ?? null}
						onSetEnabled={(enabled) => onSetDriverStation({ enabled })}
					/>
				</div>
			</div>
		</div>
	);
}
