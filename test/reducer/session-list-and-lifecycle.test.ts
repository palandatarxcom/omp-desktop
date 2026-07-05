import { describe, expect, test } from "bun:test";
import { reduceGuiState } from "../../src/acp/reducer";
import { initialGuiState } from "../../src/acp/types";

function registeredWorkspace() {
	return reduceGuiState(initialGuiState, { type: "workspace_registered", workspaceId: "w1", cwd: "/repo" });
}

describe("session lifecycle reducer", () => {
	test("session_registered initializes config, modes, and active session", () => {
		const state = reduceGuiState(registeredWorkspace(), {
			type: "session_registered",
			workspaceId: "w1",
			sessionId: "s1",
			cwd: "/repo",
			source: "new",
			configOptions: [{ id: "mode", name: "Mode", type: "select", currentValue: "default", options: [] }],
			modes: { currentModeId: "default" },
		});
		expect(state.workspaces.w1.activeSessionId).toBe("s1");
		expect(state.sessions.s1.configOptions.mode.currentValue).toBe("default");
		expect(state.sessions.s1.modes).toEqual({ currentModeId: "default" });
	});

	test("session_registered preserves replay accumulated before config response", () => {
		let state = reduceGuiState(registeredWorkspace(), {
			type: "session_registered",
			workspaceId: "w1",
			sessionId: "s1",
			cwd: "/repo",
			source: "load",
		});
		state = reduceGuiState(state, {
			type: "acp_frame",
			workspaceId: "w1",
			frame: {
				jsonrpc: "2.0",
				method: "session/update",
				params: {
					sessionId: "s1",
					update: {
						sessionUpdate: "user_message_chunk",
						messageId: "u1",
						content: { type: "text", text: "old prompt" },
					},
				},
			},
		});
		state = reduceGuiState(state, {
			type: "session_config_received",
			sessionId: "s1",
			configOptions: [{ id: "mode", name: "Mode", type: "select", currentValue: "plan", options: [] }],
			modes: { currentModeId: "plan" },
		});
		expect(state.sessions.s1.messages.map(message => message.text)).toEqual(["old prompt"]);
		expect(state.sessions.s1.configOptions.mode.currentValue).toBe("plan");
	});

	test("sessions_listed stores available sessions by workspace", () => {
		const state = reduceGuiState(registeredWorkspace(), {
			type: "sessions_listed",
			workspaceId: "w1",
			sessions: [{ sessionId: "s1", cwd: "/repo", title: "Existing" }],
		});
		expect(state.availableSessions.w1).toEqual([{ sessionId: "s1", cwd: "/repo", title: "Existing" }]);
	});

	test("session_closed removes session, listed item, active pointer, and stales approvals", () => {
		let state = reduceGuiState(registeredWorkspace(), {
			type: "session_registered",
			workspaceId: "w1",
			sessionId: "s1",
			cwd: "/repo",
			source: "new",
		});
		state = reduceGuiState(state, {
			type: "sessions_listed",
			workspaceId: "w1",
			sessions: [{ sessionId: "s1", cwd: "/repo" }],
		});
		state = reduceGuiState(state, {
			type: "acp_frame",
			workspaceId: "w1",
			frame: {
				jsonrpc: "2.0",
				id: 10,
				method: "session/request_permission",
				params: {
					sessionId: "s1",
					toolCall: { toolCallId: "tc1", title: "bash" },
					options: [{ optionId: "allow", name: "Allow" }],
				},
			},
		});
		state = reduceGuiState(state, { type: "session_closed", workspaceId: "w1", sessionId: "s1" });
		expect(state.sessions.s1).toBeUndefined();
		expect(state.availableSessions.w1).toEqual([]);
		expect(state.workspaces.w1.activeSessionId).toBeUndefined();
		expect(Object.values(state.pendingApprovals)[0].stale).toBe(true);
	});

	test("session_selected switches only to a loaded session owned by the workspace", () => {
		let state = reduceGuiState(registeredWorkspace(), {
			type: "session_registered",
			workspaceId: "w1",
			sessionId: "s1",
			cwd: "/repo",
			source: "new",
		});
		state = reduceGuiState(state, {
			type: "session_registered",
			workspaceId: "w1",
			sessionId: "s2",
			cwd: "/repo",
			source: "new",
		});
		state = reduceGuiState(state, { type: "session_selected", workspaceId: "w1", sessionId: "s1" });
		expect(state.workspaces.w1.activeSessionId).toBe("s1");
		state = reduceGuiState(state, { type: "session_selected", workspaceId: "w1", sessionId: "missing" });
		expect(state.workspaces.w1.activeSessionId).toBe("s1");
	});

	test("unknown session updates are kept in rawFrames without creating a session", () => {
		const state = reduceGuiState(registeredWorkspace(), {
			type: "acp_frame",
			workspaceId: "w1",
			frame: {
				jsonrpc: "2.0",
				method: "session/update",
				params: {
					sessionId: "ghost",
					update: {
						sessionUpdate: "agent_message_chunk",
						messageId: "m1",
						content: { type: "text", text: "lost" },
					},
				},
			},
		});
		expect(state.sessions.ghost).toBeUndefined();
		expect(state.rawFrames).toHaveLength(1);
	});

	test("sessions_listed ignores unknown workspaces", () => {
		const state = reduceGuiState(initialGuiState, {
			type: "sessions_listed",
			workspaceId: "ghost",
			sessions: [{ sessionId: "s1", cwd: "/repo" }],
		});
		expect(state.availableSessions.ghost).toBeUndefined();
	});
});
