import { describe, expect, test } from "bun:test";
import { reduceGuiState } from "../../src/acp/reducer";
import { type AcpFrame, type GuiState, initialGuiState } from "../../src/acp/types";

function frame(workspaceId: string, frame: AcpFrame) {
	return { type: "acp_frame" as const, workspaceId, frame };
}

function sessionUpdate(workspaceId: string, sessionId: string, update: Record<string, unknown>) {
	return frame(workspaceId, {
		jsonrpc: "2.0",
		method: "session/update",
		params: { sessionId, update },
	});
}

function permissionRequest(workspaceId: string, id: string | number, params: Record<string, unknown>) {
	return frame(workspaceId, {
		jsonrpc: "2.0",
		id,
		method: "session/request_permission",
		params,
	});
}

function registerWorkspace(id: string, cwd: string): GuiState {
	return reduceGuiState(initialGuiState, { type: "workspace_registered", workspaceId: id, cwd });
}

function createSession(state: GuiState, workspaceId: string, sessionId: string, cwd: string): GuiState {
	return reduceGuiState(state, { type: "session_created", workspaceId, sessionId, cwd });
}

describe("B1: child_restarted only poisons sessions in the restarted workspace", () => {
	test("two workspaces sharing cwd: restarting one does not error the other's session", () => {
		let state = registerWorkspace("w1", "/repo");
		// Re-register w2 against the existing state so w1 is preserved.
		state = reduceGuiState(state, { type: "workspace_registered", workspaceId: "w2", cwd: "/repo" });
		state = createSession(state, "w1", "s1", "/repo");
		state = createSession(state, "w2", "s2", "/repo");

		state = reduceGuiState(state, { type: "child_restarted", workspaceId: "w1" });

		expect(state.sessions.s1.status).toBe("error");
		expect(state.sessions.s1.readOnly).toBe(true);
		// w2's session shares the same cwd but must be untouched.
		expect(state.sessions.s2.status).not.toBe("error");
		expect(state.sessions.s2.readOnly).toBe(false);
	});

	test("sessions carry their owning workspaceId", () => {
		let state = registerWorkspace("w1", "/repo");
		state = createSession(state, "w1", "s1", "/repo");
		expect(state.sessions.s1.workspaceId).toBe("w1");
	});
});

describe("B3: permission requests preserve original JSON-RPC id shape", () => {
	test("string id is preserved as frameId string", () => {
		let state = registerWorkspace("w1", "/repo");
		state = createSession(state, "w1", "s1", "/repo");
		state = reduceGuiState(
			state,
			permissionRequest("w1", "perm-1", {
				sessionId: "s1",
				toolCall: { toolCallId: "tc1", title: "write" },
				options: [{ optionId: "allow", name: "Allow" }],
			}),
		);

		const approvals = Object.values(state.pendingApprovals);
		expect(approvals).toHaveLength(1);
		const approval = approvals[0];
		expect(approval.frameId).toBe("perm-1");
		expect(typeof approval.frameId).toBe("string");
	});

	test("numeric id is preserved as frameId number", () => {
		let state = registerWorkspace("w1", "/repo");
		state = createSession(state, "w1", "s1", "/repo");
		state = reduceGuiState(
			state,
			permissionRequest("w1", 7, {
				sessionId: "s1",
				toolCall: { toolCallId: "tc1", title: "write" },
				options: [{ optionId: "allow", name: "Allow" }],
			}),
		);

		const approval = Object.values(state.pendingApprovals)[0];
		expect(approval.frameId).toBe(7);
		expect(typeof approval.frameId).toBe("number");
	});
});

describe("B4: repeated tool_call events merge instead of destructively overwriting", () => {
	test("second tool_call for same id preserves accumulated rawOutput/content/locations", () => {
		let state = registerWorkspace("w1", "/repo");
		state = createSession(state, "w1", "s1", "/repo");
		// start
		state = reduceGuiState(
			state,
			sessionUpdate("w1", "s1", {
				sessionUpdate: "tool_call",
				toolCallId: "tc1",
				title: "bash",
				kind: "execute",
				status: "pending",
				rawInput: { command: "make" },
			}),
		);
		// progress accumulates rawOutput
		state = reduceGuiState(
			state,
			sessionUpdate("w1", "s1", {
				sessionUpdate: "tool_call_update",
				toolCallId: "tc1",
				status: "in_progress",
				rawOutput: { progress: "compiling" },
			}),
		);
		// a subsequent tool_call event (e.g. re-announcement) must not wipe rawOutput
		state = reduceGuiState(
			state,
			sessionUpdate("w1", "s1", {
				sessionUpdate: "tool_call",
				toolCallId: "tc1",
				title: "bash v2",
				status: "in_progress",
				rawInput: { command: "make", args: ["-j"] },
			}),
		);

		const tool = state.sessions.s1.toolCalls.tc1;
		expect(tool.title).toBe("bash v2");
		expect(tool.status).toBe("in_progress");
		expect(tool.rawInput).toEqual({ command: "make", args: ["-j"] });
		expect(tool.rawOutput).toEqual({ progress: "compiling" });
	});

	test("tool_call_update only updates fields present in the update", () => {
		let state = registerWorkspace("w1", "/repo");
		state = createSession(state, "w1", "s1", "/repo");
		state = reduceGuiState(
			state,
			sessionUpdate("w1", "s1", {
				sessionUpdate: "tool_call",
				toolCallId: "tc1",
				title: "bash",
				status: "pending",
				rawInput: { command: "make" },
			}),
		);
		// status-only update: must not clobber rawOutput/rawInput
		state = reduceGuiState(
			state,
			sessionUpdate("w1", "s1", {
				sessionUpdate: "tool_call_update",
				toolCallId: "tc1",
				status: "completed",
			}),
		);
		const tool = state.sessions.s1.toolCalls.tc1;
		expect(tool.status).toBe("completed");
		expect(tool.rawInput).toEqual({ command: "make" });
	});
});

describe("R1: cancellation and child restart mark sessions read-only", () => {
	test("turn_cancelled marks the session read-only", () => {
		let state = registerWorkspace("w1", "/repo");
		state = createSession(state, "w1", "s1", "/repo");
		state = reduceGuiState(state, { type: "turn_cancelled", sessionId: "s1" });
		expect(state.sessions.s1.readOnly).toBe(true);
		expect(state.sessions.s1.status).toBe("cancelling");
	});

	test("child_restarted marks the workspace's sessions read-only", () => {
		let state = registerWorkspace("w1", "/repo");
		state = createSession(state, "w1", "s1", "/repo");
		state = reduceGuiState(state, { type: "child_restarted", workspaceId: "w1" });
		expect(state.sessions.s1.readOnly).toBe(true);
	});

	test("newly created session is not read-only", () => {
		let state = registerWorkspace("w1", "/repo");
		state = createSession(state, "w1", "s1", "/repo");
		expect(state.sessions.s1.readOnly).toBe(false);
	});
});

describe("R2: session readOnly depends on source x backendStatus", () => {
	test("load source with stopped backendStatus is readOnly", () => {
		let state = reduceGuiState(initialGuiState, { type: "workspace_registered", workspaceId: "w1", cwd: "/repo" });
		// workspace_registered seeds backendStatus: "stopped".
		state = reduceGuiState(state, {
			type: "session_registered",
			workspaceId: "w1",
			sessionId: "s1",
			cwd: "/repo",
			source: "load",
		});
		expect(state.sessions.s1.readOnly).toBe(true);
	});

	test("new source with stopped backendStatus is NOT readOnly", () => {
		let state = reduceGuiState(initialGuiState, { type: "workspace_registered", workspaceId: "w1", cwd: "/repo" });
		state = reduceGuiState(state, {
			type: "session_registered",
			workspaceId: "w1",
			sessionId: "s1",
			cwd: "/repo",
			source: "new",
		});
		expect(state.sessions.s1.readOnly).toBe(false);
	});
});
