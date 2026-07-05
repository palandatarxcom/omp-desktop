import { useCallback } from "react";
import { useGuiStore } from "../../store/gui-store";
import { TerminalTabStrip } from "./TerminalTabStrip";
import { TerminalToolbar } from "./TerminalToolbar";
import { XtermView } from "./XtermView";

function generateTabId(): string {
	return `tab-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export function TerminalPanel() {
	const { state, dispatch, ipc } = useGuiStore();
	const workspaceId = state.activeWorkspaceId;
	const workspace = workspaceId ? state.workspaces[workspaceId] : undefined;

	const tabs = workspaceId ? (state.terminal.tabsByWorkspace[workspaceId] ?? []) : [];
	const activeTabId = workspaceId ? (state.terminal.activeTabByWorkspace[workspaceId] ?? null) : null;

	const handleNewTab = useCallback(async () => {
		if (!workspaceId || !workspace) return;
		const tabId = generateTabId();
		const label = tabs.length === 0 ? "zsh" : `zsh ${tabs.length + 1}`;
		dispatch({ type: "terminal_tab_added", workspaceId, tabId, label });
		try {
			await ipc.terminalCreate({ workspaceId, tabId, cols: 80, rows: 24 });
		} catch {
			dispatch({ type: "terminal_tab_status", workspaceId, tabId, status: "exited", code: 1 });
		}
	}, [workspaceId, workspace, tabs.length, ipc, dispatch]);

	const handleInput = useCallback(
		(tabId: string) => async (data: string) => {
			if (!workspaceId) return;
			try {
				await ipc.terminalInput({ workspaceId, tabId, data });
			} catch {
				// ignore write failures for exited tabs
			}
		},
		[workspaceId, ipc],
	);

	const handleResize = useCallback(
		(tabId: string) => async (cols: number, rows: number) => {
			if (!workspaceId) return;
			try {
				await ipc.terminalResize({ workspaceId, tabId, cols, rows });
			} catch {
				// ignore resize failures
			}
		},
		[workspaceId, ipc],
	);

	const handleCloseTab = useCallback(
		async (tabId: string) => {
			if (!workspaceId) return;
			try {
				await ipc.terminalClose({ workspaceId, tabId });
			} catch {
				// ignore close failures
			}
			dispatch({ type: "terminal_tab_closed", workspaceId, tabId });
		},
		[workspaceId, ipc, dispatch],
	);

	const handleCloseAll = useCallback(async () => {
		if (!workspaceId) return;
		for (const tab of tabs) {
			try {
				await ipc.terminalClose({ workspaceId, tabId: tab.tabId });
			} catch {
				// ignore
			}
			dispatch({ type: "terminal_tab_closed", workspaceId, tabId: tab.tabId });
		}
		dispatch({ type: "terminal_panel_visibility_set", open: false });
	}, [workspaceId, tabs, ipc, dispatch]);

	if (!state.terminal.open || !workspaceId || !workspace) return null;

	return (
		<section className={`terminal-panel${state.terminal.expanded ? " expanded" : ""}`} aria-label="Terminal">
			<header className="terminal-header">
				<TerminalTabStrip
					tabs={tabs}
					activeTabId={activeTabId}
					onSelect={tabId => dispatch({ type: "terminal_tab_selected", workspaceId, tabId })}
					onClose={tabId => void handleCloseTab(tabId)}
				/>
				<TerminalToolbar
					expanded={state.terminal.expanded}
					onNewTab={() => void handleNewTab()}
					onToggleExpanded={() => dispatch({ type: "terminal_panel_expanded_toggled" })}
					onCloseAll={() => void handleCloseAll()}
				/>
			</header>
			<div className="terminal-views">
				{tabs.map(tab => (
					<div
						key={tab.tabId}
						className="terminal-view"
						style={{ display: tab.tabId === activeTabId ? undefined : "none" }}
					>
						<XtermView
							workspaceId={workspaceId}
							tabId={tab.tabId}
							onInput={handleInput(tab.tabId)}
							onResize={handleResize(tab.tabId)}
						/>
					</div>
				))}
			</div>
		</section>
	);
}
