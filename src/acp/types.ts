export type WorkspaceId = string;
export type SessionId = string;
export type ToolCallId = string;
export type PermissionRequestId = string;
export type JsonRpcId = string | number;

export type AcpFrame =
	| { jsonrpc: "2.0"; id: JsonRpcId; result: unknown }
	| { jsonrpc: "2.0"; id: JsonRpcId; error: { code: number; message: string; data?: unknown } }
	| { jsonrpc: "2.0"; id: JsonRpcId; method: string; params?: unknown }
	| { jsonrpc: "2.0"; method: string; params?: unknown };

export type GuiConfigOption = {
	id: string;
	name: string;
	category?: string;
	type: "select" | string;
	currentValue?: string;
	options: Array<{ value: string; name: string; description?: string }>;
};

// Data-shape rationale: `messages` is an ordered array because the transcript
// renders in arrival order and append-at-tail is the common operation, while
// `toolCalls` is a Record keyed by ToolCallId because tools are looked up and
// updated by id (e.g. progress → completion) far more often than they are
// enumerated. The asymmetry is intentional.
export type SessionListItem = {
	sessionId: SessionId;
	cwd: string;
	title?: string;
	updatedAt?: string;
	raw?: unknown;
};

export type GuiUsage = {
	size: number;
	used: number;
	cost?: { amount: number; currency: string };
};

export type GuiPlanEntry = {
	content: string;
	priority: "high" | "medium" | "low";
	status: "pending" | "in_progress" | "completed";
};

export type GuiPlanState = { entries: GuiPlanEntry[] };

export type GuiAvailableCommand = {
	name: string;
	description?: string;
	input?: { hint?: string };
};

export type SessionBootstrapResult = {
	sessionId: SessionId;
	cwd: string;
	configOptions: GuiConfigOption[];
	modes: unknown;
};

export type SessionResumeResult = {
	configOptions: GuiConfigOption[];
	modes: unknown;
};
export type GuiMessage = {
	id: string;
	role: "user" | "assistant" | "system";
	text: string;
	streaming: boolean;
	thought?: string;
	replayed?: boolean;
	error?: string;
};

export type GuiToolCall = {
	id: ToolCallId;
	title: string;
	kind?: string;
	status: "pending" | "in_progress" | "completed" | "failed";
	rawInput?: unknown;
	rawOutput?: unknown;
	content: GuiToolContent[];
	locations: GuiToolLocation[];
};

export type GuiToolContent =
	| { type: "text"; text: string }
	| { type: "diff"; path?: string; oldText: string; newText: string }
	| { type: "terminal"; text: string };

export type GuiToolLocation = { path: string; line?: number };

export type ApprovalRisk = "low" | "medium" | "high" | "unknown";

export type ApprovalAffectedFile = {
	path: string;
	line?: number;
	access?: "read" | "write" | "execute" | "unknown";
};

export type ApprovalRequest = {
	id: PermissionRequestId;
	frameId: JsonRpcId;
	workspaceId: WorkspaceId;
	sessionId: SessionId;
	toolCallId: ToolCallId;
	title: string;
	subtitle?: string;
	intent: string;
	arguments?: unknown;
	affectedFiles: ApprovalAffectedFile[];
	risk: ApprovalRisk;
	options: Array<{ optionId: string; name: string; kind?: string; description?: string }>;
	stale: boolean;
	staleReason?: string;
};

export type PermissionResponse = { outcome: "selected"; optionId: string; kind?: string } | { outcome: "cancelled" };

export type GuiSession = {
	id: SessionId;
	workspaceId: WorkspaceId;
	cwd: string;
	title?: string;
	updatedAt?: string;
	status: "idle" | "streaming" | "cancelling" | "closed" | "error";
	readOnly: boolean;
	modes: unknown;
	configOptions: Record<string, GuiConfigOption>;
	messages: GuiMessage[];
	messageCounter: number;
	toolCalls: Record<ToolCallId, GuiToolCall>;
	plan?: GuiPlanState;
	usage?: GuiUsage;
	currentModeId?: string;
	availableCommands?: GuiAvailableCommand[];
	forkedFrom?: SessionId;
	lastError?: string;
};

export type WorkspaceState = {
	id: WorkspaceId;
	cwd: string;
	backendStatus:
		| "missing_omp"
		| "stopped"
		| "starting"
		| "ready"
		| "restarting"
		| "stopping"
		| "crashed"
		| "incompatible_protocol";
	activeSessionId?: SessionId;
	childMessage?: string;
};

export type FilesState = {
	expandedPathsByWorkspace: Record<WorkspaceId, string[]>;
};

export type EditorState = {
	open: boolean;
	expanded: boolean;
	sizePx: number;
	openPathsByWorkspace: Record<WorkspaceId, string[]>;
	// Recency order (most-recently-used last). Decoupled from openPathsByWorkspace
	// so selecting a tab bumps recency without reordering the visible tab strip.
	recentPathsByWorkspace: Record<WorkspaceId, string[]>;
	selectedPathByWorkspace: Record<WorkspaceId, string | null>;
	dirtyPathsByWorkspace: Record<WorkspaceId, string[]>;
	changedOnDiskPathsByWorkspace: Record<WorkspaceId, string[]>;
	lastOpenRejection: { workspaceId: WorkspaceId; path: string; reason: string } | undefined;
	leftSidebarWidth: number;
	rightSidebarWidth: number;
};

export type TerminalTabState = {
	tabId: string;
	label: string;
	status: "running" | "exited";
	code?: number | null;
};

export type TerminalState = {
	open: boolean;
	expanded: boolean;
	heightPx: number;
	tabsByWorkspace: Record<WorkspaceId, TerminalTabState[]>;
	activeTabByWorkspace: Record<WorkspaceId, string | null>;
};
export type GuiState = {
	workspaces: Record<WorkspaceId, WorkspaceState>;
	activeWorkspaceId?: WorkspaceId;
	sessions: Record<SessionId, GuiSession>;
	pendingApprovals: Record<PermissionRequestId, ApprovalRequest>;
	rawFrames: Array<{ workspaceId: WorkspaceId; frame: AcpFrame }>;
	leftSidebarOpen: boolean;
	rightSidebarOpen: boolean;
	files: FilesState;
	editor: EditorState;
	terminal: TerminalState;
	availableSessions: Record<WorkspaceId, SessionListItem[]>;
	ompDetected: { path: string; version: string } | undefined;
	processStderrLines: string[];
};

export const initialGuiState: GuiState = {
	workspaces: {},
	sessions: {},
	pendingApprovals: {},
	rawFrames: [],
	leftSidebarOpen: true,
	rightSidebarOpen: true,
	files: { expandedPathsByWorkspace: {} },
	editor: {
		open: false,
		expanded: false,
		sizePx: 720,
		openPathsByWorkspace: {},
		recentPathsByWorkspace: {},
		selectedPathByWorkspace: {},
		dirtyPathsByWorkspace: {},
		changedOnDiskPathsByWorkspace: {},
		lastOpenRejection: undefined,
		leftSidebarWidth: 280,
		rightSidebarWidth: 340,
	},
	terminal: {
		open: false,
		expanded: false,
		heightPx: 300,
		tabsByWorkspace: {},
		activeTabByWorkspace: {},
	},
	availableSessions: {},
	ompDetected: undefined,
	processStderrLines: [],
};
