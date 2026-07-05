import { describe, expect, test } from "bun:test";
import { reduceGuiState } from "../../src/acp/reducer";
import { type GuiState, initialGuiState } from "../../src/acp/types";

function withSession(): GuiState {
	const state = reduceGuiState(initialGuiState, { type: "workspace_registered", workspaceId: "w1", cwd: "/repo" });
	return reduceGuiState(state, {
		type: "session_registered",
		workspaceId: "w1",
		sessionId: "s1",
		cwd: "/repo",
		source: "new",
	});
}

describe("assistant message streaming reducer (legacy compatibility)", () => {
	test("obsolete string discriminator is ignored", () => {
		let state = withSession();
		state = reduceGuiState(state, {
			type: "acp_frame",
			workspaceId: "w1",
			frame: {
				jsonrpc: "2.0",
				method: "session/update",
				params: { sessionId: "s1", update: { sessionUpdate: "string", text: "old" } },
			},
		});
		expect(state.sessions.s1.messages).toEqual([]);
	});

	test("obsolete reasoning discriminator is ignored", () => {
		let state = withSession();
		state = reduceGuiState(state, {
			type: "acp_frame",
			workspaceId: "w1",
			frame: {
				jsonrpc: "2.0",
				method: "session/update",
				params: { sessionId: "s1", update: { sessionUpdate: "reasoning", text: "old" } },
			},
		});
		expect(state.sessions.s1.messages).toEqual([]);
	});
});
