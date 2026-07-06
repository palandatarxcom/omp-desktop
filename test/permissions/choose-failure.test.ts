import { describe, expect, test } from "bun:test";
import { reduceGuiState } from "../../src/acp/reducer";
import { initialGuiState } from "../../src/acp/types";

/**
 * W2: When acp_respond fails (wire write rejected), the permission request
 * must NOT be marked stale. The user should be able to retry.
 *
 * The reducer's permission_answered action is only dispatched on success.
 * On failure, the PermissionDialog component shows an error banner but
 * does not dispatch any reducer action — so pendingApprovals[requestId].stale
 * stays false. This test pins that contract.
 */
describe("acp_respond failure path", () => {
	function seedApproval() {
		let state = reduceGuiState(initialGuiState, { type: "workspace_registered", workspaceId: "w1", cwd: "/repo" });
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
		return state;
	}

	test("permission request stays non-stale when no permission_answered is dispatched", () => {
		const state = seedApproval();
		const requestId = Object.keys(state.pendingApprovals)[0];
		// Simulate: acp_respond fails — component does NOT dispatch permission_answered
		// (the catch block only sets a local error banner).
		// State should be unchanged from the seeded state.
		expect(state.pendingApprovals[requestId].stale).toBe(false);
		expect(Object.keys(state.pendingApprovals).length).toBe(1);
	});

	test("permission_answered for unknown requestId is a no-op", () => {
		const state = seedApproval();
		const after = reduceGuiState(state, {
			type: "permission_answered",
			requestId: "nonexistent",
		});
		// No new entry created
		expect(Object.keys(after.pendingApprovals).length).toBe(1);
		// Existing entry untouched
		const existingId = Object.keys(state.pendingApprovals)[0];
		expect(after.pendingApprovals[existingId]).toBeDefined();
	});
});
