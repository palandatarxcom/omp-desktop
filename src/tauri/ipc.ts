import { invoke as tauriInvoke } from "@tauri-apps/api/core";
import { listen as tauriListen } from "@tauri-apps/api/event";
import type { JsonRpcId } from "../acp/types";
import type {
	AcpRequest,
	BackendEvent,
	FileEntry,
	LocateOmpResponse,
	TerminalCloseRequest,
	TerminalCreateRequest,
	TerminalCreateResponse,
	TerminalInputRequest,
	TerminalResizeRequest,
	WorkspaceFileListRequest,
	WorkspaceFileRead,
	WorkspaceFileReadRequest,
	WorkspaceFileWrite,
	WorkspaceFileWriteRequest,
	WorkspaceStartRequest,
} from "./types";

type Invoke = <T>(command: string, args?: Record<string, unknown>) => Promise<T>;
type Listen = <T>(event: string, handler: (event: { payload: T }) => void) => Promise<() => void>;

export type IpcAdapter = {
	invoke: Invoke;
	listen: Listen;
};

export const tauriIpcAdapter: IpcAdapter = {
	invoke: tauriInvoke,
	listen: tauriListen,
};

export type DesktopIpc = {
	locateOmp: () => Promise<LocateOmpResponse>;
	startWorkspace: (request: WorkspaceStartRequest) => Promise<void>;
	stopWorkspace: (workspaceId: string) => Promise<void>;
	restartWorkspace: (workspaceId: string) => Promise<void>;
	acpRequest: (request: AcpRequest) => Promise<unknown>;
	acpRespond: (workspaceId: string, id: JsonRpcId, result: unknown) => Promise<void>;
	onBackendEvent: (handler: (event: BackendEvent) => void) => Promise<() => void>;
	listWorkspaceFiles: (request: WorkspaceFileListRequest) => Promise<FileEntry[]>;
	readWorkspaceFile: (request: WorkspaceFileReadRequest) => Promise<WorkspaceFileRead>;
	writeWorkspaceFile: (request: WorkspaceFileWriteRequest) => Promise<WorkspaceFileWrite>;
	terminalCreate: (request: TerminalCreateRequest) => Promise<TerminalCreateResponse>;
	terminalInput: (request: TerminalInputRequest) => Promise<void>;
	terminalResize: (request: TerminalResizeRequest) => Promise<void>;
	terminalClose: (request: TerminalCloseRequest) => Promise<void>;
};

export function createDesktopIpc(adapter: IpcAdapter = tauriIpcAdapter): DesktopIpc {
	return {
		locateOmp: () => adapter.invoke<LocateOmpResponse>("locate_omp"),
		startWorkspace: (request: WorkspaceStartRequest) => adapter.invoke<void>("start_workspace", { request }),
		stopWorkspace: (workspaceId: string) => adapter.invoke<void>("stop_workspace", { workspaceId }),
		restartWorkspace: (workspaceId: string) => adapter.invoke<void>("restart_workspace", { workspaceId }),
		acpRequest: (request: AcpRequest) => adapter.invoke<unknown>("acp_request", { request }),
		acpRespond: (workspaceId: string, id: JsonRpcId, result: unknown) =>
			adapter.invoke<void>("acp_respond", { request: { workspaceId, id, result } }),
		onBackendEvent: handler => adapter.listen<BackendEvent>("omp://backend-event", event => handler(event.payload)),
		listWorkspaceFiles: request => adapter.invoke<FileEntry[]>("list_workspace_files", { request }),
		readWorkspaceFile: request => adapter.invoke<WorkspaceFileRead>("read_workspace_file", { request }),
		writeWorkspaceFile: request => adapter.invoke<WorkspaceFileWrite>("write_workspace_file", { request }),
		terminalCreate: request => adapter.invoke<TerminalCreateResponse>("terminal_create", { request }),
		terminalInput: request => adapter.invoke<void>("terminal_input", { request }),
		terminalResize: request => adapter.invoke<void>("terminal_resize", { request }),
		terminalClose: request => adapter.invoke<void>("terminal_close", { request }),
	};
}
