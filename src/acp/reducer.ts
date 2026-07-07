import {
	type AcpFrame,
	type ApprovalRequest,
	type GuiAvailableCommand,
	type GuiConfigOption,
	type GuiPlanEntry,
	type GuiState,
	type GuiToolCall,
	type GuiUsage,
	initialGuiState,
	type SessionId,
	type SessionListItem,
	type WorkspaceId,
} from "./types";

export type GuiAction =
	| { type: "workspace_registered"; workspaceId: WorkspaceId; cwd: string }
	| { type: "workspace_closed"; workspaceId: WorkspaceId }
	| { type: "workspace_selected"; workspaceId: WorkspaceId }
	| {
			type: "workspace_status";
			workspaceId: WorkspaceId;
			status: GuiState["workspaces"][string]["backendStatus"];
			message?: string;
	  }
	| { type: "session_created"; workspaceId: WorkspaceId; sessionId: SessionId; cwd: string }
	| {
			type: "session_registered";
			workspaceId: WorkspaceId;
			sessionId: SessionId;
			cwd: string;
			source: "new" | "load" | "resume" | "fork";
			configOptions?: GuiConfigOption[];
			modes?: unknown;
			forkedFrom?: SessionId;
	  }
	| { type: "session_config_received"; sessionId: SessionId; configOptions?: GuiConfigOption[]; modes?: unknown }
	| { type: "sessions_listed"; workspaceId: WorkspaceId; sessions: SessionListItem[] }
	| { type: "session_closed"; workspaceId: WorkspaceId; sessionId: SessionId }
	| { type: "prompt_completed"; sessionId: SessionId; stopReason?: string; usage?: GuiUsage }
	| { type: "prompt_failed"; sessionId: SessionId; message: string }
	| { type: "acp_frame"; workspaceId: WorkspaceId; frame: AcpFrame }
	| { type: "turn_cancelled"; sessionId: SessionId }
	| { type: "permission_answered"; requestId: string }
	| { type: "permission_dismissed"; requestId: string }
	| { type: "child_restarted"; workspaceId: WorkspaceId }
	| { type: "session_selected"; workspaceId: WorkspaceId; sessionId: SessionId }
	| { type: "workspace_crashed"; workspaceId: WorkspaceId; message?: string }
	| { type: "process_stderr_line"; workspaceId: WorkspaceId; line: string }
	| { type: "toggle_left_sidebar" }
	| { type: "toggle_right_sidebar" }
	| { type: "files_tree_toggle_expanded"; workspaceId: WorkspaceId; path: string }
	| { type: "files_tree_expanded_set"; workspaceId: WorkspaceId; paths: string[] }
	| { type: "editor_tab_opened"; workspaceId: WorkspaceId; path: string }
	| { type: "editor_tab_selected"; workspaceId: WorkspaceId; path: string }
	| { type: "editor_tab_closed"; workspaceId: WorkspaceId; path: string }
	| { type: "editor_panel_toggled" }
	| { type: "editor_panel_visibility_set"; open: boolean }
	| { type: "editor_panel_expanded_toggled" }
	| { type: "editor_panel_resized"; sizePx: number }
	| { type: "editor_buffer_marked_dirty"; workspaceId: WorkspaceId; path: string; dirty: boolean }
	| { type: "editor_file_changed_on_disk"; workspaceId: WorkspaceId; path: string; changed: boolean }
	| { type: "terminal_panel_toggled" }
	| { type: "terminal_panel_visibility_set"; open: boolean }
	| { type: "terminal_panel_expanded_toggled" }
	| { type: "terminal_panel_resized"; heightPx: number }
	| { type: "terminal_tab_added"; workspaceId: WorkspaceId; tabId: string; label: string }
	| { type: "terminal_tab_selected"; workspaceId: WorkspaceId; tabId: string }
	| { type: "terminal_tab_closed"; workspaceId: WorkspaceId; tabId: string }
	| {
			type: "terminal_tab_status";
			workspaceId: WorkspaceId;
			tabId: string;
			status: "running" | "exited";
			code?: number | null;
	  }
	| { type: "omp_detected"; path: string; version: string }
	| { type: "left_sidebar_resized"; width: number }
	| { type: "right_sidebar_resized"; width: number };

export function reduceGuiState(state: GuiState = initialGuiState, action: GuiAction): GuiState {
	switch (action.type) {
		case "workspace_registered":
			return {
				...state,
				activeWorkspaceId: action.workspaceId,
				workspaces: {
					...state.workspaces,
					[action.workspaceId]: { id: action.workspaceId, cwd: action.cwd, backendStatus: "stopped" },
				},
			};
		case "workspace_closed": {
			const workspaces = { ...state.workspaces };
			delete workspaces[action.workspaceId];
			const sessions = { ...state.sessions };
			for (const id of Object.keys(sessions)) {
				if (sessions[id].workspaceId === action.workspaceId) delete sessions[id];
			}
			const availableSessions = { ...state.availableSessions };
			delete availableSessions[action.workspaceId];
			const remainingIds = Object.keys(workspaces);
			const activeWorkspaceId =
				state.activeWorkspaceId === action.workspaceId
					? (remainingIds[0] as WorkspaceId | undefined)
					: state.activeWorkspaceId;
			return { ...state, workspaces, sessions, availableSessions, activeWorkspaceId };
		}
		case "workspace_selected": {
			const workspace = state.workspaces[action.workspaceId];
			if (!workspace) return state;
			return { ...state, activeWorkspaceId: action.workspaceId };
		}
		case "workspace_status": {
			const workspace = state.workspaces[action.workspaceId];
			if (!workspace) return state;
			return {
				...state,
				workspaces: {
					...state.workspaces,
					[action.workspaceId]: { ...workspace, backendStatus: action.status, childMessage: action.message },
				},
			};
		}
		case "session_registered":
			return registerSession(state, action);
		case "session_created":
			return registerSession(state, { ...action, type: "session_registered", source: "new" as const });
		case "session_config_received":
			return applySessionConfig(state, action.sessionId, action.configOptions, action.modes);
		case "sessions_listed": {
			const workspace = state.workspaces[action.workspaceId];
			if (!workspace) return state;
			return { ...state, availableSessions: { ...state.availableSessions, [action.workspaceId]: action.sessions } };
		}
		case "session_closed":
			return closeSessionState(state, action.workspaceId, action.sessionId);
		case "prompt_completed":
			return completePrompt(state, action.sessionId, action.stopReason, action.usage);
		case "prompt_failed":
			return failPrompt(state, action.sessionId, action.message);
		case "child_restarted":
			return markWorkspaceSessionsReadOnly(state, action.workspaceId);
		case "turn_cancelled":
			return markSessionCancelled(state, action.sessionId);
		case "permission_answered": {
			const existing = state.pendingApprovals[action.requestId];
			if (!existing) return state;
			return {
				...state,
				pendingApprovals: {
					...state.pendingApprovals,
					[action.requestId]: { ...existing, stale: true },
				},
			};
		}
		case "session_selected": {
			const workspace = state.workspaces[action.workspaceId];
			const session = state.sessions[action.sessionId];
			if (!workspace || !session || session.workspaceId !== action.workspaceId) return state;
			return {
				...state,
				activeWorkspaceId: action.workspaceId,
				workspaces: {
					...state.workspaces,
					[action.workspaceId]: { ...workspace, activeSessionId: action.sessionId },
				},
			};
		}
		case "permission_dismissed": {
			const pendingApprovals = { ...state.pendingApprovals };
			delete pendingApprovals[action.requestId];
			return { ...state, pendingApprovals };
		}
		case "workspace_crashed":
			return markWorkspaceSessionsReadOnly(
				reduceGuiState(state, {
					type: "workspace_status",
					workspaceId: action.workspaceId,
					status: "crashed",
					message: action.message,
				}),
				action.workspaceId,
			);
		case "process_stderr_line": {
			const lines = [...state.processStderrLines, action.line].slice(-100);
			return { ...state, processStderrLines: lines };
		}
		case "toggle_left_sidebar":
			return { ...state, leftSidebarOpen: !state.leftSidebarOpen };
		case "toggle_right_sidebar":
			return { ...state, rightSidebarOpen: !state.rightSidebarOpen };
		case "files_tree_toggle_expanded":
			return reduceFilesTreeToggle(state, action.workspaceId, action.path);
		case "files_tree_expanded_set": {
			const workspace = state.workspaces[action.workspaceId];
			if (!workspace) return state;
			return {
				...state,
				files: {
					...state.files,
					expandedPathsByWorkspace: {
						...state.files.expandedPathsByWorkspace,
						[action.workspaceId]: uniqPaths(action.paths),
					},
				},
			};
		}
		case "editor_tab_opened":
			return reduceEditorTabOpened(state, action.workspaceId, action.path);
		case "editor_tab_selected": {
			const workspace = state.workspaces[action.workspaceId];
			if (!workspace) return state;
			const normalized = normalizeUiPath(action.path);
			const currentRecent = state.editor.recentPathsByWorkspace[action.workspaceId] ?? [];
			// Bump recency only; openPathsByWorkspace stays stable so the tab strip
			// does not jump when the user clicks a tab.
			const bumped = currentRecent.filter(p => p !== normalized).concat(normalized);
			return {
				...state,
				editor: {
					...state.editor,
					open: true,
					recentPathsByWorkspace: {
						...state.editor.recentPathsByWorkspace,
						[action.workspaceId]: bumped,
					},
					selectedPathByWorkspace: {
						...state.editor.selectedPathByWorkspace,
						[action.workspaceId]: normalized,
					},
				},
			};
		}
		case "editor_tab_closed":
			return reduceEditorTabClosed(state, action.workspaceId, action.path);
		case "editor_panel_toggled":
			return { ...state, editor: { ...state.editor, open: !state.editor.open } };
		case "editor_panel_visibility_set":
			return { ...state, editor: { ...state.editor, open: action.open } };
		case "editor_panel_expanded_toggled":
			return { ...state, editor: { ...state.editor, expanded: !state.editor.expanded } };
		case "editor_panel_resized":
			return { ...state, editor: { ...state.editor, sizePx: action.sizePx } };
		case "editor_buffer_marked_dirty":
			return {
				...state,
				editor: {
					...state.editor,
					dirtyPathsByWorkspace: {
						...state.editor.dirtyPathsByWorkspace,
						[action.workspaceId]: setPathMembership(
							state.editor.dirtyPathsByWorkspace[action.workspaceId],
							action.path,
							action.dirty,
						),
					},
				},
			};
		case "editor_file_changed_on_disk":
			return {
				...state,
				editor: {
					...state.editor,
					changedOnDiskPathsByWorkspace: {
						...state.editor.changedOnDiskPathsByWorkspace,
						[action.workspaceId]: setPathMembership(
							state.editor.changedOnDiskPathsByWorkspace[action.workspaceId],
							action.path,
							action.changed,
						),
					},
				},
			};
		case "terminal_panel_toggled":
			return { ...state, terminal: { ...state.terminal, open: !state.terminal.open } };
		case "terminal_panel_visibility_set":
			return { ...state, terminal: { ...state.terminal, open: action.open } };
		case "terminal_panel_expanded_toggled":
			return { ...state, terminal: { ...state.terminal, expanded: !state.terminal.expanded } };
		case "terminal_panel_resized":
			return { ...state, terminal: { ...state.terminal, heightPx: action.heightPx } };
		case "terminal_tab_added":
			return reduceTerminalTabAdded(state, action.workspaceId, action.tabId, action.label);
		case "terminal_tab_selected": {
			const workspace = state.workspaces[action.workspaceId];
			if (!workspace) return state;
			return {
				...state,
				terminal: {
					...state.terminal,
					activeTabByWorkspace: {
						...state.terminal.activeTabByWorkspace,
						[action.workspaceId]: action.tabId,
					},
				},
			};
		}
		case "terminal_tab_closed":
			return reduceTerminalTabClosed(state, action.workspaceId, action.tabId);
		case "terminal_tab_status":
			return reduceTerminalTabStatus(state, action.workspaceId, action.tabId, action.status, action.code);
		case "omp_detected":
			return { ...state, ompDetected: { path: action.path, version: action.version } };
		case "left_sidebar_resized":
			return { ...state, editor: { ...state.editor, leftSidebarWidth: action.width } };
		case "right_sidebar_resized":
			return { ...state, editor: { ...state.editor, rightSidebarWidth: action.width } };
		case "acp_frame":
			return reduceAcpFrame(state, action.workspaceId, action.frame);
		default: {
			const _exhaustive: never = action;
			void _exhaustive;
			return state;
		}
	}
}

function reduceAcpFrame(state: GuiState, workspaceId: WorkspaceId, frame: AcpFrame): GuiState {
	const rawFrames = [...state.rawFrames, { workspaceId, frame }].slice(-200);
	if (!("method" in frame)) return { ...state, rawFrames };
	if (frame.method === "session/update") {
		return reduceSessionUpdate({ ...state, rawFrames }, workspaceId, frame.params);
	}
	if (frame.method === "session/request_permission") {
		return reducePermissionRequest({ ...state, rawFrames }, workspaceId, frame);
	}
	return { ...state, rawFrames };
}

function reduceSessionUpdate(state: GuiState, _workspaceId: WorkspaceId, params: unknown): GuiState {
	if (!isRecord(params) || typeof params.sessionId !== "string" || !isRecord(params.update)) return state;
	const session = state.sessions[params.sessionId];
	if (!session) return state;
	const update = params.update;

	// real ACP message chunk discriminators
	if (
		update.sessionUpdate === "agent_message_chunk" ||
		update.sessionUpdate === "agent_thought_chunk" ||
		update.sessionUpdate === "user_message_chunk"
	) {
		// Suppress late live deltas once a turn is cancelling or the session is frozen.
		// Replayed user_message_chunk (historical transcript) is never suppressed.
		// rawFrames already captured the frame either way.
		if (update.sessionUpdate !== "user_message_chunk" && (session.status === "cancelling" || session.readOnly)) {
			return state;
		}
		return reduceMessageChunk(state, session.id, update);
	}

	// config option updates
	if (update.sessionUpdate === "config_option_update" && Array.isArray(update.configOptions)) {
		return {
			...state,
			sessions: {
				...state.sessions,
				[session.id]: {
					...session,
					configOptions: Object.fromEntries(
						update.configOptions.filter(isConfigOption).map(option => [option.id, option] as const),
					),
				},
			},
		};
	}

	// tool call lifecycle
	if (update.sessionUpdate === "tool_call" && typeof update.toolCallId === "string") {
		// Suppress tool activity once a turn is cancelling or the session is frozen; rawFrames already captured the frame.
		if (session.status === "cancelling" || session.readOnly) return state;
		const existing = session.toolCalls[update.toolCallId];
		// Merge onto any existing record so accumulated content/locations/rawOutput survive
		// a re-announced tool_call; only refresh title/kind/status/rawInput from the new event.
		return upsertTool(state, session.id, {
			id: update.toolCallId,
			title: typeof update.title === "string" ? update.title : (existing?.title ?? update.toolCallId),
			kind: typeof update.kind === "string" ? update.kind : existing?.kind,
			status: toToolStatus(update.status, existing?.status ?? "pending"),
			rawInput: update.rawInput !== undefined ? update.rawInput : existing?.rawInput,
			rawOutput: existing?.rawOutput,
			content: existing?.content ?? [],
			locations: existing?.locations ?? [],
		});
	}
	if (update.sessionUpdate === "tool_call_update" && typeof update.toolCallId === "string") {
		// Suppress tool activity once a turn is cancelling or the session is frozen; rawFrames already captured the frame.
		if (session.status === "cancelling" || session.readOnly) return state;
		const existing = session.toolCalls[update.toolCallId];
		if (!existing) return state;
		// Update only the fields present in the update; preserve everything else.
		return upsertTool(state, session.id, {
			...existing,
			title: typeof update.title === "string" ? update.title : existing.title,
			kind: typeof update.kind === "string" ? update.kind : existing.kind,
			status: update.status !== undefined ? toToolStatus(update.status, existing.status) : existing.status,
			rawInput: update.rawInput !== undefined ? update.rawInput : existing.rawInput,
			rawOutput: "rawOutput" in update ? update.rawOutput : existing.rawOutput,
			content: Array.isArray(update.content) ? update.content : existing.content,
			locations: Array.isArray(update.locations) ? update.locations : existing.locations,
		});
	}

	// agent session status update
	if (update.sessionUpdate === "agent" && typeof update.status === "string") {
		const newStatus = update.status === "busy" ? "streaming" : update.status === "idle" ? "idle" : session.status;
		// agent/idle clears readOnly so a cancelled session can accept new prompts.
		// markSessionCancelled sets readOnly for the transient cancelling window;
		// once the backend signals idle, the session is usable again.
		const patch: Partial<GuiState["sessions"][string]> = { status: newStatus };
		if (update.status === "idle") {
			patch.readOnly = false;
		}
		return { ...state, sessions: { ...state.sessions, [session.id]: { ...session, ...patch } } };
	}
	// remaining session update types
	if (update.sessionUpdate === "session_info_update") {
		return updateSession(state, session.id, {
			title: typeof update.title === "string" ? update.title : session.title,
			updatedAt: typeof update.updatedAt === "string" ? update.updatedAt : session.updatedAt,
		});
	}

	if (update.sessionUpdate === "usage_update") {
		const usage = parseUsageUpdate(update);
		return usage ? updateSession(state, session.id, { usage }) : state;
	}

	if (update.sessionUpdate === "plan" && Array.isArray(update.entries)) {
		const entries = update.entries.filter(isPlanEntry);
		return updateSession(state, session.id, { plan: { entries } });
	}

	if (update.sessionUpdate === "current_mode_update" && typeof update.currentModeId === "string") {
		return updateSession(state, session.id, { currentModeId: update.currentModeId });
	}

	if (update.sessionUpdate === "available_commands_update" && Array.isArray(update.availableCommands)) {
		return updateSession(state, session.id, {
			availableCommands: update.availableCommands.filter(isAvailableCommand),
		});
	}

	return state;
}

function reduceMessageChunk(state: GuiState, sessionId: SessionId, update: Record<string, unknown>): GuiState {
	const session = state.sessions[sessionId];
	if (!session) return state;
	const messageId =
		typeof update.messageId === "string" && update.messageId.length > 0
			? update.messageId
			: `msg-${sessionId}-${session.messageCounter + 1}`;
	const delta = textFromContentBlock(update.content);
	if (update.sessionUpdate === "user_message_chunk") {
		return upsertMessageChunk(state, sessionId, messageId, "user", delta, "text", false, true);
	}
	const target = update.sessionUpdate === "agent_thought_chunk" ? "thought" : "text";
	return upsertMessageChunk(state, sessionId, messageId, "assistant", delta, target, true, false);
}

function upsertMessageChunk(
	state: GuiState,
	sessionId: SessionId,
	messageId: string,
	role: "user" | "assistant" | "system",
	delta: string,
	target: "text" | "thought",
	streaming: boolean,
	replayed: boolean,
): GuiState {
	const session = state.sessions[sessionId];
	if (!session) return state;
	const messages = [...session.messages];
	const index = messages.findIndex(message => message.id === messageId);
	if (index >= 0) {
		const existing = messages[index];
		messages[index] =
			target === "thought"
				? {
						...existing,
						thought: (existing.thought ?? "") + delta,
						streaming: existing.streaming || streaming,
						replayed: existing.replayed || replayed,
					}
				: {
						...existing,
						text: existing.text + delta,
						streaming: existing.streaming || streaming,
						replayed: existing.replayed || replayed,
					};
		return {
			...state,
			sessions: {
				...state.sessions,
				[sessionId]: { ...session, messages, status: streaming ? "streaming" : session.status },
			},
		};
	}
	const messageCounter = session.messageCounter + 1;
	messages.push({
		id: messageId,
		role,
		text: target === "text" ? delta : "",
		thought: target === "thought" ? delta : undefined,
		streaming,
		replayed,
	});
	return {
		...state,
		sessions: {
			...state.sessions,
			[sessionId]: { ...session, messages, messageCounter, status: streaming ? "streaming" : session.status },
		},
	};
}

function textFromContentBlock(content: unknown): string {
	if (!isRecord(content)) return "";
	if (content.type === "text" && typeof content.text === "string") return content.text;
	if (content.type === "resource_link" && typeof content.uri === "string") {
		if (typeof content.title === "string") return content.title;
		if (typeof content.name === "string") return content.name;
		return content.uri;
	}
	return "";
}

function reducePermissionRequest(
	state: GuiState,
	workspaceId: WorkspaceId,
	frame: Extract<AcpFrame, { method: string }>,
): GuiState {
	const params = frame.params;
	if (
		!isRecord(params) ||
		typeof params.sessionId !== "string" ||
		!isRecord(params.toolCall) ||
		!Array.isArray(params.options)
	) {
		return state;
	}
	const toolCall = params.toolCall;
	const toolCallId = typeof toolCall.toolCallId === "string" ? toolCall.toolCallId : "unknown";
	// JSON-RPC permits both number and string request ids; preserve the original shape.
	if (!("id" in frame) || (typeof frame.id !== "number" && typeof frame.id !== "string")) return state;
	const frameId = frame.id;
	const requestId = `${params.sessionId}:${toolCallId}:${String(frameId)}`;
	const title = typeof toolCall.title === "string" ? toolCall.title : toolCallId;
	const affectedFiles = Array.isArray(toolCall.locations) ? toolCall.locations.filter(isAffectedFile) : [];
	const request: ApprovalRequest = {
		id: requestId,
		frameId,
		workspaceId,
		sessionId: params.sessionId,
		toolCallId,
		title,
		intent: title,
		arguments: toolCall.rawInput,
		affectedFiles,
		risk: "unknown",
		options: params.options.filter(isPermissionOption),
		stale: false,
	};
	return { ...state, pendingApprovals: { ...state.pendingApprovals, [requestId]: request } };
}

function upsertTool(state: GuiState, sessionId: SessionId, tool: GuiToolCall): GuiState {
	const session = state.sessions[sessionId];
	if (!session) return state;
	return {
		...state,
		sessions: {
			...state.sessions,
			[sessionId]: { ...session, toolCalls: { ...session.toolCalls, [tool.id]: tool } },
		},
	};
}

function markWorkspaceSessionsReadOnly(state: GuiState, workspaceId: WorkspaceId): GuiState {
	const workspace = state.workspaces[workspaceId];
	if (!workspace) return state;
	const sessions = { ...state.sessions };
	for (const session of Object.values(sessions)) {
		// Match by owning workspace, not cwd: two workspaces may share a directory.
		if (session.workspaceId === workspaceId) {
			sessions[session.id] = { ...session, status: "error", readOnly: true };
		}
	}
	const pendingApprovals = Object.fromEntries(
		Object.entries(state.pendingApprovals).map(
			([id, request]) =>
				[
					id,
					request.workspaceId === workspaceId
						? { ...request, stale: true, staleReason: "Workspace process stopped" }
						: request,
				] as const,
		),
	);
	return { ...state, sessions, pendingApprovals };
}

function markSessionCancelled(state: GuiState, sessionId: SessionId): GuiState {
	const session = state.sessions[sessionId];
	if (!session) return state;
	const pendingApprovals = Object.fromEntries(
		Object.entries(state.pendingApprovals).map(
			([id, request]) =>
				[
					id,
					request.sessionId === sessionId
						? { ...request, stale: true, staleReason: "Turn was cancelled" }
						: request,
				] as const,
		),
	);
	return {
		...state,
		sessions: { ...state.sessions, [sessionId]: { ...session, status: "cancelling", readOnly: true } },
		pendingApprovals,
	};
}

function toToolStatus(status: unknown, fallback: GuiToolCall["status"]): GuiToolCall["status"] {
	if (status === "in_progress" || status === "completed" || status === "failed") return status;
	return fallback;
}

function reduceFilesTreeToggle(state: GuiState, workspaceId: WorkspaceId, path: string): GuiState {
	const workspace = state.workspaces[workspaceId];
	if (!workspace) return state;
	const current = state.files.expandedPathsByWorkspace[workspaceId] ?? [];
	const next = setPathMembership(current, path, !current.includes(normalizeUiPath(path)));
	return {
		...state,
		files: {
			...state.files,
			expandedPathsByWorkspace: { ...state.files.expandedPathsByWorkspace, [workspaceId]: next },
		},
	};
}

function reduceEditorTabOpened(state: GuiState, workspaceId: WorkspaceId, path: string): GuiState {
	const workspace = state.workspaces[workspaceId];
	if (!workspace) return state;
	const normalized = normalizeUiPath(path);
	const currentOpen = state.editor.openPathsByWorkspace[workspaceId] ?? [];
	const currentRecent = state.editor.recentPathsByWorkspace[workspaceId] ?? [];
	if (currentOpen.includes(normalized)) {
		// Already open — bump recency + select; never reorder the visible strip.
		const bumpedRecent = currentRecent.filter(p => p !== normalized).concat(normalized);
		return {
			...state,
			editor: {
				...state.editor,
				open: true,
				recentPathsByWorkspace: {
					...state.editor.recentPathsByWorkspace,
					[workspaceId]: bumpedRecent,
				},
				selectedPathByWorkspace: {
					...state.editor.selectedPathByWorkspace,
					[workspaceId]: normalized,
				},
			},
		};
	}
	const MAX_TABS = 20;
	const dirty = new Set(state.editor.dirtyPathsByWorkspace[workspaceId] ?? []);
	if (currentOpen.length >= MAX_TABS) {
		// Cap reached. Evict the least-recently-used CLEAN tab — recentPaths is in
		// MRU order (least recent first), so walk it for the first clean open path.
		const victim = currentRecent.find(p => p !== normalized && currentOpen.includes(p) && !dirty.has(p));
		if (!victim) {
			// Every tab is dirty — record the rejection so the UI can surface it.
			return {
				...state,
				editor: {
					...state.editor,
					lastOpenRejection: {
						workspaceId,
						path: normalized,
						reason: "All open tabs have unsaved changes. Save or close one to open a new file.",
					},
				},
			};
		}
		const nextOpen = currentOpen.filter(p => p !== victim).concat(normalized);
		const nextRecent = currentRecent.filter(p => p !== victim && p !== normalized).concat(normalized);
		return {
			...state,
			editor: {
				...state.editor,
				open: true,
				openPathsByWorkspace: { ...state.editor.openPathsByWorkspace, [workspaceId]: nextOpen },
				recentPathsByWorkspace: { ...state.editor.recentPathsByWorkspace, [workspaceId]: nextRecent },
				selectedPathByWorkspace: { ...state.editor.selectedPathByWorkspace, [workspaceId]: normalized },
				lastOpenRejection: undefined,
			},
		};
	}
	const nextOpen = [...currentOpen, normalized];
	const nextRecent = currentRecent.filter(p => p !== normalized).concat(normalized);
	return {
		...state,
		editor: {
			...state.editor,
			open: true,
			openPathsByWorkspace: { ...state.editor.openPathsByWorkspace, [workspaceId]: nextOpen },
			recentPathsByWorkspace: { ...state.editor.recentPathsByWorkspace, [workspaceId]: nextRecent },
			selectedPathByWorkspace: { ...state.editor.selectedPathByWorkspace, [workspaceId]: normalized },
			lastOpenRejection: undefined,
		},
	};
}

function reduceEditorTabClosed(state: GuiState, workspaceId: WorkspaceId, path: string): GuiState {
	const workspace = state.workspaces[workspaceId];
	if (!workspace) return state;
	const normalized = normalizeUiPath(path);
	const nextOpenPaths = (state.editor.openPathsByWorkspace[workspaceId] ?? []).filter(p => p !== normalized);
	const currentSelected = state.editor.selectedPathByWorkspace[workspaceId] ?? null;
	const selectedPath = currentSelected === normalized ? (nextOpenPaths[0] ?? null) : currentSelected;
	return {
		...state,
		editor: {
			...state.editor,
			openPathsByWorkspace: { ...state.editor.openPathsByWorkspace, [workspaceId]: nextOpenPaths },
			recentPathsByWorkspace: {
				...state.editor.recentPathsByWorkspace,
				[workspaceId]: (state.editor.recentPathsByWorkspace[workspaceId] ?? []).filter(p => p !== normalized),
			},
			selectedPathByWorkspace: { ...state.editor.selectedPathByWorkspace, [workspaceId]: selectedPath },
			dirtyPathsByWorkspace: {
				...state.editor.dirtyPathsByWorkspace,
				[workspaceId]: (state.editor.dirtyPathsByWorkspace[workspaceId] ?? []).filter(p => p !== normalized),
			},
			changedOnDiskPathsByWorkspace: {
				...state.editor.changedOnDiskPathsByWorkspace,
				[workspaceId]: (state.editor.changedOnDiskPathsByWorkspace[workspaceId] ?? []).filter(
					p => p !== normalized,
				),
			},
		},
	};
}

function reduceTerminalTabAdded(state: GuiState, workspaceId: WorkspaceId, tabId: string, label: string): GuiState {
	const workspace = state.workspaces[workspaceId];
	if (!workspace) return state;
	const current = state.terminal.tabsByWorkspace[workspaceId] ?? [];
	if (current.some(tab => tab.tabId === tabId)) {
		return {
			...state,
			terminal: {
				...state.terminal,
				open: true,
				activeTabByWorkspace: { ...state.terminal.activeTabByWorkspace, [workspaceId]: tabId },
			},
		};
	}
	const nextTabs = [...current, { tabId, label, status: "running" as const }];
	return {
		...state,
		terminal: {
			...state.terminal,
			open: true,
			tabsByWorkspace: { ...state.terminal.tabsByWorkspace, [workspaceId]: nextTabs },
			activeTabByWorkspace: { ...state.terminal.activeTabByWorkspace, [workspaceId]: tabId },
		},
	};
}

function reduceTerminalTabClosed(state: GuiState, workspaceId: WorkspaceId, tabId: string): GuiState {
	const workspace = state.workspaces[workspaceId];
	if (!workspace) return state;
	const nextTabs = (state.terminal.tabsByWorkspace[workspaceId] ?? []).filter(tab => tab.tabId !== tabId);
	const currentActive = state.terminal.activeTabByWorkspace[workspaceId] ?? null;
	const nextActive = currentActive === tabId ? (nextTabs[0]?.tabId ?? null) : currentActive;
	return {
		...state,
		terminal: {
			...state.terminal,
			tabsByWorkspace: { ...state.terminal.tabsByWorkspace, [workspaceId]: nextTabs },
			activeTabByWorkspace: { ...state.terminal.activeTabByWorkspace, [workspaceId]: nextActive },
		},
	};
}

function reduceTerminalTabStatus(
	state: GuiState,
	workspaceId: WorkspaceId,
	tabId: string,
	status: "running" | "exited",
	code: number | null | undefined,
): GuiState {
	const workspace = state.workspaces[workspaceId];
	if (!workspace) return state;
	const current = state.terminal.tabsByWorkspace[workspaceId] ?? [];
	if (!current.some(tab => tab.tabId === tabId)) return state;
	const nextTabs = current.map(tab =>
		tab.tabId === tabId ? { ...tab, status, code: status === "exited" ? (code ?? tab.code ?? null) : tab.code } : tab,
	);
	return {
		...state,
		terminal: { ...state.terminal, tabsByWorkspace: { ...state.terminal.tabsByWorkspace, [workspaceId]: nextTabs } },
	};
}

function normalizeUiPath(path: string): string {
	return path.replace(/\\/g, "/").replace(/\/+/g, "/").replace(/^\.\//, "").replace(/\/+$/, "");
}

function uniqPaths(paths: string[]): string[] {
	return Array.from(new Set(paths.map(normalizeUiPath).filter(Boolean)));
}

function setPathMembership(paths: string[] | undefined, path: string, present: boolean): string[] {
	const normalized = normalizeUiPath(path);
	const current = uniqPaths(paths ?? []);
	if (!normalized) return current;
	if (present) return current.includes(normalized) ? current : [...current, normalized];
	return current.filter(candidate => candidate !== normalized);
}
function configOptionsRecord(options: GuiConfigOption[] | undefined): Record<string, GuiConfigOption> {
	return Object.fromEntries((options ?? []).filter(isConfigOption).map(option => [option.id, option] as const));
}

function registerSession(state: GuiState, action: Extract<GuiAction, { type: "session_registered" }>): GuiState {
	const workspace = state.workspaces[action.workspaceId];
	if (!workspace) return state;
	const existing = state.sessions[action.sessionId];
	const configOptions = action.configOptions
		? configOptionsRecord(action.configOptions)
		: (existing?.configOptions ?? {});
	return {
		...state,
		workspaces: {
			...state.workspaces,
			[action.workspaceId]: { ...workspace, activeSessionId: action.sessionId },
		},
		sessions: {
			...state.sessions,
			[action.sessionId]: {
				id: action.sessionId,
				workspaceId: action.workspaceId,
				cwd: action.cwd,
				title: existing?.title,
				updatedAt: existing?.updatedAt,
				status: existing?.status ?? "idle",
				readOnly:
					action.source === "new"
						? false
						: workspace.backendStatus === "stopped" || workspace.backendStatus === "crashed"
							? true
							: (existing?.readOnly ?? false),
				modes: action.modes ?? existing?.modes ?? [],
				configOptions,
				messages: existing?.messages ?? [],
				messageCounter: existing?.messageCounter ?? 0,
				toolCalls: existing?.toolCalls ?? {},
				plan: existing?.plan,
				usage: existing?.usage,
				currentModeId: existing?.currentModeId,
				availableCommands: existing?.availableCommands,
				forkedFrom: action.forkedFrom ?? existing?.forkedFrom,
				lastError: existing?.lastError,
			},
		},
	};
}

function applySessionConfig(
	state: GuiState,
	sessionId: SessionId,
	configOptions?: GuiConfigOption[],
	modes?: unknown,
): GuiState {
	const session = state.sessions[sessionId];
	if (!session) return state;
	return {
		...state,
		sessions: {
			...state.sessions,
			[sessionId]: {
				...session,
				configOptions: configOptions ? configOptionsRecord(configOptions) : session.configOptions,
				modes: modes ?? session.modes,
			},
		},
	};
}

function closeSessionState(state: GuiState, workspaceId: WorkspaceId, sessionId: SessionId): GuiState {
	const workspace = state.workspaces[workspaceId];
	if (!workspace) return state;
	const sessions = { ...state.sessions };
	delete sessions[sessionId];
	const loadedNext = Object.values(sessions).find(session => session.workspaceId === workspaceId)?.id;
	const pendingApprovals = Object.fromEntries(
		Object.entries(state.pendingApprovals).map(
			([id, request]) =>
				[
					id,
					request.sessionId === sessionId
						? { ...request, stale: true, staleReason: "Session was closed" }
						: request,
				] as const,
		),
	);
	return {
		...state,
		sessions,
		pendingApprovals,
		availableSessions: {
			...state.availableSessions,
			[workspaceId]: (state.availableSessions[workspaceId] ?? []).filter(session => session.sessionId !== sessionId),
		},
		workspaces: {
			...state.workspaces,
			[workspaceId]: {
				...workspace,
				activeSessionId: workspace.activeSessionId === sessionId ? loadedNext : workspace.activeSessionId,
			},
		},
	};
}

function completePrompt(state: GuiState, sessionId: SessionId, stopReason?: string, usage?: GuiUsage): GuiState {
	const session = state.sessions[sessionId];
	if (!session) return state;
	const messages = session.messages.map(message => (message.streaming ? { ...message, streaming: false } : message));
	if (stopReason === "cancelled") {
		return {
			...state,
			sessions: {
				...state.sessions,
				[sessionId]: {
					...session,
					messages,
					status: "idle",
					readOnly: false,
					usage: usage ?? session.usage,
				},
			},
		};
	}
	return {
		...state,
		sessions: {
			...state.sessions,
			[sessionId]: { ...session, messages, status: "idle", usage: usage ?? session.usage },
		},
	};
}

function failPrompt(state: GuiState, sessionId: SessionId, message: string): GuiState {
	const session = state.sessions[sessionId];
	if (!session) return state;
	return {
		...state,
		sessions: {
			...state.sessions,
			[sessionId]: {
				...session,
				status: "error",
				lastError: message,
				messages: session.messages.map(item => (item.streaming ? { ...item, streaming: false } : item)),
			},
		},
	};
}

function updateSession(state: GuiState, sessionId: SessionId, patch: Partial<GuiState["sessions"][string]>): GuiState {
	const session = state.sessions[sessionId];
	if (!session) return state;
	return { ...state, sessions: { ...state.sessions, [sessionId]: { ...session, ...patch } } };
}

function parseUsageUpdate(update: Record<string, unknown>): GuiUsage | undefined {
	const size = update.size;
	const used = update.used;
	// Reject non-finite values (NaN, Infinity, strings, etc.) so we never persist garbage.
	if (typeof size !== "number" || typeof used !== "number" || !Number.isFinite(size) || !Number.isFinite(used)) {
		return undefined;
	}
	const usage: GuiUsage = { size, used };
	if (isRecord(update.cost) && typeof update.cost.amount === "number" && typeof update.cost.currency === "string") {
		usage.cost = { amount: update.cost.amount, currency: update.cost.currency };
	}
	return usage;
}

function isPlanEntry(value: unknown): value is GuiPlanEntry {
	return (
		isRecord(value) &&
		typeof value.content === "string" &&
		(value.priority === "high" || value.priority === "medium" || value.priority === "low") &&
		(value.status === "pending" || value.status === "in_progress" || value.status === "completed")
	);
}

function isAvailableCommand(value: unknown): value is GuiAvailableCommand {
	if (!isRecord(value) || typeof value.name !== "string") return false;
	return true;
}
function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null;
}

function isConfigOption(value: unknown): value is GuiConfigOption {
	return (
		isRecord(value) &&
		typeof value.id === "string" &&
		typeof value.name === "string" &&
		typeof value.type === "string" &&
		Array.isArray(value.options)
	);
}

const ALLOWED_PERMISSION_KINDS = new Set(["allow_once", "allow_always", "reject_once", "reject_always"]);
function isPermissionOption(value: unknown): value is ApprovalRequest["options"][number] {
	return (
		isRecord(value) &&
		typeof value.optionId === "string" &&
		typeof value.name === "string" &&
		(typeof value.kind !== "string" || ALLOWED_PERMISSION_KINDS.has(value.kind))
	);
}

function isAffectedFile(value: unknown): value is ApprovalRequest["affectedFiles"][number] {
	return isRecord(value) && typeof value.path === "string";
}
