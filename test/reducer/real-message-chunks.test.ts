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

function chunk(update: Record<string, unknown>) {
	return {
		type: "acp_frame" as const,
		workspaceId: "w1",
		frame: { jsonrpc: "2.0" as const, method: "session/update", params: { sessionId: "s1", update } },
	};
}

describe("real ACP message chunks", () => {
	test("agent_message_chunk appends by messageId", () => {
		let state = withSession();
		state = reduceGuiState(
			state,
			chunk({ sessionUpdate: "agent_message_chunk", messageId: "m1", content: { type: "text", text: "Hello" } }),
		);
		state = reduceGuiState(
			state,
			chunk({ sessionUpdate: "agent_message_chunk", messageId: "m1", content: { type: "text", text: " world" } }),
		);
		expect(state.sessions.s1.messages).toMatchObject([
			{ id: "m1", role: "assistant", text: "Hello world", streaming: true },
		]);
	});

	test("agent_thought_chunk and answer text merge into the same message", () => {
		let state = withSession();
		state = reduceGuiState(
			state,
			chunk({ sessionUpdate: "agent_thought_chunk", messageId: "m1", content: { type: "text", text: "Thinking" } }),
		);
		state = reduceGuiState(
			state,
			chunk({ sessionUpdate: "agent_message_chunk", messageId: "m1", content: { type: "text", text: "Answer" } }),
		);
		expect(state.sessions.s1.messages).toMatchObject([
			{ id: "m1", role: "assistant", text: "Answer", thought: "Thinking", streaming: true },
		]);
	});

	test("chunks merge by id even when not last", () => {
		let state = withSession();
		state = reduceGuiState(
			state,
			chunk({ sessionUpdate: "agent_message_chunk", messageId: "m1", content: { type: "text", text: "A" } }),
		);
		state = reduceGuiState(
			state,
			chunk({ sessionUpdate: "agent_message_chunk", messageId: "m2", content: { type: "text", text: "B" } }),
		);
		state = reduceGuiState(
			state,
			chunk({ sessionUpdate: "agent_message_chunk", messageId: "m1", content: { type: "text", text: "A2" } }),
		);
		expect(state.sessions.s1.messages.map(message => message.text)).toEqual(["AA2", "B"]);
	});

	test("user_message_chunk creates replayed non-streaming user message", () => {
		const state = reduceGuiState(
			withSession(),
			chunk({
				sessionUpdate: "user_message_chunk",
				messageId: "u1",
				content: { type: "text", text: "Previous prompt" },
			}),
		);
		expect(state.sessions.s1.messages).toMatchObject([
			{ id: "u1", role: "user", text: "Previous prompt", streaming: false, replayed: true },
		]);
	});

	test("prompt_completed finalizes all streaming messages", () => {
		let state = withSession();
		state = reduceGuiState(
			state,
			chunk({ sessionUpdate: "agent_message_chunk", messageId: "m1", content: { type: "text", text: "A" } }),
		);
		state = reduceGuiState(
			state,
			chunk({ sessionUpdate: "agent_message_chunk", messageId: "m2", content: { type: "text", text: "B" } }),
		);
		state = reduceGuiState(state, {
			type: "prompt_completed",
			sessionId: "s1",
			stopReason: "end_turn",
			usage: { size: 100, used: 25 },
		});
		expect(state.sessions.s1.messages.every(message => !message.streaming)).toBe(true);
		expect(state.sessions.s1.status).toBe("idle");
		expect(state.sessions.s1.usage).toEqual({ size: 100, used: 25 });
	});

	test("cancelled prompt completion unblocks the session for new prompts", () => {
		let state = withSession();
		state = reduceGuiState(
			state,
			chunk({ sessionUpdate: "agent_message_chunk", messageId: "m1", content: { type: "text", text: "A" } }),
		);
		// turn_cancelled sets the transient cancelling window (readOnly: true)
		state = reduceGuiState(state, { type: "turn_cancelled", sessionId: "s1" });
		expect(state.sessions.s1.status).toBe("cancelling");
		expect(state.sessions.s1.readOnly).toBe(true);
		// prompt_completed with cancelled stopReason clears readOnly so the session is usable again
		state = reduceGuiState(state, { type: "prompt_completed", sessionId: "s1", stopReason: "cancelled" });
		expect(state.sessions.s1.status).toBe("idle");
		expect(state.sessions.s1.readOnly).toBe(false);
		expect(state.sessions.s1.messages[0].streaming).toBe(false);
	});

	test("late message chunks after turn_cancelled are suppressed but kept in rawFrames", () => {
		let state = withSession();
		state = reduceGuiState(
			state,
			chunk({ sessionUpdate: "agent_message_chunk", messageId: "m1", content: { type: "text", text: "partial" } }),
		);
		state = reduceGuiState(state, { type: "turn_cancelled", sessionId: "s1" });
		const rawBefore = state.rawFrames.length;
		state = reduceGuiState(
			state,
			chunk({ sessionUpdate: "agent_message_chunk", messageId: "late", content: { type: "text", text: "late" } }),
		);
		expect(state.sessions.s1.messages.map(message => message.text)).toEqual(["partial"]);
		expect(state.rawFrames.length).toBe(rawBefore + 1);
	});

	test("prompt_failed exits streaming state and stores lastError", () => {
		let state = withSession();
		state = reduceGuiState(
			state,
			chunk({ sessionUpdate: "agent_message_chunk", messageId: "m1", content: { type: "text", text: "A" } }),
		);
		state = reduceGuiState(state, { type: "prompt_failed", sessionId: "s1", message: "boom" });
		expect(state.sessions.s1.status).toBe("error");
		expect(state.sessions.s1.lastError).toBe("boom");
		expect(state.sessions.s1.messages.every(message => !message.streaming)).toBe(true);
	});

	test("missing messageId creates a stable local id", () => {
		const state = reduceGuiState(
			withSession(),
			chunk({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "No id" } }),
		);
		expect(state.sessions.s1.messages[0]).toMatchObject({ id: "msg-s1-1", text: "No id" });
	});

	test("resource_link content uses title, name, then uri", () => {
		let state = withSession();
		state = reduceGuiState(
			state,
			chunk({
				sessionUpdate: "agent_message_chunk",
				messageId: "m1",
				content: { type: "resource_link", uri: "u1", title: "Title" },
			}),
		);
		state = reduceGuiState(
			state,
			chunk({
				sessionUpdate: "agent_message_chunk",
				messageId: "m2",
				content: { type: "resource_link", uri: "u2", name: "Name" },
			}),
		);
		state = reduceGuiState(
			state,
			chunk({
				sessionUpdate: "agent_message_chunk",
				messageId: "m3",
				content: { type: "resource_link", uri: "u3" },
			}),
		);
		expect(state.sessions.s1.messages.map(message => message.text)).toEqual(["Title", "Name", "u3"]);
	});
});
