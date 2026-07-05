import { describe, expect, test } from "bun:test";
import { reduceGuiState } from "../../src/acp/reducer";
import { initialGuiState } from "../../src/acp/types";

function withSession() {
	const state = reduceGuiState(initialGuiState, { type: "workspace_registered", workspaceId: "w1", cwd: "/repo" });
	return reduceGuiState(state, {
		type: "session_registered",
		workspaceId: "w1",
		sessionId: "s1",
		cwd: "/repo",
		source: "new",
	});
}

function update(update: Record<string, unknown>) {
	return {
		type: "acp_frame" as const,
		workspaceId: "w1",
		frame: { jsonrpc: "2.0" as const, method: "session/update", params: { sessionId: "s1", update } },
	};
}

describe("remaining ACP session updates", () => {
	test("session_info_update updates title and updatedAt", () => {
		const state = reduceGuiState(
			withSession(),
			update({ sessionUpdate: "session_info_update", title: "Real title", updatedAt: "2026-07-04T00:00:00Z" }),
		);
		expect(state.sessions.s1.title).toBe("Real title");
		expect(state.sessions.s1.updatedAt).toBe("2026-07-04T00:00:00Z");
	});

	test("usage_update stores valid usage", () => {
		const state = reduceGuiState(
			withSession(),
			update({ sessionUpdate: "usage_update", size: 100, used: 40, cost: { amount: 1.25, currency: "USD" } }),
		);
		expect(state.sessions.s1.usage).toEqual({ size: 100, used: 40, cost: { amount: 1.25, currency: "USD" } });
	});

	test("plan replaces entries", () => {
		const state = reduceGuiState(
			withSession(),
			update({ sessionUpdate: "plan", entries: [{ content: "ship", priority: "high", status: "pending" }] }),
		);
		expect(state.sessions.s1.plan).toEqual({ entries: [{ content: "ship", priority: "high", status: "pending" }] });
	});

	test("current_mode_update and available_commands_update store session metadata", () => {
		let state = reduceGuiState(
			withSession(),
			update({ sessionUpdate: "current_mode_update", currentModeId: "plan" }),
		);
		state = reduceGuiState(
			state,
			update({
				sessionUpdate: "available_commands_update",
				availableCommands: [{ name: "/model", description: "Switch model", input: { hint: "name" } }],
			}),
		);
		expect(state.sessions.s1.currentModeId).toBe("plan");
		expect(state.sessions.s1.availableCommands).toEqual([
			{ name: "/model", description: "Switch model", input: { hint: "name" } },
		]);
	});

	test("usage_update rejects invalid payloads and preserves previous usage", () => {
		let state = reduceGuiState(
			withSession(),
			update({ sessionUpdate: "usage_update", size: 100, used: 40, cost: { amount: 1.25, currency: "USD" } }),
		);
		state = reduceGuiState(state, update({ sessionUpdate: "usage_update", size: "big", used: 50 }));
		expect(state.sessions.s1.usage).toEqual({ size: 100, used: 40, cost: { amount: 1.25, currency: "USD" } });
		state = reduceGuiState(state, update({ sessionUpdate: "usage_update", size: 100 }));
		expect(state.sessions.s1.usage).toEqual({ size: 100, used: 40, cost: { amount: 1.25, currency: "USD" } });
	});
});
