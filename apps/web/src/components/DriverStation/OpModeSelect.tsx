import { ChevronDown } from "lucide-react";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuGroup,
	DropdownMenuLabel,
	DropdownMenuRadioGroup,
	DropdownMenuRadioItem,
	DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { DsMode, OpMode } from "@/lib/contracts";
import { cn } from "@/lib/utils";
import { MODE_LABELS } from "./ModeColumn";

interface OpModeSelectProps {
	mode: DsMode;
	opModes: OpMode[];
	opModeId: string | null;
	/** Shows the last known op modes while the robot is not reporting any. */
	disabled?: boolean;
	onSelect: (opModeId: string) => void;
}

function groupOpModes(opModes: OpMode[]): [string, OpMode[]][] {
	const groups = new Map<string, OpMode[]>();
	for (const opMode of opModes) {
		groups.set(opMode.group, [...(groups.get(opMode.group) ?? []), opMode]);
	}
	// Ungrouped op modes ("") sort first.
	return [...groups].sort(([a], [b]) => a.localeCompare(b));
}

/** Picks the op mode to run. Renders nothing for robots that have none. */
export function OpModeSelect({
	mode,
	opModes,
	opModeId,
	disabled = false,
	onSelect,
}: OpModeSelectProps) {
	if (opModes.length === 0) return null;

	const options = opModes.filter((opMode) => opMode.mode === mode);
	const selected = options.find((opMode) => opMode.id === opModeId);
	const label =
		selected?.name ??
		(options.length === 0
			? `No ${MODE_LABELS[mode]} op modes`
			: "Select an op mode");

	return (
		<DropdownMenu>
			<DropdownMenuTrigger
				disabled={disabled || options.length === 0}
				title={selected?.description || undefined}
				data-testid="ds-op-mode"
				className={cn(
					"flex min-w-0 flex-1 items-center gap-1.5 rounded-lg border bg-card px-3 text-left transition-colors enabled:hover:bg-white/[0.05] disabled:cursor-not-allowed disabled:opacity-45",
					!disabled && !selected && options.length > 0
						? "border-amber-400/60 text-amber-100"
						: "border-border",
				)}
			>
				<span className="min-w-0 flex-1">
					<span className="block text-[9.5px] font-medium uppercase tracking-[0.14em] text-muted-foreground">
						Op mode
					</span>
					<span
						className={cn(
							"line-clamp-2 text-xs font-semibold leading-tight",
							options.length === 0 && "text-muted-foreground",
						)}
					>
						{label}
					</span>
				</span>
				<ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
			</DropdownMenuTrigger>
			<DropdownMenuContent className="min-w-48">
				<DropdownMenuRadioGroup
					value={opModeId}
					onValueChange={(value: string) => onSelect(value)}
				>
					{groupOpModes(options).map(([group, members]) => (
						<DropdownMenuGroup key={group}>
							{group ? <DropdownMenuLabel>{group}</DropdownMenuLabel> : null}
							{members.map((opMode) => (
								<DropdownMenuRadioItem
									key={opMode.id}
									value={opMode.id}
									title={opMode.description || undefined}
									closeOnClick
									className="wrap-anywhere"
								>
									{opMode.name}
								</DropdownMenuRadioItem>
							))}
						</DropdownMenuGroup>
					))}
				</DropdownMenuRadioGroup>
			</DropdownMenuContent>
		</DropdownMenu>
	);
}
