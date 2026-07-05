import type { DesktopIpc } from "../tauri/ipc";
import { ACP_METHODS, SUPPORTED_ACP_PROTOCOL_VERSION, SUPPORTED_ACP_PROTOCOL_VERSIONS } from "./methods";
import type {
	GuiConfigOption,
	GuiUsage,
	SessionBootstrapResult,
	SessionId,
	SessionListItem,
	SessionResumeResult,
	WorkspaceId,
} from "./types";

export class AcpProtocolVersionError extends Error {
	readonly requestedVersion: number;
	readonly returnedVersion: number;

	constructor(requestedVersion: number, returnedVersion: number) {
		super(
			`Unsupported ACP protocol version ${returnedVersion}; this GUI supports ${requestedVersion}. ` +
				`Update the GUI or select a compatible omp binary.`,
		);
		this.name = "AcpProtocolVersionError";
		this.requestedVersion = requestedVersion;
		this.returnedVersion = returnedVersion;
	}
}

export async function initializeWorkspace(ipc: DesktopIpc, workspaceId: WorkspaceId) {
	const response = await ipc.acpRequest({
		workspaceId,
		method: ACP_METHODS.initialize,
		params: {
			protocolVersion: SUPPORTED_ACP_PROTOCOL_VERSION,
			clientCapabilities: {
				auth: { terminal: true },
				fs: {},
				terminal: false,
			},
		},
	});
	if (!isRecord(response) || typeof response.protocolVersion !== "number") {
		throw new Error("ACP initialize response did not include numeric protocolVersion");
	}
	if (!SUPPORTED_ACP_PROTOCOL_VERSIONS.has(response.protocolVersion)) {
		throw new AcpProtocolVersionError(SUPPORTED_ACP_PROTOCOL_VERSION, response.protocolVersion);
	}
	return response;
}

export async function authenticateWorkspace(ipc: DesktopIpc, workspaceId: WorkspaceId) {
	return ipc.acpRequest({ workspaceId, method: ACP_METHODS.authenticate, params: { methodId: "agent" } });
}

export async function createSession(
	ipc: DesktopIpc,
	workspaceId: WorkspaceId,
	cwd: string,
): Promise<SessionBootstrapResult> {
	const response = await ipc.acpRequest({
		workspaceId,
		method: ACP_METHODS.newSession,
		params: { cwd, mcpServers: [] },
	});
	return parseSessionBootstrapResult(response, cwd);
}

export async function listSessions(ipc: DesktopIpc, workspaceId: WorkspaceId, cwd: string): Promise<SessionListItem[]> {
	const sessions: SessionListItem[] = [];
	let cursor: string | undefined;
	for (let page = 0; page < 20; page += 1) {
		const response = await ipc.acpRequest({
			workspaceId,
			method: ACP_METHODS.listSessions,
			params: cursor ? { cwd, cursor } : { cwd },
		});
		if (!isRecord(response) || !Array.isArray(response.sessions)) break;
		sessions.push(...response.sessions.filter(isSessionListItem).map(normalizeSessionListItem));
		cursor = typeof response.nextCursor === "string" ? response.nextCursor : undefined;
		if (!cursor) break;
	}
	return sessions;
}

export async function loadSession(
	ipc: DesktopIpc,
	workspaceId: WorkspaceId,
	sessionId: SessionId,
	cwd: string,
): Promise<SessionResumeResult> {
	const response = await ipc.acpRequest({
		workspaceId,
		method: ACP_METHODS.loadSession,
		params: { sessionId, cwd, mcpServers: [] },
	});
	return parseSessionResumeResult(response);
}

export async function resumeSession(
	ipc: DesktopIpc,
	workspaceId: WorkspaceId,
	sessionId: SessionId,
	cwd: string,
): Promise<SessionResumeResult> {
	const response = await ipc.acpRequest({
		workspaceId,
		method: ACP_METHODS.resumeSession,
		params: { sessionId, cwd, mcpServers: [] },
	});
	return parseSessionResumeResult(response);
}

export async function closeSession(ipc: DesktopIpc, workspaceId: WorkspaceId, sessionId: SessionId): Promise<void> {
	await ipc.acpRequest({ workspaceId, method: ACP_METHODS.closeSession, params: { sessionId } });
}

export async function cancelSessionPrompt(
	ipc: DesktopIpc,
	workspaceId: WorkspaceId,
	sessionId: SessionId,
): Promise<void> {
	await ipc.acpRequest({ workspaceId, method: ACP_METHODS.cancel, params: { sessionId } });
}

export async function forkSession(
	ipc: DesktopIpc,
	workspaceId: WorkspaceId,
	sessionId: SessionId,
	cwd: string,
): Promise<SessionBootstrapResult> {
	const response = await ipc.acpRequest({
		workspaceId,
		method: ACP_METHODS.forkSession,
		params: { sessionId, cwd, mcpServers: [] },
	});
	return parseSessionBootstrapResult(response, cwd);
}

export async function setSessionMode(
	ipc: DesktopIpc,
	workspaceId: WorkspaceId,
	sessionId: SessionId,
	modeId: string,
): Promise<void> {
	await ipc.acpRequest({ workspaceId, method: ACP_METHODS.setSessionMode, params: { sessionId, modeId } });
}

export async function setSessionConfigOption(
	ipc: DesktopIpc,
	workspaceId: WorkspaceId,
	sessionId: SessionId,
	configId: string,
	value: string | number,
): Promise<void> {
	await ipc.acpRequest({
		workspaceId,
		method: ACP_METHODS.setSessionConfigOption,
		params: { sessionId, configId, value },
	});
}

export async function sendPrompt(ipc: DesktopIpc, workspaceId: WorkspaceId, sessionId: SessionId, text: string) {
	const response = await ipc.acpRequest({
		workspaceId,
		method: ACP_METHODS.prompt,
		params: { sessionId, prompt: [{ type: "text", text }] },
	});
	if (!isRecord(response)) return {};
	return {
		stopReason: typeof response.stopReason === "string" ? response.stopReason : undefined,
		usage: parseUsage(response.usage),
	};
}

function parseSessionBootstrapResult(response: unknown, cwd: string): SessionBootstrapResult {
	if (!isRecord(response) || typeof response.sessionId !== "string") {
		throw new Error("ACP session response did not include sessionId");
	}
	return {
		sessionId: response.sessionId,
		cwd,
		configOptions: Array.isArray(response.configOptions) ? response.configOptions.filter(isConfigOption) : [],
		modes: isRecord(response.modes) ? response.modes : {},
	};
}

function parseSessionResumeResult(response: unknown): SessionResumeResult {
	if (!isRecord(response)) return { configOptions: [], modes: [] };
	return {
		configOptions: Array.isArray(response.configOptions) ? response.configOptions.filter(isConfigOption) : [],
		modes: isRecord(response.modes) ? response.modes : {},
	};
}

function isSessionListItem(value: unknown): value is SessionListItem {
	if (!isRecord(value) || typeof value.sessionId !== "string" || typeof value.cwd !== "string") return false;
	return true;
}

function normalizeSessionListItem(value: SessionListItem): SessionListItem {
	return {
		sessionId: value.sessionId,
		cwd: value.cwd,
		title: typeof value.title === "string" ? value.title : undefined,
		updatedAt: typeof value.updatedAt === "string" ? value.updatedAt : undefined,
		raw: value,
	};
}

function parseUsage(value: unknown): GuiUsage | undefined {
	if (!isRecord(value) || typeof value.size !== "number" || typeof value.used !== "number") return undefined;
	const usage: GuiUsage = { size: value.size, used: value.used };
	if (isRecord(value.cost) && typeof value.cost.amount === "number" && typeof value.cost.currency === "string") {
		usage.cost = { amount: value.cost.amount, currency: value.cost.currency };
	}
	return usage;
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

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null;
}
