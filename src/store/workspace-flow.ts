import type { GuiAction } from "../acp/reducer";
import {
	authenticateWorkspace,
	closeSession,
	createSession,
	forkSession,
	initializeWorkspace,
	listSessions,
	loadSession,
	resumeSession,
} from "../acp/session-client";
import type { SessionId, WorkspaceId } from "../acp/types";
import type { DesktopIpc } from "../tauri/ipc";

export function createWorkspaceId(cwd: string): WorkspaceId {
	// Canonicalize the cwd before lowercasing:
	//   1. Strip trailing slashes so ~/Foo/ and ~/Foo map to one workspace.
	//   2. NFC-normalize Unicode so canonically-equivalent strings (e.g.
	//      "café" U+00E9 and "café" U+0065 U+0301) collapse together.
	//   3. Lowercase for case-insensitive filesystem deduplication: on macOS
	//      and Windows, ~/Foo and ~/foo are the same directory and must map to
	//      one workspace.
	// The original (display) cwd is preserved separately in WorkspaceState.cwd,
	// so this canonicalization only affects the ID.
	const normalized = cwd.replace(/\/+$/, "").normalize("NFC").toLowerCase();
	return `workspace:${normalized}`;
}

/**
 * Full workspace bootstrap: register in GUI state, start backend child,
 * negotiate ACP protocol, authenticate, and create the first session.
 * On any failure, stop the child and surface an incompatible protocol
 * status so the FirstRunGate / WorkspaceTree can render the right state.
 */
export async function openWorkspaceFlow(args: {
	cwd: string;
	ompPath?: string;
	ipc: DesktopIpc;
	dispatch: React.Dispatch<GuiAction>;
}): Promise<void> {
	const { cwd, ompPath, ipc, dispatch } = args;
	const workspaceId = createWorkspaceId(cwd);
	dispatch({ type: "workspace_registered", workspaceId, cwd });
	await ipc.startWorkspace({ workspaceId, cwd, ompPath });
	try {
		await initializeWorkspace(ipc, workspaceId);
		await authenticateWorkspace(ipc, workspaceId);
		await refreshSessionsForWorkspace({ workspaceId, cwd, ipc, dispatch });
		const session = await createSession(ipc, workspaceId, cwd);
		dispatch({
			type: "session_registered",
			workspaceId,
			sessionId: session.sessionId,
			cwd,
			source: "new",
			configOptions: session.configOptions,
			modes: session.modes,
		});
		await refreshSessionsForWorkspace({ workspaceId, cwd, ipc, dispatch });
	} catch (error) {
		await ipc.stopWorkspace(workspaceId);
		const message = error instanceof Error ? error.message : "ACP initialize failed";
		dispatch({ type: "workspace_status", workspaceId, status: "incompatible_protocol", message });
	}
}

/**
 * Create a new session inside an already-initialized workspace (skips
 * initialize/authenticate, which run once per workspace boot).
 */
export async function createSessionInWorkspace(args: {
	workspaceId: WorkspaceId;
	cwd: string;
	ipc: DesktopIpc;
	dispatch: React.Dispatch<GuiAction>;
}): Promise<void> {
	const { workspaceId, cwd, ipc, dispatch } = args;
	dispatch({ type: "workspace_selected", workspaceId });
	const session = await createSession(ipc, workspaceId, cwd);
	dispatch({
		type: "session_registered",
		workspaceId,
		sessionId: session.sessionId,
		cwd,
		source: "new",
		configOptions: session.configOptions,
		modes: session.modes,
	});
}
export async function refreshSessionsForWorkspace(args: {
	workspaceId: WorkspaceId;
	cwd: string;
	ipc: DesktopIpc;
	dispatch: React.Dispatch<GuiAction>;
}): Promise<void> {
	const sessions = await listSessions(args.ipc, args.workspaceId, args.cwd);
	args.dispatch({ type: "sessions_listed", workspaceId: args.workspaceId, sessions });
}

export async function loadAndResumeSessionInWorkspace(args: {
	workspaceId: WorkspaceId;
	cwd: string;
	sessionId: SessionId;
	ipc: DesktopIpc;
	dispatch: React.Dispatch<GuiAction>;
}): Promise<void> {
	args.dispatch({
		type: "session_registered",
		workspaceId: args.workspaceId,
		sessionId: args.sessionId,
		cwd: args.cwd,
		source: "load",
	});
	const loaded = await loadSession(args.ipc, args.workspaceId, args.sessionId, args.cwd);
	args.dispatch({
		type: "session_config_received",
		sessionId: args.sessionId,
		configOptions: loaded.configOptions,
		modes: loaded.modes,
	});
	const resumed = await resumeSession(args.ipc, args.workspaceId, args.sessionId, args.cwd);
	args.dispatch({
		type: "session_config_received",
		sessionId: args.sessionId,
		configOptions: resumed.configOptions,
		modes: resumed.modes,
	});
}

export async function closeSessionInWorkspace(args: {
	workspaceId: WorkspaceId;
	cwd: string;
	sessionId: SessionId;
	ipc: DesktopIpc;
	dispatch: React.Dispatch<GuiAction>;
}): Promise<void> {
	await closeSession(args.ipc, args.workspaceId, args.sessionId);
	args.dispatch({ type: "session_closed", workspaceId: args.workspaceId, sessionId: args.sessionId });
	await refreshSessionsForWorkspace(args);
}

export async function forkSessionInWorkspace(args: {
	workspaceId: WorkspaceId;
	cwd: string;
	sessionId: SessionId;
	ipc: DesktopIpc;
	dispatch: React.Dispatch<GuiAction>;
}): Promise<void> {
	const result = await forkSession(args.ipc, args.workspaceId, args.sessionId, args.cwd);
	args.dispatch({
		type: "session_registered",
		workspaceId: args.workspaceId,
		sessionId: result.sessionId,
		cwd: args.cwd,
		source: "fork",
		forkedFrom: args.sessionId,
		configOptions: result.configOptions,
		modes: result.modes,
	});
	await refreshSessionsForWorkspace(args);
}
