import { describe, expect, test } from "bun:test";
import { ACP_METHODS } from "../../src/acp/methods";

describe("ACP method constants", () => {
	test("uses real ACP lifecycle and config method names", () => {
		expect(ACP_METHODS.listSessions).toBe("session/list");
		expect(ACP_METHODS.loadSession).toBe("session/load");
		expect(ACP_METHODS.resumeSession).toBe("session/resume");
		expect(ACP_METHODS.closeSession).toBe("session/close");
		expect(ACP_METHODS.forkSession).toBe("unstable/forkSession");
		expect(ACP_METHODS.setSessionMode).toBe("session/setMode");
		expect(ACP_METHODS.setSessionConfigOption).toBe("session/setConfigOption");
	});
});

import {
	cancelSessionPrompt,
	closeSession,
	createSession,
	forkSession,
	listSessions,
	loadSession,
	resumeSession,
	sendPrompt,
	setSessionConfigOption,
	setSessionMode,
} from "../../src/acp/session-client";
import type { DesktopIpc } from "../../src/tauri/ipc";

function createIpc(responses: unknown[]): { ipc: DesktopIpc; calls: Array<{ method: string; params?: unknown }> } {
	const calls: Array<{ method: string; params?: unknown }> = [];
	const queue = [...responses];
	const ipc: DesktopIpc = {
		locateOmp: async () => ({ found: false, message: "not used", searchedPaths: [] as string[] }),
		startWorkspace: async () => undefined,
		stopWorkspace: async () => undefined,
		restartWorkspace: async () => undefined,
		acpRequest: async (request: { method: string; params?: unknown }) => {
			calls.push({ method: request.method, params: request.params });
			return queue.shift();
		},
		acpRespond: async () => undefined,
		onBackendEvent: async () => () => undefined,
		listWorkspaceFiles: async () => [],
		readWorkspaceFile: async () => ({ content: "", revision: "" }),
		writeWorkspaceFile: async () => ({ revision: "" }),
		terminalCreate: async () => ({ shell: "", pid: 0 }),
		terminalInput: async () => undefined,
		terminalResize: async () => undefined,
		terminalClose: async () => undefined,
	};
	return { ipc, calls };
}

describe("session-client helpers", () => {
	test("createSession preserves lifecycle config", async () => {
		const { ipc, calls } = createIpc([
			{
				sessionId: "s1",
				configOptions: [{ id: "mode", name: "Mode", type: "select", currentValue: "default", options: [] }],
				modes: { currentModeId: "default" },
			},
		]);
		await expect(createSession(ipc, "w1", "/repo")).resolves.toEqual({
			sessionId: "s1",
			cwd: "/repo",
			configOptions: [{ id: "mode", name: "Mode", type: "select", currentValue: "default", options: [] }],
			modes: { currentModeId: "default" },
		});
		expect(calls).toEqual([{ method: "session/new", params: { cwd: "/repo", mcpServers: [] } }]);
	});

	test("listSessions follows nextCursor", async () => {
		const { ipc, calls } = createIpc([
			{ sessions: [{ sessionId: "s1", cwd: "/repo", title: "One" }], nextCursor: "50" },
			{ sessions: [{ sessionId: "s2", cwd: "/repo", title: "Two" }] },
		]);
		await expect(listSessions(ipc, "w1", "/repo")).resolves.toEqual([
			{
				sessionId: "s1",
				cwd: "/repo",
				title: "One",
				updatedAt: undefined,
				raw: { sessionId: "s1", cwd: "/repo", title: "One" },
			},
			{
				sessionId: "s2",
				cwd: "/repo",
				title: "Two",
				updatedAt: undefined,
				raw: { sessionId: "s2", cwd: "/repo", title: "Two" },
			},
		]);
		expect(calls).toEqual([
			{ method: "session/list", params: { cwd: "/repo" } },
			{ method: "session/list", params: { cwd: "/repo", cursor: "50" } },
		]);
	});

	test("load and resume return config state", async () => {
		const { ipc, calls } = createIpc([
			{ configOptions: [], modes: { currentModeId: "default" } },
			{ configOptions: [], modes: { currentModeId: "plan" } },
		]);
		await expect(loadSession(ipc, "w1", "s1", "/repo")).resolves.toEqual({
			configOptions: [],
			modes: { currentModeId: "default" },
		});
		await expect(resumeSession(ipc, "w1", "s1", "/repo")).resolves.toEqual({
			configOptions: [],
			modes: { currentModeId: "plan" },
		});
		expect(calls).toEqual([
			{ method: "session/load", params: { sessionId: "s1", cwd: "/repo", mcpServers: [] } },
			{ method: "session/resume", params: { sessionId: "s1", cwd: "/repo", mcpServers: [] } },
		]);
	});

	test("config helpers use real camelCase ACP method names", async () => {
		const { ipc, calls } = createIpc([{}, {}, {}]);
		await setSessionMode(ipc, "w1", "s1", "plan");
		await setSessionConfigOption(ipc, "w1", "s1", "model", "openai/gpt-5");
		await closeSession(ipc, "w1", "s1");
		expect(calls).toEqual([
			{ method: "session/setMode", params: { sessionId: "s1", modeId: "plan" } },
			{ method: "session/setConfigOption", params: { sessionId: "s1", configId: "model", value: "openai/gpt-5" } },
			{ method: "session/close", params: { sessionId: "s1" } },
		]);
	});

	test("forkSession maps to unstable/forkSession", async () => {
		const { ipc, calls } = createIpc([{ sessionId: "s2", configOptions: [], modes: {} }]);
		await expect(forkSession(ipc, "w1", "s1", "/repo")).resolves.toEqual({
			sessionId: "s2",
			cwd: "/repo",
			configOptions: [],
			modes: {},
		});
		expect(calls).toEqual([
			{ method: "unstable/forkSession", params: { sessionId: "s1", cwd: "/repo", mcpServers: [] } },
		]);
	});

	test("sendPrompt returns stopReason and usage", async () => {
		const { ipc } = createIpc([{ stopReason: "end_turn", usage: { size: 100, used: 25 } }]);
		await expect(sendPrompt(ipc, "w1", "s1", "hello")).resolves.toEqual({
			stopReason: "end_turn",
			usage: { size: 100, used: 25 },
		});
	});

	test("cancelSessionPrompt maps to session/cancel", async () => {
		const { ipc, calls } = createIpc([{}]);
		await cancelSessionPrompt(ipc, "w1", "s1");
		expect(calls).toEqual([{ method: "session/cancel", params: { sessionId: "s1" } }]);
	});
	test("listSessions stops after 20 pages when nextCursor never ends", async () => {
		const responses = Array.from({ length: 25 }, (_, index) => ({
			sessions: [{ sessionId: `s${index}`, cwd: "/repo" }],
			nextCursor: `cursor-${index + 1}`,
		}));
		const { ipc, calls } = createIpc(responses);
		const sessions = await listSessions(ipc, "w1", "/repo");
		expect(calls).toHaveLength(20);
		expect(sessions).toHaveLength(20);
		expect(calls[19]).toEqual({ method: "session/list", params: { cwd: "/repo", cursor: "cursor-19" } });
	});
});
