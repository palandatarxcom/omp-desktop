import { describe, expect, test } from "bun:test";
import { reduceGuiState } from "../../src/acp/reducer";
import { initialGuiState } from "../../src/acp/types";

describe("permission_dismissed", () => {
	test("removes a stale approval from state", () => {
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
					options: [{ optionId: "allow_once", name: "Allow once", kind: "allow_once" }],
				},
			},
		});
		expect(Object.keys(state.pendingApprovals).length).toBe(1);
		const requestId = Object.keys(state.pendingApprovals)[0] as string;
		state = reduceGuiState(state, { type: "permission_dismissed", requestId });
		expect(state.pendingApprovals[requestId]).toBeUndefined();
	});

	test("is idempotent for unknown requestId", () => {
		const state = reduceGuiState(initialGuiState, {
			type: "permission_dismissed",
			requestId: "nonexistent",
		});
		expect(Object.keys(state.pendingApprovals).length).toBe(0);
	});
});
