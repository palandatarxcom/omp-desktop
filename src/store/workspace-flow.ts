import type { GuiAction } from "../acp/reducer";
import {
	authenticateWorkspace,
	closeSession,
	createSession,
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
		// Refresh the historical session list and STOP. Opening a workspace no
		// longer spawns a new session; the user must explicitly pick a session
		// (resume/load) or click "+" to create one. Matches the TUI, which also
		// does not auto-create on workspace entry.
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

/**
 * Open a previously listed-but-not-loaded session inside an already-initialized
 * workspace. This is the user-facing "click a session in the list" action and
 * fires both wire round-trips in order:
 *
 *   1. `session/load` (ACP.md §4) — replays the full session history as a stream
 *      of `session/update` notifications (`user_message_chunk`, `tool_call`,
 *      `tool_call_update`, etc.). The reducer (`src/acp/reducer.ts:354-388`,
 *      `316-430`) turns those into `session.messages` and `session.toolCalls`, so
 *      the chat pane populates with everything the agent previously produced.
 *   2. `session/resume` — attaches to the live session and registers it for new
 *      prompts. Without this second call, the agent has no record of the
 *      session and `session/prompt` would fail with `Unknown session`.
 *
 * The order matters: replay first (fills UI), then attach (makes it writable).
 * Per the ACP spec, both methods exist; the oh-my-pi agent's `acp-agent.ts:1041
 * #resumeManagedSession` reuses an already-loaded record if it exists (`if
 * (existing) { ... return existing; }`), so calling them in this exact order
 * does not duplicate work.
 */
export async function resumeSessionInWorkspace(args: {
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
	// Round-trip 1: replay history (user_message_chunk / tool_call / etc. arrive
	// as session/update notifications; the reducer folds them into state).
	const loaded = await loadSession(args.ipc, args.workspaceId, args.sessionId, args.cwd);
	args.dispatch({
		type: "session_config_received",
		sessionId: args.sessionId,
		configOptions: loaded.configOptions,
		modes: loaded.modes,
	});
	// Round-trip 2: attach for new prompts. The agent reuses the existing session
	// record (acp-agent.ts:1043-1047), so this is effectively an idempotent
	// attachment that surfaces the same config snapshot as round-trip 1.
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
