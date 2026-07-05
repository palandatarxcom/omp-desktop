import { describe, expect, test } from "bun:test";
import { reduceGuiState } from "../../src/acp/reducer";
import { type GuiState, initialGuiState } from "../../src/acp/types";

function withSession(overrides: Partial<GuiState["sessions"][string]> = {}): GuiState {
	return {
		...initialGuiState,
		workspaces: { w1: { id: "w1", cwd: "/repo", backendStatus: "ready" } },
		sessions: {
			s1: {
				id: "s1",
				workspaceId: "w1",
				cwd: "/repo",
				status: "idle",
				readOnly: false,
				modes: [],
				configOptions: {},
				messages: [],
				messageCounter: 0,
				toolCalls: {},
				...overrides,
			},
		},
	};
}

function toolCallFrame(sessionId: string, update: Record<string, unknown>) {
	return {
		type: "acp_frame" as const,
		workspaceId: "w1",
		frame: {
			jsonrpc: "2.0" as const,
			method: "session/update",
			params: { sessionId, update },
		},
	};
}

describe("tool-call lifecycle reducer", () => {
	test("start arguments progress result collapses to one completed tool call", () => {
		let state = withSession();
		state = reduceGuiState(
			state,
			toolCallFrame("s1", {
				sessionUpdate: "tool_call",
				toolCallId: "tc1",
				title: "bash",
				kind: "execute",
				status: "pending",
				rawInput: { command: "make" },
			}),
		);
		state = reduceGuiState(
			state,
			toolCallFrame("s1", {
				sessionUpdate: "tool_call_update",
				toolCallId: "tc1",
				status: "in_progress",
				rawOutput: { progress: "compiling" },
			}),
		);
		state = reduceGuiState(
			state,
			toolCallFrame("s1", {
				sessionUpdate: "tool_call_update",
				toolCallId: "tc1",
				status: "completed",
				rawOutput: { stdout: "done" },
			}),
		);
		const tools = state.sessions.s1.toolCalls;
		expect(Object.keys(tools)).toEqual(["tc1"]);
		expect(tools.tc1.status).toBe("completed");
		expect(tools.tc1.rawInput).toEqual({ command: "make" });
		expect(tools.tc1.rawOutput).toEqual({ stdout: "done" });
	});

	test("failed result surfaces stderr and exit code without dropping start args", () => {
		let state = withSession();
		state = reduceGuiState(
			state,
			toolCallFrame("s1", {
				sessionUpdate: "tool_call",
				toolCallId: "tc1",
				title: "bash",
				status: "pending",
				rawInput: { command: "make" },
			}),
		);
		state = reduceGuiState(
			state,
			toolCallFrame("s1", {
				sessionUpdate: "tool_call_update",
				toolCallId: "tc1",
				status: "failed",
				rawOutput: { exitCode: 2, stderr: "no rule" },
			}),
		);
		const tool = state.sessions.s1.toolCalls.tc1;
		expect(tool.status).toBe("failed");
		expect(tool.rawOutput).toEqual({ exitCode: 2, stderr: "no rule" });
		expect(tool.rawInput).toEqual({ command: "make" });
	});

	test("same toolCallId start updates existing card and different toolCallId creates another", () => {
		let state = withSession();
		state = reduceGuiState(
			state,
			toolCallFrame("s1", { sessionUpdate: "tool_call", toolCallId: "tc1", title: "Read", status: "pending" }),
		);
		state = reduceGuiState(
			state,
			toolCallFrame("s1", { sessionUpdate: "tool_call", toolCallId: "tc2", title: "Write", status: "pending" }),
		);
		state = reduceGuiState(
			state,
			toolCallFrame("s1", { sessionUpdate: "tool_call", toolCallId: "tc1", title: "Read v2", status: "pending" }),
		);
		const tools = state.sessions.s1.toolCalls;
		expect(Object.keys(tools).sort()).toEqual(["tc1", "tc2"]);
		expect(tools.tc1.title).toBe("Read v2");
	});

	test("update for unknown toolCallId is ignored", () => {
		let state = withSession();
		state = reduceGuiState(
			state,
			toolCallFrame("s1", {
				sessionUpdate: "tool_call_update",
				toolCallId: "ghost",
				status: "completed",
				rawOutput: "x",
			}),
		);
		expect(state.sessions.s1.toolCalls).toEqual({});
	});

	test("edit tool start preserves path through completion", () => {
		let state = withSession();
		state = reduceGuiState(
			state,
			toolCallFrame("s1", {
				sessionUpdate: "tool_call",
				toolCallId: "tc1",
				title: "edit",
				status: "pending",
				rawInput: { path: "a.ts" },
			}),
		);
		state = reduceGuiState(
			state,
			toolCallFrame("s1", {
				sessionUpdate: "tool_call_update",
				toolCallId: "tc1",
				status: "completed",
				rawOutput: { diff: "@@" },
			}),
		);
		const tool = state.sessions.s1.toolCalls.tc1;
		expect(tool.status).toBe("completed");
		expect(tool.rawInput).toEqual({ path: "a.ts" });
		expect(tool.rawOutput).toEqual({ diff: "@@" });
	});
});
