import { describe, expect, test } from "bun:test";
import { reduceGuiState } from "../../src/acp/reducer";
import { initialGuiState } from "../../src/acp/types";

function withWorkspace() {
	return reduceGuiState(initialGuiState, { type: "workspace_registered", workspaceId: "w1", cwd: "/repo" });
}

describe("editor state", () => {
	test("opening a new editor tab appends, selects, and opens the panel", () => {
		const state = reduceGuiState(withWorkspace(), {
			type: "editor_tab_opened",
			workspaceId: "w1",
			path: "src/acp/reducer.ts",
		});

		expect(state.editor.open).toBe(true);
		expect(state.editor.openPathsByWorkspace.w1).toEqual(["src/acp/reducer.ts"]);
		expect(state.editor.selectedPathByWorkspace.w1).toBe("src/acp/reducer.ts");
	});

	test("opening an existing editor tab selects without duplicate or reordering", () => {
		let state = withWorkspace();
		state = reduceGuiState(state, { type: "editor_tab_opened", workspaceId: "w1", path: "a.ts" });
		state = reduceGuiState(state, { type: "editor_tab_opened", workspaceId: "w1", path: "b.ts" });
		state = reduceGuiState(state, { type: "editor_tab_opened", workspaceId: "w1", path: "a.ts" });

		expect(state.editor.openPathsByWorkspace.w1).toEqual(["a.ts", "b.ts"]);
		expect(state.editor.selectedPathByWorkspace.w1).toBe("a.ts");
	});

	test("closing selected editor tab clears dirty and changed markers", () => {
		let state = withWorkspace();
		state = reduceGuiState(state, { type: "editor_tab_opened", workspaceId: "w1", path: "a.ts" });
		state = reduceGuiState(state, { type: "editor_tab_opened", workspaceId: "w1", path: "b.ts" });
		state = reduceGuiState(state, {
			type: "editor_buffer_marked_dirty",
			workspaceId: "w1",
			path: "a.ts",
			dirty: true,
		});
		state = reduceGuiState(state, {
			type: "editor_file_changed_on_disk",
			workspaceId: "w1",
			path: "a.ts",
			changed: true,
		});
		state = reduceGuiState(state, { type: "editor_tab_selected", workspaceId: "w1", path: "a.ts" });
		state = reduceGuiState(state, { type: "editor_tab_closed", workspaceId: "w1", path: "a.ts" });

		expect(state.editor.openPathsByWorkspace.w1).toEqual(["b.ts"]);
		expect(state.editor.selectedPathByWorkspace.w1).toBe("b.ts");
		expect(state.editor.dirtyPathsByWorkspace.w1).toEqual([]);
		expect(state.editor.changedOnDiskPathsByWorkspace.w1).toEqual([]);
	});

	test("editor panel toggle preserves tabs", () => {
		let state = withWorkspace();
		state = reduceGuiState(state, { type: "editor_tab_opened", workspaceId: "w1", path: "a.ts" });
		state = reduceGuiState(state, { type: "editor_panel_toggled" });

		expect(state.editor.open).toBe(false);
		expect(state.editor.openPathsByWorkspace.w1).toEqual(["a.ts"]);
	});
});

describe("file tree state", () => {
	test("expanded paths toggle without duplicates", () => {
		let state = withWorkspace();
		state = reduceGuiState(state, { type: "files_tree_toggle_expanded", workspaceId: "w1", path: "src" });
		state = reduceGuiState(state, { type: "files_tree_toggle_expanded", workspaceId: "w1", path: "src" });
		expect(state.files.expandedPathsByWorkspace.w1).toEqual([]);
	});
});

describe("terminal state", () => {
	test("terminal toggle preserves tabs", () => {
		let state = withWorkspace();
		state = reduceGuiState(state, { type: "terminal_tab_added", workspaceId: "w1", tabId: "tab-1", label: "zsh" });
		state = reduceGuiState(state, { type: "terminal_panel_toggled" });
		expect(state.terminal.open).toBe(false);
		expect(state.terminal.tabsByWorkspace.w1).toEqual([{ tabId: "tab-1", label: "zsh", status: "running" }]);
	});

	test("terminal exit keeps tab visible with exit code", () => {
		let state = withWorkspace();
		state = reduceGuiState(state, { type: "terminal_tab_added", workspaceId: "w1", tabId: "tab-1", label: "zsh" });
		state = reduceGuiState(state, {
			type: "terminal_tab_status",
			workspaceId: "w1",
			tabId: "tab-1",
			status: "exited",
			code: 0,
		});
		expect(state.terminal.tabsByWorkspace.w1).toEqual([{ tabId: "tab-1", label: "zsh", status: "exited", code: 0 }]);
	});
});
