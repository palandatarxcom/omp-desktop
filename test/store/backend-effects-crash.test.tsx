import { describe, expect, test } from "bun:test";
import { reduceGuiState } from "../../src/acp/reducer";
import { type GuiState, initialGuiState } from "../../src/acp/types";

function seedState(): GuiState {
	let state = reduceGuiState(initialGuiState, {
		type: "workspace_registered",
		workspaceId: "w1",
		cwd: "/repo",
	});
	state = reduceGuiState(state, {
		type: "session_registered",
		workspaceId: "w1",
		sessionId: "s1",
		cwd: "/repo",
		source: "new",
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
				options: [{ optionId: "allow_once", name: "Allow once" }],
			},
		},
	});
	return state;
}

describe("backend crash boundary", () => {
	test("workspace_crashed marks sessions readOnly and approvals stale", () => {
		const state = reduceGuiState(seedState(), {
			type: "workspace_crashed",
			workspaceId: "w1",
			message: "exited",
		});
		expect(state.workspaces.w1.backendStatus).toBe("crashed");
		expect(state.sessions.s1.readOnly).toBe(true);
		expect(state.sessions.s1.status).toBe("error");
		expect(Object.values(state.pendingApprovals)[0].stale).toBe(true);
	});
});
