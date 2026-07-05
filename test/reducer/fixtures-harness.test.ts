import { describe, expect, test } from "bun:test";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { reduceGuiState } from "../../src/acp/reducer";
import { type AcpFrame, type GuiState, initialGuiState } from "../../src/acp/types";

const FIXTURES_DIR = join(import.meta.dir, "..", "fixtures");
const REQUIRED_CATEGORIES = [
	"bootstrap",
	"message-streaming",
	"thinking-updates",
	"tool-args-progress-result",
	"permission-request",
	"cancellation",
	"config-option-update",
	"duplicate-frames",
	"late-update-after-cancel",
	"child-restart",
];

function loadFixture(name: string): AcpFrame[] {
	const path = join(FIXTURES_DIR, `${name}.jsonl`);
	const text = require("node:fs").readFileSync(path, "utf8") as string;
	return text
		.split("\n")
		.map(line => line.trim())
		.filter(line => line.length > 0)
		.map(line => JSON.parse(line) as AcpFrame);
}

/** Reduce a fixture against a freshly registered workspace + seeded session s1. */
function reduceFixture(name: string): GuiState {
	const frames = loadFixture(name);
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
	for (const frame of frames) {
		state = reduceGuiState(state, { type: "acp_frame", workspaceId: "w1", frame });
	}
	return state;
}

function streamingMessages(state: GuiState) {
	return state.sessions.s1.messages.filter(m => m.streaming);
}

describe("fixtures harness", () => {
	test("fixture suite covers all required categories", () => {
		const present = new Set(readdirSync(FIXTURES_DIR).map(f => f.replace(/\.jsonl$/, "")));
		for (const category of REQUIRED_CATEGORIES) {
			expect(present.has(category)).toBe(true);
		}
	});

	test("every fixture reduces without throwing and yields some state", () => {
		for (const name of REQUIRED_CATEGORIES) {
			const state = reduceFixture(name);
			const hasSession = Object.keys(state.sessions).length > 0;
			const hasApproval = Object.keys(state.pendingApprovals).length > 0;
			const hasRawFrame = state.rawFrames.length > 0;
			expect(hasSession || hasApproval || hasRawFrame).toBe(true);
		}
	});

	test("late-update-after-cancel: messages reduce and finalize with prompt_completed", () => {
		const state = reduceFixture("late-update-after-cancel");
		const completed = reduceGuiState(state, { type: "prompt_completed", sessionId: "s1", stopReason: "end_turn" });
		expect(completed.sessions.s1.messages.length).toBeGreaterThanOrEqual(1);
		expect(streamingMessages(completed)).toHaveLength(0);
	});

	test("duplicate-frames: exactly 1 tool call for the duplicated toolCallId", () => {
		const state = reduceFixture("duplicate-frames");
		const toolIds = Object.keys(state.sessions.s1.toolCalls);
		expect(toolIds).toEqual(["tc1"]);
		expect(state.sessions.s1.toolCalls.tc1.title).toBe("read");
	});

	test("child-restart: sessions are marked readOnly", () => {
		// The fixture frames themselves don't dispatch child_restarted; this asserts the
		// fixture's permission request lands and the seeded session is present and mutable,
		// while a follow-on child_restarted marks it read-only.
		let state = reduceFixture("child-restart");
		expect(state.sessions.s1).toBeDefined();
		expect(state.sessions.s1.readOnly).toBe(false);
		state = reduceGuiState(state, { type: "child_restarted", workspaceId: "w1" });
		expect(state.sessions.s1.readOnly).toBe(true);
		expect(state.sessions.s1.status).toBe("error");
	});

	test("message-streaming: exactly 1 assistant message with concatenated text", () => {
		const seeded = reduceFixture("message-streaming");
		const state = reduceGuiState(seeded, { type: "prompt_completed", sessionId: "s1", stopReason: "end_turn" });
		const messages = state.sessions.s1.messages;
		expect(messages).toHaveLength(1);
		expect(messages[0].role).toBe("assistant");
		expect(messages[0].text).toBe("Hello world!");
		expect(messages[0].streaming).toBe(false);
	});

	test("thinking-updates: reasoning collapses into one message with thought + answer text", () => {
		const state = reduceFixture("thinking-updates");
		const messages = state.sessions.s1.messages;
		expect(messages).toHaveLength(1);
		expect(messages[0].thought).toBe("Considering the options");
		expect(messages[0].text).toBe("Here is my answer.");
	});

	test("tool-args-progress-result: one tool call progressing to completed", () => {
		const state = reduceFixture("tool-args-progress-result");
		const tools = state.sessions.s1.toolCalls;
		expect(Object.keys(tools)).toEqual(["tc1"]);
		expect(tools.tc1.status).toBe("completed");
		expect(tools.tc1.rawInput).toEqual({ command: "make" });
		expect(tools.tc1.rawOutput).toEqual({ stdout: "build successful", exitCode: 0 });
	});

	test("permission-request: one pending approval derived from real ACP wire shape", () => {
		const state = reduceFixture("permission-request");
		const approvals = Object.values(state.pendingApprovals);
		expect(approvals).toHaveLength(1);
		expect(approvals[0].frameId).toBe(10);
		expect(approvals[0].toolCallId).toBe("tc1");
		expect(approvals[0].risk).toBe("unknown");
		expect(approvals[0].intent).toBe("Run bash command");
		expect(approvals[0].arguments).toEqual({ command: "rm -rf /tmp/cache" });
		expect(approvals[0].affectedFiles).toEqual([{ path: "/tmp/cache", line: 1 }]);
	});

	test("cancellation: one completed assistant message, no streaming leftover", () => {
		const seeded = reduceFixture("cancellation");
		const state = reduceGuiState(seeded, { type: "prompt_completed", sessionId: "s1", stopReason: "end_turn" });
		const messages = state.sessions.s1.messages;
		expect(messages).toHaveLength(1);
		expect(messages[0].text).toBe("Working...");
		expect(messages[0].streaming).toBe(false);
		expect(streamingMessages(state)).toHaveLength(0);
	});

	test("config-option-update: last update wins per option id", () => {
		const state = reduceFixture("config-option-update");
		const opts = state.sessions.s1.configOptions;
		expect(Object.keys(opts).sort()).toEqual(["mode", "model"]);
		expect(opts.mode.currentValue).toBe("default");
		expect(opts.model.currentValue).toBe("gpt-5");
	});
	test("fixtures do not use obsolete string or reasoning sessionUpdate discriminators", () => {
		const { readFileSync } = require("node:fs");
		for (const file of readdirSync(FIXTURES_DIR).filter(name => name.endsWith(".jsonl"))) {
			const text = readFileSync(join(FIXTURES_DIR, file), "utf8") as string;
			expect(text).not.toContain('"sessionUpdate":"string"');
			expect(text).not.toContain('"sessionUpdate":"reasoning"');
		}
	});
});
