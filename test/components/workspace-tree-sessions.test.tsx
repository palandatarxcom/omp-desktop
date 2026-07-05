import { describe, expect, test } from "bun:test";
import { reduceGuiState } from "../../src/acp/reducer";
import { initialGuiState } from "../../src/acp/types";
import { buildWorkspaceSessionRows } from "../../src/components/layout/WorkspaceTree";

describe("WorkspaceTree session rows", () => {
	test("merges loaded and listed sessions without duplicates", () => {
		let state = reduceGuiState(initialGuiState, { type: "workspace_registered", workspaceId: "w1", cwd: "/repo" });
		state = reduceGuiState(state, { type: "session_registered", workspaceId: "w1", sessionId: "s1", cwd: "/repo", source: "new" });
		state = reduceGuiState(state, {
			type: "sessions_listed",
			workspaceId: "w1",
			sessions: [
				{ sessionId: "s1", cwd: "/repo", title: "Listed duplicate" },
				{ sessionId: "s2", cwd: "/repo", title: "Listed only" },
			],
		});
		expect(buildWorkspaceSessionRows(state, "w1")).toEqual([
			{ sessionId: "s1", title: "s1", status: "idle", loaded: true, updatedAt: undefined },
			{ sessionId: "s2", title: "Listed only", status: "listed", loaded: false, updatedAt: undefined },
		]);
	});
	test("uses workspaceId ownership instead of cwd", () => {
		let state = reduceGuiState(initialGuiState, { type: "workspace_registered", workspaceId: "w1", cwd: "/repo" });
		state = reduceGuiState(state, { type: "workspace_registered", workspaceId: "w2", cwd: "/repo" });
		state = reduceGuiState(state, { type: "session_registered", workspaceId: "w1", sessionId: "s1", cwd: "/repo", source: "new" });
		expect(buildWorkspaceSessionRows(state, "w2")).toEqual([]);
	});
});
