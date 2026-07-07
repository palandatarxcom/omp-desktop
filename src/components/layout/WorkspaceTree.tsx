import { open } from "@tauri-apps/plugin-dialog";
import { useEffect, useState } from "react";
import type { GuiState } from "../../acp/types";
import { formatRelativeTime } from "../../lib/relative-time";
import { useGuiStore } from "../../store/gui-store";
import {
	closeSessionInWorkspace,
	createSessionInWorkspace,
	createWorkspaceId,
	openWorkspaceFlow,
	refreshSessionsForWorkspace,
	resumeSessionInWorkspace,
} from "../../store/workspace-flow";

export type WorkspaceTreeSessionRow = {
	sessionId: string;
	title: string;
	status: "idle" | "streaming" | "cancelling" | "closed" | "error" | "listed";
	loaded: boolean;
	updatedAt?: string;
};

/**
 * Merge loaded sessions (from state.sessions) with listed-but-not-loaded
 * sessions (from state.availableSessions) into a single deduplicated list.
 * Uses workspaceId ownership, not cwd matching, to avoid cross-workspace leaks.
 */
export function buildWorkspaceSessionRows(state: GuiState, workspaceId: string): WorkspaceTreeSessionRow[] {
	const loaded = Object.values(state.sessions)
		.filter(session => session.workspaceId === workspaceId)
		.map(session => ({
			sessionId: session.id,
			title: session.title ?? session.id,
			status: session.status,
			loaded: true,
			updatedAt: session.updatedAt,
		}));
	const rows = new Map<string, WorkspaceTreeSessionRow>(loaded.map(row => [row.sessionId, row]));
	for (const item of state.availableSessions[workspaceId] ?? []) {
		if (rows.has(item.sessionId)) continue;
		rows.set(item.sessionId, {
			sessionId: item.sessionId,
			title: item.title ?? item.sessionId,
			status: "listed",
			loaded: false,
			updatedAt: item.updatedAt,
		});
	}
	return Array.from(rows.values()).sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""));
}
export function WorkspaceTree() {
	const { state, dispatch, ipc } = useGuiStore();
	const [menuFor, setMenuFor] = useState<string | null>(null);
	const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
	const [loadingSession, setLoadingSession] = useState<string | null>(null);
	const [showAllSessions, setShowAllSessions] = useState<Record<string, boolean>>({});

	// Close the popup menu on any outside click so it cannot go stale after the
	// user clicks elsewhere in the tree or document.
	useEffect(() => {
		if (menuFor === null) return;
		function onPointerDown(event: PointerEvent) {
			const target = event.target as Element | null;
			if (target?.closest(".popup-menu, .ws-act-btn")) return;
			setMenuFor(null);
		}
		document.addEventListener("pointerdown", onPointerDown);
		return () => document.removeEventListener("pointerdown", onPointerDown);
	}, [menuFor]);

	async function openWorkspace() {
		const selected = await open({ directory: true, multiple: false });
		if (typeof selected !== "string") return;
		// Re-opening the same cwd must not re-run bootstrap (which would spawn a
		// duplicate child and dispatch a redundant workspace_registered). Short-
		// circuit: just select the existing workspace.
		const existingId = createWorkspaceId(selected);
		if (state.workspaces[existingId]) {
			dispatch({ type: "workspace_selected", workspaceId: existingId });
			return;
		}
		await openWorkspaceFlow({ cwd: selected, ipc, dispatch });
	}

	async function newSession(workspaceId: string, cwd: string) {
		await createSessionInWorkspace({ workspaceId, cwd, ipc, dispatch });
	}

	async function closeProject(workspaceId: string) {
		await ipc.stopWorkspace(workspaceId);
		// A process_exit event may arrive between stopWorkspace and this dispatch.
		// That is safe: process_exit with code === 0 is ignored by backend-effects
		// (C4), and even a stray non-zero exit dispatches workspace_crashed, whose
		// reducer no-ops once workspace_closed has removed the workspace from state.
		dispatch({ type: "workspace_closed", workspaceId });
		setMenuFor(null);
	}
	async function selectSession(workspaceId: string, cwd: string, sessionId: string, loaded: boolean) {
		dispatch({ type: "workspace_selected", workspaceId });
		if (loaded) {
			dispatch({ type: "session_selected", workspaceId, sessionId });
			return;
		}
		if (loadingSession === sessionId) return;
		setLoadingSession(sessionId);
		try {
			await resumeSessionInWorkspace({ workspaceId, cwd, sessionId, ipc, dispatch });
		} finally {
			setLoadingSession(null);
		}
	}

	async function closeExistingSession(workspaceId: string, cwd: string, sessionId: string) {
		await closeSessionInWorkspace({ workspaceId, cwd, sessionId, ipc, dispatch });
	}

	async function refreshWorkspaceSessions(workspaceId: string, cwd: string) {
		await refreshSessionsForWorkspace({ workspaceId, cwd, ipc, dispatch });
	}

	return (
		<aside className="workspace-tree" aria-label="Workspaces">
			<div className="sidebar-toolbar" role="toolbar" aria-label="Workspace actions">
				<button
					type="button"
					className="sidebar-toolbar-btn"
					onClick={openWorkspace}
					title="Open workspace"
					aria-label="Open workspace"
				>
					<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true" focusable="false">
						<path
							fill="none"
							stroke="currentColor"
							stroke-width="1.6"
							stroke-linecap="round"
							stroke-linejoin="round"
							d="M3 6.5A1.5 1.5 0 0 1 4.5 5h4.78a1.5 1.5 0 0 1 1.06.44l1.22 1.22a1.5 1.5 0 0 0 1.06.44H19.5A1.5 1.5 0 0 1 21 8.6v8.9A1.5 1.5 0 0 1 19.5 19h-15A1.5 1.5 0 0 1 3 17.5v-11Z"
						/>
					</svg>
				</button>
			</div>
			{Object.values(state.workspaces).map(workspace => (
				<section className={`ws-node ${collapsed[workspace.id] ? "collapsed" : ""}`} key={workspace.id}>
					<div
						className="ws-row"
						onClick={() => dispatch({ type: "workspace_selected", workspaceId: workspace.id })}
						onKeyDown={event => {
							if (event.key !== "Enter" && event.key !== " ") return;
							event.preventDefault();
							dispatch({ type: "workspace_selected", workspaceId: workspace.id });
						}}
						role="button"
						tabIndex={0}
					>
						<span
							className="ws-chevron"
							onClick={e => {
								e.stopPropagation();
								setCollapsed(prev => ({ ...prev, [workspace.id]: !prev[workspace.id] }));
							}}
						>
							{collapsed[workspace.id] ? "▶" : "▼"}
						</span>
						<span className="ws-icon">📁</span>
						<span className="ws-name">{workspace.cwd.split("/").pop() || workspace.cwd}</span>
						<span className="ws-branch">{workspace.backendStatus}</span>
						<span className="ws-actions">
							<button
								type="button"
								className="ws-act-btn"
								title="New Session"
								onClick={e => {
									e.stopPropagation();
									void newSession(workspace.id, workspace.cwd);
								}}
							>
								+
							</button>
							<button
								type="button"
								className="ws-act-btn"
								title="More"
								onClick={e => {
									e.stopPropagation();
									setMenuFor(prev => (prev === workspace.id ? null : workspace.id));
								}}
							>
								⋯
							</button>
						</span>
					</div>
					{menuFor === workspace.id && (
						<div className="popup-menu open">
							<button
								type="button"
								className="popup-item"
								onClick={() => void refreshWorkspaceSessions(workspace.id, workspace.cwd)}
							>
								<span className="popup-icon">↻</span> Refresh sessions
							</button>
							<div className="popup-sep" />
							<button
								type="button"
								className="popup-item danger"
								onClick={() => void closeProject(workspace.id)}
							>
								<span className="popup-icon">✕</span> Close Project
							</button>
						</div>
					)}
					{!collapsed[workspace.id] && (
						<div className="ws-sessions">
							{(() => {
								const allRows = buildWorkspaceSessionRows(state, workspace.id);
								const showAll = showAllSessions[workspace.id] ?? false;
								const visibleRows = showAll ? allRows : allRows.slice(0, 5);
								return (
									<>
										{visibleRows.map(row => (
											<div className="session-row" key={row.sessionId}>
												<button
													type="button"
													className={`session-item ${row.sessionId === workspace.activeSessionId ? "active" : ""} ${loadingSession === row.sessionId ? "loading" : ""}`}
													disabled={loadingSession === row.sessionId}
													onClick={() =>
														void selectSession(workspace.id, workspace.cwd, row.sessionId, row.loaded)
													}
												>
													<span className={`session-dot ${row.status}`} />
													<span className="session-title">{row.title}</span>
													{formatRelativeTime(row.updatedAt) ? (
														<span className="session-updated-at">
															{formatRelativeTime(row.updatedAt)}
														</span>
													) : null}
												</button>
												{row.loaded && row.sessionId === workspace.activeSessionId ? (
													<button
														type="button"
														className="session-action danger"
														title="Remove from list"
														aria-label={`Remove ${row.title} from list`}
														onClick={e => {
															e.stopPropagation();
															void closeExistingSession(workspace.id, workspace.cwd, row.sessionId);
														}}
													>
														×
													</button>
												) : null}
											</div>
										))}
										{allRows.length > 5 && (
											<button
												type="button"
												className="session-toggle"
												onClick={() => setShowAllSessions(prev => ({ ...prev, [workspace.id]: !showAll }))}
											>
												{showAll ? "Show fewer sessions" : `Show ${allRows.length - 5} more sessions`}
											</button>
										)}
									</>
								);
							})()}
						</div>
					)}
				</section>
			))}
			<footer className="workspace-footer">
				{state.ompDetected ? `omp ${state.ompDetected.version}` : "omp not detected"}
			</footer>
		</aside>
	);
}

export { createWorkspaceId };
