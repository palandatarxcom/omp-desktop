import type { AcpFrame, WorkspaceId } from "../acp/types";

export type BackendStatus =
	| "missing_omp"
	| "stopped"
	| "starting"
	| "ready"
	| "restarting"
	| "stopping"
	| "crashed"
	| "incompatible_protocol";

export type BackendEvent =
	| { type: "workspace_status"; workspaceId: WorkspaceId; status: BackendStatus; message?: string }
	| { type: "acp_frame"; workspaceId: WorkspaceId; frame: AcpFrame }
	| { type: "process_stderr"; workspaceId: WorkspaceId; line: string }
	| { type: "process_exit"; workspaceId: WorkspaceId; code: number | null; signal: string | null }
	| { type: "terminal_output"; workspaceId: WorkspaceId; tabId: string; data: string }
	| { type: "terminal_exit"; workspaceId: WorkspaceId; tabId: string; code: number | null };

export type LocateOmpResponse =
	| { found: true; path: string; version: string; searchedPaths: string[] }
	| { found: false; message: string; searchedPaths: string[] };

export type WorkspaceStartRequest = {
	workspaceId: WorkspaceId;
	cwd: string;
	ompPath?: string;
};

export type WorkspaceStartResponse = {
	workspaceId: WorkspaceId;
	status: "starting" | "ready";
};

export type AcpRequest = {
	workspaceId: WorkspaceId;
	method: string;
	params?: unknown;
};

export type AcpRequestResponse = {
	result: unknown;
};

export type FileEntry = { path: string; isDir: boolean };
export type WorkspaceFileRead = { content: string; revision: string };
export type WorkspaceFileWrite = { revision: string };
export type WorkspaceFileReadRequest = { workspaceId: WorkspaceId; path: string };
export type WorkspaceFileWriteRequest = {
	workspaceId: WorkspaceId;
	path: string;
	content: string;
	expectedRevision?: string;
};
export type WorkspaceFileListRequest = { workspaceId: WorkspaceId; path?: string };

export type TerminalCreateRequest = {
	workspaceId: WorkspaceId;
	tabId: string;
	cols: number;
	rows: number;
	shell?: string;
	cwd?: string;
};
export type TerminalCreateResponse = { shell: string; pid: number };
export type TerminalInputRequest = { workspaceId: WorkspaceId; tabId: string; data: string };
export type TerminalResizeRequest = { workspaceId: WorkspaceId; tabId: string; cols: number; rows: number };
export type TerminalCloseRequest = { workspaceId: WorkspaceId; tabId: string };
