import { describe, expect, test } from "bun:test";
import { reduceGuiState } from "../../src/acp/reducer";
import { initialGuiState } from "../../src/acp/types";

function withWorkspace() {
	return reduceGuiState(initialGuiState, { type: "workspace_registered", workspaceId: "w1", cwd: "/repo" });
}

function openTabs(...paths: string[]) {
	let state = withWorkspace();
	for (const path of paths) {
		state = reduceGuiState(state, { type: "editor_tab_opened", workspaceId: "w1", path });
	}
	return state;
}

describe("editor tab lifecycle — whitebox edge cases", () => {
	test("close dirty tab clears only that path's markers", () => {
		let state = openTabs("a.ts", "b.ts");
		state = reduceGuiState(state, {
			type: "editor_buffer_marked_dirty",
			workspaceId: "w1",
			path: "a.ts",
			dirty: true,
		});
		state = reduceGuiState(state, {
			type: "editor_buffer_marked_dirty",
			workspaceId: "w1",
			path: "b.ts",
			dirty: true,
		});
		state = reduceGuiState(state, { type: "editor_tab_closed", workspaceId: "w1", path: "a.ts" });
		expect(state.editor.dirtyPathsByWorkspace.w1).toEqual(["b.ts"]);
		expect(state.editor.openPathsByWorkspace.w1).toEqual(["b.ts"]);
	});

	test("close last tab clears selection and paths", () => {
		let state = openTabs("a.ts");
		state = reduceGuiState(state, { type: "editor_tab_closed", workspaceId: "w1", path: "a.ts" });
		expect(state.editor.openPathsByWorkspace.w1).toEqual([]);
		expect(state.editor.selectedPathByWorkspace.w1).toBeNull();
	});

	test("re-opening existing tab does not reorder", () => {
		let state = openTabs("a.ts", "b.ts", "c.ts");
		state = reduceGuiState(state, { type: "editor_tab_opened", workspaceId: "w1", path: "a.ts" });
		expect(state.editor.openPathsByWorkspace.w1).toEqual(["a.ts", "b.ts", "c.ts"]);
		expect(state.editor.selectedPathByWorkspace.w1).toBe("a.ts");
	});

	test("changedOnDisk toggle true then false clears marker", () => {
		let state = openTabs("a.ts");
		state = reduceGuiState(state, {
			type: "editor_file_changed_on_disk",
			workspaceId: "w1",
			path: "a.ts",
			changed: true,
		});
		expect(state.editor.changedOnDiskPathsByWorkspace.w1).toEqual(["a.ts"]);
		state = reduceGuiState(state, {
			type: "editor_file_changed_on_disk",
			workspaceId: "w1",
			path: "a.ts",
			changed: false,
		});
		expect(state.editor.changedOnDiskPathsByWorkspace.w1).toEqual([]);
	});

	test("close non-selected tab keeps selection unchanged", () => {
		let state = openTabs("a.ts", "b.ts", "c.ts");
		state = reduceGuiState(state, { type: "editor_tab_selected", workspaceId: "w1", path: "b.ts" });
		state = reduceGuiState(state, { type: "editor_tab_closed", workspaceId: "w1", path: "a.ts" });
		expect(state.editor.selectedPathByWorkspace.w1).toBe("b.ts");
		// Selecting b bumps recency but does NOT reorder openPaths; closing a leaves [b, c].
		expect(state.editor.openPathsByWorkspace.w1).toEqual(["b.ts", "c.ts"]);
		// Recency reflects the select: a was MRU before close, then b became most recent.
		expect(state.editor.recentPathsByWorkspace.w1).toEqual(["c.ts", "b.ts"]);
	});

	test("panel toggle preserves tabs and selection", () => {
		let state = openTabs("a.ts", "b.ts");
		state = reduceGuiState(state, { type: "editor_panel_toggled" });
		expect(state.editor.open).toBe(false);
		expect(state.editor.openPathsByWorkspace.w1).toEqual(["a.ts", "b.ts"]);
		expect(state.editor.selectedPathByWorkspace.w1).toBe("b.ts");
	});

	test("visibility_set explicit true and false", () => {
		let state = openTabs("a.ts");
		state = reduceGuiState(state, { type: "editor_panel_visibility_set", open: false });
		expect(state.editor.open).toBe(false);
		state = reduceGuiState(state, { type: "editor_panel_visibility_set", open: true });
		expect(state.editor.open).toBe(true);
	});

	test("expanded_toggled flips expanded flag", () => {
		const state = openTabs("a.ts");
		expect(state.editor.expanded).toBe(false);
		const expanded = reduceGuiState(state, { type: "editor_panel_expanded_toggled" });
		expect(expanded.editor.expanded).toBe(true);
		const collapsed = reduceGuiState(expanded, { type: "editor_panel_expanded_toggled" });
		expect(collapsed.editor.expanded).toBe(false);
	});

	test("resized sets sizePx", () => {
		const state = openTabs("a.ts");
		const resized = reduceGuiState(state, { type: "editor_panel_resized", sizePx: 500 });
		expect(resized.editor.sizePx).toBe(500);
	});

	test("files tree toggle deduplicates", () => {
		let state = withWorkspace();
		state = reduceGuiState(state, { type: "files_tree_toggle_expanded", workspaceId: "w1", path: "src" });
		expect(state.files.expandedPathsByWorkspace.w1).toEqual(["src"]);
		state = reduceGuiState(state, { type: "files_tree_toggle_expanded", workspaceId: "w1", path: "src" });
		expect(state.files.expandedPathsByWorkspace.w1).toEqual([]);
	});

	test("files_tree_expanded_set deduplicates paths", () => {
		const state = withWorkspace();
		const result = reduceGuiState(state, {
			type: "files_tree_expanded_set",
			workspaceId: "w1",
			paths: ["src", "src", "lib"],
		});
		expect(result.files.expandedPathsByWorkspace.w1).toEqual(["src", "lib"]);
	});

	test("tab order preserved across open/select/close cycles", () => {
		let state = openTabs("a.ts", "b.ts", "c.ts");
		// Select c, then re-open a — visual order must stay [a, b, c]
		state = reduceGuiState(state, { type: "editor_tab_selected", workspaceId: "w1", path: "c.ts" });
		state = reduceGuiState(state, { type: "editor_tab_opened", workspaceId: "w1", path: "a.ts" });
		expect(state.editor.openPathsByWorkspace.w1).toEqual(["a.ts", "b.ts", "c.ts"]);
		// Close b, then re-open — b appends at end of the visible strip
		state = reduceGuiState(state, { type: "editor_tab_closed", workspaceId: "w1", path: "b.ts" });
		state = reduceGuiState(state, { type: "editor_tab_opened", workspaceId: "w1", path: "b.ts" });
		expect(state.editor.openPathsByWorkspace.w1).toEqual(["a.ts", "c.ts", "b.ts"]);
	});
	test("opening 21st tab evicts least-recently-used clean tab", () => {
		const paths = Array.from({ length: 20 }, (_, i) => `f${i}.ts`);
		let state = openTabs(...paths);
		expect(state.editor.openPathsByWorkspace.w1.length).toBe(20);
		// Open one more — cap is 20, LRU (f0.ts) should be evicted, new tab selected.
		state = reduceGuiState(state, { type: "editor_tab_opened", workspaceId: "w1", path: "new.ts" });
		expect(state.editor.openPathsByWorkspace.w1.length).toBe(20);
		expect(state.editor.openPathsByWorkspace.w1).not.toContain("f0.ts");
		expect(state.editor.openPathsByWorkspace.w1).toContain("new.ts");
		expect(state.editor.selectedPathByWorkspace.w1).toBe("new.ts");
	});

	test("dirty tabs are never evicted by the cap", () => {
		const paths = Array.from({ length: 20 }, (_, i) => `f${i}.ts`);
		let state = openTabs(...paths);
		// Mark the LRU tab (f0.ts) dirty — it must not be evicted.
		state = reduceGuiState(state, {
			type: "editor_buffer_marked_dirty",
			workspaceId: "w1",
			path: "f0.ts",
			dirty: true,
		});
		// Open one more — all other tabs are clean; f1.ts is the first clean LRU.
		state = reduceGuiState(state, { type: "editor_tab_opened", workspaceId: "w1", path: "new.ts" });
		expect(state.editor.openPathsByWorkspace.w1).toContain("f0.ts");
		expect(state.editor.openPathsByWorkspace.w1).not.toContain("f1.ts");
		expect(state.editor.openPathsByWorkspace.w1).toContain("new.ts");
	});

	test("all-dirty overflow is blocked at the cap", () => {
		const paths = Array.from({ length: 20 }, (_, i) => `f${i}.ts`);
		let state = openTabs(...paths);
		for (const p of paths) {
			state = reduceGuiState(state, {
				type: "editor_buffer_marked_dirty",
				workspaceId: "w1",
				path: p,
				dirty: true,
			});
		}
		// Every tab dirty — the 21st open is rejected and a user-visible reason is recorded.
		state = reduceGuiState(state, { type: "editor_tab_opened", workspaceId: "w1", path: "new.ts" });
		expect(state.editor.openPathsByWorkspace.w1.length).toBe(20);
		expect(state.editor.openPathsByWorkspace.w1).not.toContain("new.ts");
		expect(state.editor.lastOpenRejection?.path).toBe("new.ts");
		expect(state.editor.lastOpenRejection?.reason).toContain("unsaved");
	});

	test("selecting a tab bumps recency without reordering the strip", () => {
		let state = openTabs("a.ts", "b.ts", "c.ts");
		state = reduceGuiState(state, { type: "editor_tab_selected", workspaceId: "w1", path: "a.ts" });
		// Visual order is stable.
		expect(state.editor.openPathsByWorkspace.w1).toEqual(["a.ts", "b.ts", "c.ts"]);
		// Recency is bumped: a becomes most-recently-used.
		expect(state.editor.recentPathsByWorkspace.w1).toEqual(["b.ts", "c.ts", "a.ts"]);
		expect(state.editor.selectedPathByWorkspace.w1).toBe("a.ts");
	});

	test("LRU eviction uses MRU order after selects", () => {
		// Open 20, select the first one (making it MRU), then open 21st — f1 should evict, not f0.
		const paths = Array.from({ length: 20 }, (_, i) => `f${i}.ts`);
		let state = openTabs(...paths);
		state = reduceGuiState(state, { type: "editor_tab_selected", workspaceId: "w1", path: "f0.ts" });
		// After select: [f1..f19, f0]
		state = reduceGuiState(state, { type: "editor_tab_opened", workspaceId: "w1", path: "new.ts" });
		expect(state.editor.openPathsByWorkspace.w1).not.toContain("f1.ts");
		expect(state.editor.openPathsByWorkspace.w1).toContain("f0.ts");
	});
});
