import { describe, expect, test } from "bun:test";
import { reduceGuiState } from "../../src/acp/reducer";
import { initialGuiState } from "../../src/acp/types";
import { buildWorkspaceSessionRows, createWorkspaceId } from "../../src/components/layout/WorkspaceTree";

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

describe("createWorkspaceId case-insensitive dedup (R7)", () => {
	test("lowercases cwd so ~/Foo and ~/foo map to one workspace id", () => {
		expect(createWorkspaceId("~/Foo")).toBe(createWorkspaceId("~/foo"));
		expect(createWorkspaceId("~/Foo")).toBe("workspace:~/foo");
	});

	test("openWorkspace short-circuit: re-opening same cwd with different case selects, not re-registers", () => {
		// Simulate openWorkspace's dedup path: the second open of ~/foo (same dir
		// as ~/Foo on a case-insensitive fs) computes the same existingId and so
		// dispatches workspace_selected instead of workspace_registered.
		const fooId = createWorkspaceId("~/Foo");
		let state = reduceGuiState(initialGuiState, {
			type: "workspace_registered",
			workspaceId: fooId,
			cwd: "~/Foo",
		});
		// First registration succeeded.
		expect(state.workspaces[fooId]).toBeDefined();
		expect(Object.keys(state.workspaces)).toHaveLength(1);

		// Second open with different case resolves to the same id; the component
		// would dispatch workspace_selected here. Apply that action and confirm no
		// duplicate workspace is created and the display cwd is untouched.
		state = reduceGuiState(state, { type: "workspace_selected", workspaceId: fooId });
		expect(Object.keys(state.workspaces)).toHaveLength(1);
		expect(state.activeWorkspaceId).toBe(fooId);
		// Display cwd stays the original mixed-case value from first registration.
		expect(state.workspaces[fooId].cwd).toBe("~/Foo");
	});

	test("genuinely different cwds still produce distinct workspace ids", () => {
		expect(createWorkspaceId("~/Foo")).not.toBe(createWorkspaceId("~/Bar"));
		expect(createWorkspaceId("~/Foo")).not.toBe(createWorkspaceId("~/Foo/sub"));
});
});

describe("createWorkspaceId canonicalization (W12)", () => {
	test("strips trailing slashes so ~/Foo/ and ~/foo map to one workspace id", () => {
		expect(createWorkspaceId("~/Foo/")).toBe(createWorkspaceId("~/foo"));
		expect(createWorkspaceId("~/Foo/")).toBe("workspace:~/foo");
	});

	test("NFC-normalizes Unicode so equivalent code-point sequences collapse", () => {
		// U+00E9 (single code point) and U+0065 U+0301 (decomposed) are
		// canonically equivalent under NFC.
		expect(createWorkspaceId("caf\u00E9")).toBe(createWorkspaceId("cafe\u0301"));
		expect(createWorkspaceId("caf\u00E9")).toBe("workspace:caf\u00E9");
	});
});
