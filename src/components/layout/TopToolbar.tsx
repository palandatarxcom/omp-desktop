import { useGuiStore } from "../../store/gui-store";

const STATUS_LABELS: Record<string, string> = {
	missing_omp: "Missing omp",
	stopped: "Stopped",
	starting: "Starting…",
	ready: "Connected",
	restarting: "Restarting…",
	stopping: "Stopping…",
	crashed: "Crashed",
	incompatible_protocol: "Incompatible protocol",
};
export function usageLabel(
	session: { usage?: { size: number; used: number; cost?: { amount: number; currency: string } } } | undefined,
): string {
	const usage = session?.usage;
	if (!usage || !Number.isFinite(usage.size) || !Number.isFinite(usage.used) || usage.size <= 0) return "—";
	const percentage = Math.max(0, Math.min(100, Math.round((usage.used / usage.size) * 100)));
	const cost = usage.cost;
	if (cost && Number.isFinite(cost.amount) && cost.currency.trim().length > 0) {
		return `${cost.currency} ${cost.amount.toFixed(2)} · ${percentage}%`;
	}
	return `${percentage}%`;
}

export function TopToolbar() {
	const { state, dispatch } = useGuiStore();
	const workspace = state.activeWorkspaceId ? state.workspaces[state.activeWorkspaceId] : undefined;
	const session = workspace?.activeSessionId ? state.sessions[workspace.activeSessionId] : undefined;
	return (
		<header className="top-toolbar">
			<button type="button" className="toolbar-btn" onClick={() => dispatch({ type: "toggle_left_sidebar" })}>
				«
			</button>
			<div className="toolbar-title">
				<strong>{session?.title ?? "No active session"}</strong>
				<span>
					{workspace
						? `${workspace.cwd} · ${STATUS_LABELS[workspace.backendStatus] ?? workspace.backendStatus}`
						: "No workspace"}
				</span>
			</div>
			<div className="toolbar-status">
				<span className="dot" /> ACP v1
			</div>
			<div className="toolbar-spacer" />
			<button type="button" className="toolbar-btn context-ring" aria-label="Context usage">
				{usageLabel(session)}
			</button>
			<button type="button" className="toolbar-btn">
				Usage
			</button>
			<button type="button" className="toolbar-btn">
				MCP
				<span className="mcp-dot" />
			</button>
			<button type="button" className="toolbar-btn" onClick={() => dispatch({ type: "editor_panel_toggled" })}>
				Files
			</button>
			<button type="button" className="toolbar-btn" onClick={() => dispatch({ type: "terminal_panel_toggled" })}>
				Term
			</button>
			<button type="button" className="toolbar-btn" onClick={() => dispatch({ type: "toggle_right_sidebar" })}>
				»
			</button>
		</header>
	);
}
