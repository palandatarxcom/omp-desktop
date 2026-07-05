# Editor and Terminal Panels Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add the CodeMirror editor panel and xterm.js local PTY terminal panel described in `docs/superpowers/specs/2026-07-04-editor-and-terminal.md`.

**Architecture:** Keep ACP as the product boundary. `GuiState` owns only serializable editor/terminal shell state; component runtime contexts own CodeMirror views, xterm instances, and terminal output queues. Rust owns file revision checks and local PTY process lifecycle, including terminal cleanup inside `stop_workspace`.

**Tech Stack:** React 19, TypeScript, Bun tests, CodeMirror 6, xterm.js, Tauri 2, Rust 2024, `portable-pty`.

**Repository rule:** Do not commit unless Dr. Lin explicitly asks. Treat each task's final step as a checkpoint, not a git commit.

---

## Scope and sequencing

This feature spans three independent surfaces that must meet at typed boundaries:

1. **Serializable state + IPC contracts** — reducer state, backend events, IPC wrapper methods, file revision responses.
2. **Rust native services** — revision-aware file read/write and local PTY terminal registry.
3. **React UI/runtime** — shell split layout, file tree, CodeMirror editor runtime, xterm terminal runtime, and toolbar controls.

Implement in that order. Do not start broad UI work until reducer and IPC tests pass.

---

## File structure

### Create

- `src/components/editor/EditorPanel.tsx` — editor container, active workspace lookup, loading/saving orchestration.
- `src/components/editor/EditorTabStrip.tsx` — editor tabs with dirty and changed-on-disk markers.
- `src/components/editor/EditorToolbar.tsx` — save, expand, hide, and tab-close controls.
- `src/components/editor/CodeMirrorEditor.tsx` — owns one CodeMirror `EditorView` host.
- `src/components/editor/editor-runtime.tsx` — runtime-only editor context for buffers, revisions, pending loads, and save conflicts.
- `src/components/editor/extensions/flexokiTheme.ts` — local CodeMirror theme matching the prototype palette.
- `src/components/editor/extensions/languageByExtension.ts` — file extension to CodeMirror language extension mapping.
- `src/components/editor/extensions/saveKeymap.ts` — `Cmd/Ctrl+S` key binding.
- `src/components/files/FileTree.tsx` — lazy right-sidebar workspace file tree.
- `src/components/files/FileTreeNode.tsx` — single tree row.
- `src/components/terminal/TerminalTabStrip.tsx` — terminal tab list.
- `src/components/terminal/TerminalToolbar.tsx` — new tab, close current tab, expand, and close-all controls.
- `src/components/terminal/XtermView.tsx` — owns one xterm instance and fit addon.
- `src/components/terminal/terminal-runtime.tsx` — runtime-only terminal context for xterm refs and RAF output queues.
- `src-tauri/src/terminal.rs` — `TerminalRegistry`, PTY create/input/resize/close, output reader tasks.
- `test/reducer/editor-terminal-state.test.ts` — reducer tests for files/editor/terminal state.
- `test/ipc/editor-terminal-ipc.test.ts` — IPC wrapper tests.
- `test/store/backend-effects-terminal.test.tsx` — backend-effects routing tests for `terminal_output`.
- `test/editor/editor-runtime.test.tsx` — editor runtime behavior tests.
- `test/terminal/terminal-runtime.test.tsx` — terminal runtime output batching tests.

### Modify

- `package.json` — add CodeMirror and xterm dependencies.
- `src/acp/types.ts` — add `files`, `editor`, and `terminal` serializable state; remove top-level `terminalOpen`.
- `src/acp/reducer.ts` — add editor/file/terminal actions.
- `src/tauri/types.ts` — add backend terminal events, file read/write response types, and terminal request/response types.
- `src/tauri/ipc.ts` — add typed wrappers for file and terminal methods.
- `src/store/backend-effects.ts` — route `terminal_output` outside reducer; dispatch `terminal_exit` into reducer.
- `src/store/gui-store.tsx` — provide editor/terminal runtime providers above children.
- `src/components/layout/ShellLayout.tsx` — center workbench split layout.
- `src/components/layout/TopToolbar.tsx` — editor and terminal toggles.
- `src/components/files/FilePanel.tsx` — delegate to `FileTree` and open editor tabs.
- `src/components/terminal/TerminalPanel.tsx` — replace stub with terminal container.
- `src/styles/app.css` — split layout, editor, file tree, terminal styles.
- `src-tauri/Cargo.toml` — add `portable-pty` and any needed std-only feature support.
- `src-tauri/src/state.rs` — add terminal registry to `AppState`.
- `src-tauri/src/commands.rs` — add terminal commands, revision-aware file commands, and `stop_workspace` terminal cleanup.
- `src-tauri/src/lib.rs` — register `terminal_*` commands and `mod terminal`.
- `src-tauri/src/workspace.rs` — add revision hash computation and conflict-aware writes.
- `src-tauri/capabilities/default.json` — explicitly allow new commands for the main window.
- Existing reducer/IPC tests — update helpers for new `GuiState` defaults.

---

## Task 1: Add dependencies and verify install surface

**Files:**
- Modify: `package.json`
- Modify: `src-tauri/Cargo.toml`

- [ ] **Step 1: Add frontend dependencies**

Add these runtime dependencies to `package.json` under `dependencies`:

```json
"@codemirror/commands": "^6.10.0",
"@codemirror/lang-cpp": "^6.0.3",
"@codemirror/lang-css": "^6.3.1",
"@codemirror/lang-go": "^6.0.1",
"@codemirror/lang-html": "^6.4.11",
"@codemirror/lang-java": "^6.0.2",
"@codemirror/lang-javascript": "^6.2.4",
"@codemirror/lang-json": "^6.0.2",
"@codemirror/lang-markdown": "^6.3.4",
"@codemirror/lang-python": "^6.2.1",
"@codemirror/lang-rust": "^6.0.2",
"@codemirror/lang-sql": "^6.10.0",
"@codemirror/lang-vue": "^0.1.3",
"@codemirror/lang-yaml": "^6.1.3",
"@codemirror/language": "^6.11.3",
"@codemirror/language-data": "^6.5.1",
"@codemirror/legacy-modes": "^6.5.3",
"@codemirror/lint": "^6.9.2",
"@codemirror/search": "^6.5.11",
"@codemirror/state": "^6.5.2",
"@codemirror/view": "^6.39.4",
"@lezer/highlight": "^1.2.3",
"@xterm/addon-fit": "^0.10.0",
"@xterm/addon-web-links": "^0.11.0",
"@xterm/xterm": "^5.5.0"
```

`@codemirror/legacy-modes` provides shell (`.sh`/`.bash`/`.zsh`/`.fish`) and R (`.r`/`.rmd`) highlighting via `StreamLanguage.define()`. No native CM6 package named `@codemirror/lang-shell` or `@codemirror/lang-r` exists on npm. `@codemirror/lang-css` handles plain CSS; SCSS/SASS support can be added later via `@codemirror/lang-sass` if needed — it is not in the current dependency set.

- [ ] **Step 2: Add Rust PTY dependency**

Add to `src-tauri/Cargo.toml`:

```toml
portable-pty = "0.8"
sha2 = "0.10"
hex = "0.4"
```

`sha2` and `hex` support deterministic file revision tokens.

- [ ] **Step 3: Install dependencies**

Run:

```bash
bun install
```

Expected: `bun.lock` updates and command exits 0.

- [ ] **Step 4: Verify dependency graph**

Run:

```bash
bun run check:types
```

Expected: existing type errors only if the repo already had them before this task. If new dependency import errors appear, fix dependency names before continuing.

- [ ] **Step 5: Checkpoint**

Record changed files in the task result:

```text
package.json
bun.lock
src-tauri/Cargo.toml
```

Do not commit unless Dr. Lin asks.

---

## Task 2: Extend serializable GuiState and reducer behavior

**Files:**
- Modify: `src/acp/types.ts`
- Modify: `src/acp/reducer.ts`
- Create: `test/reducer/editor-terminal-state.test.ts`
- Modify: existing `test/reducer/*.test.ts` helpers only if type defaults fail

- [ ] **Step 1: Write failing reducer tests**

Create `test/reducer/editor-terminal-state.test.ts`:

```ts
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
		state = reduceGuiState(state, { type: "editor_buffer_marked_dirty", workspaceId: "w1", path: "a.ts", dirty: true });
		state = reduceGuiState(state, { type: "editor_file_changed_on_disk", workspaceId: "w1", path: "a.ts", changed: true });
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
		state = reduceGuiState(state, { type: "terminal_tab_status", workspaceId: "w1", tabId: "tab-1", status: "exited", code: 0 });
		expect(state.terminal.tabsByWorkspace.w1).toEqual([{ tabId: "tab-1", label: "zsh", status: "exited", code: 0 }]);
	});
});
```

- [ ] **Step 2: Run tests and verify failure**

Run:

```bash
bun test test/reducer/editor-terminal-state.test.ts
```

Expected: FAIL because `state.editor`, `state.files`, `state.terminal`, and new actions do not exist.

- [ ] **Step 3: Extend `src/acp/types.ts`**

Add these types above `GuiState`:

```ts
export type FilesState = {
	expandedPathsByWorkspace: Record<WorkspaceId, string[]>;
};

export type EditorState = {
	open: boolean;
	expanded: boolean;
	sizePx: number;
	openPathsByWorkspace: Record<WorkspaceId, string[]>;
	selectedPathByWorkspace: Record<WorkspaceId, string | null>;
	dirtyPathsByWorkspace: Record<WorkspaceId, string[]>;
	changedOnDiskPathsByWorkspace: Record<WorkspaceId, string[]>;
};

export type TerminalTabState = {
	tabId: string;
	label: string;
	status: "running" | "exited";
	code?: number | null;
};

export type TerminalState = {
	open: boolean;
	expanded: boolean;
	heightPx: number;
	tabsByWorkspace: Record<WorkspaceId, TerminalTabState[]>;
	activeTabByWorkspace: Record<WorkspaceId, string | null>;
};
```

Change `GuiState` to include:

```ts
files: FilesState;
editor: EditorState;
terminal: TerminalState;
```

Remove top-level `terminalOpen`.

Update `initialGuiState`:

```ts
files: { expandedPathsByWorkspace: {} },
editor: {
	open: false,
	expanded: false,
	sizePx: 720,
	openPathsByWorkspace: {},
	selectedPathByWorkspace: {},
	dirtyPathsByWorkspace: {},
	changedOnDiskPathsByWorkspace: {},
},
terminal: {
	open: false,
	expanded: false,
	heightPx: 300,
	tabsByWorkspace: {},
	activeTabByWorkspace: {},
},
```

- [ ] **Step 4: Extend `GuiAction` in `src/acp/reducer.ts`**

Add these action variants:

```ts
| { type: "files_tree_toggle_expanded"; workspaceId: WorkspaceId; path: string }
| { type: "files_tree_expanded_set"; workspaceId: WorkspaceId; paths: string[] }
| { type: "editor_tab_opened"; workspaceId: WorkspaceId; path: string }
| { type: "editor_tab_selected"; workspaceId: WorkspaceId; path: string }
| { type: "editor_tab_closed"; workspaceId: WorkspaceId; path: string }
| { type: "editor_panel_toggled" }
| { type: "editor_panel_visibility_set"; open: boolean }
| { type: "editor_panel_expanded_toggled" }
| { type: "editor_panel_resized"; sizePx: number }
| { type: "editor_buffer_marked_dirty"; workspaceId: WorkspaceId; path: string; dirty: boolean }
| { type: "editor_file_changed_on_disk"; workspaceId: WorkspaceId; path: string; changed: boolean }
| { type: "terminal_panel_toggled" }
| { type: "terminal_panel_visibility_set"; open: boolean }
| { type: "terminal_panel_expanded_toggled" }
| { type: "terminal_panel_resized"; heightPx: number }
| { type: "terminal_tab_added"; workspaceId: WorkspaceId; tabId: string; label: string }
| { type: "terminal_tab_selected"; workspaceId: WorkspaceId; tabId: string }
| { type: "terminal_tab_closed"; workspaceId: WorkspaceId; tabId: string }
| { type: "terminal_tab_status"; workspaceId: WorkspaceId; tabId: string; status: "running" | "exited"; code?: number | null }
```

Keep `toggle_terminal` temporarily only if existing callers still use it, and route it to `terminal_panel_toggled`. Remove it after `TopToolbar` migrates.

- [ ] **Step 5: Add reducer helpers**

Add helper functions near the bottom of `src/acp/reducer.ts`:

```ts
function normalizeUiPath(path: string): string {
	return path.replace(/\\/g, "/").replace(/\/+/g, "/").replace(/^\.\//, "").replace(/\/+$/, "");
}

function uniqPaths(paths: string[]): string[] {
	return Array.from(new Set(paths.map(normalizeUiPath).filter(Boolean)));
}

function setPathMembership(paths: string[] | undefined, path: string, present: boolean): string[] {
	const normalized = normalizeUiPath(path);
	const current = uniqPaths(paths ?? []);
	if (!normalized) return current;
	if (present) return current.includes(normalized) ? current : [...current, normalized];
	return current.filter(candidate => candidate !== normalized);
}
```

- [ ] **Step 6: Implement reducer cases**

Add switch cases that match the tests. Use immutable updates only. For `terminal_tab_added`, set `terminal.open = true`, append only if missing, set active tab, and create `{ tabId, label, status: "running" }`. For `terminal_tab_status`, update the existing tab and keep it visible.

Use this exact selected-tab fallback for editor close:

```ts
const selectedPath = currentSelected === normalized ? (nextOpenPaths[0] ?? null) : currentSelected;
```

Use this exact selected-tab fallback for terminal close:

```ts
const nextActive = currentActive === action.tabId ? (nextTabs[0]?.tabId ?? null) : currentActive;
```

**Editor tab cap (spec §10):** Clamp open paths at `MAX_OPEN_PATHS = 20` per workspace. When opening the 21st path, evict the least-recently-used **clean** tab. Dirty tabs are never evicted silently — if all existing tabs are dirty, the component (not the reducer) must call `window.confirm` before closing the oldest dirty tab. The reducer exposes a `clampOpenPaths` helper that the component consults before dispatching `editor_tab_opened`:

```ts
const MAX_OPEN_PATHS = 20;

/** Returns paths after eviction, or signals that eviction requires user confirmation. */
function clampOpenPaths(paths: string[], dirtyPaths: string[]): { paths: string[]; needsConfirm: boolean; evictPath?: string } {
	if (paths.length <= MAX_OPEN_PATHS) return { paths, needsConfirm: false };
	const cleanIndex = paths.findIndex(p => !dirtyPaths.includes(p));
	if (cleanIndex !== -1) {
		return { paths: [...paths.slice(0, cleanIndex), ...paths.slice(cleanIndex + 1)], needsConfirm: false };
	}
	// All tabs are dirty — reducer cannot evict silently; caller must confirm
	return { paths, needsConfirm: true, evictPath: paths[0] };
}
```

**Caller contract (EditorPanel.tsx):** Before dispatching `editor_tab_opened`, call `clampOpenPaths`. If `needsConfirm === true`, show `window.confirm("Close tab '${evictPath}' with unsaved changes?")`. Only proceed with `editor_tab_opened` after the user confirms or a clean tab was evicted. This keeps the reducer pure (no `window.confirm` inside `reduceGuiState`) while enforcing the spec's "dirty tabs are never evicted silently" rule.

- [ ] **Step 7: Update existing `toggle_terminal` caller compatibility**

In `reduceGuiState`, change the existing `toggle_terminal` case to:

```ts
case "toggle_terminal":
case "terminal_panel_toggled":
	return { ...state, terminal: { ...state.terminal, open: !state.terminal.open } };
```

Do not keep top-level `terminalOpen`.

- [ ] **Step 8: Run reducer tests**

Run:

```bash
bun test test/reducer
```

Expected: PASS. If existing tests fail due to `initialGuiState` shape snapshots, update the tests to assert the new nested state.

- [ ] **Step 9: Checkpoint**

Record changed files:

```text
src/acp/types.ts
src/acp/reducer.ts
test/reducer/editor-terminal-state.test.ts
```

Do not commit unless Dr. Lin asks.

---

## Task 3: Add IPC types, wrappers, and backend event routing

**Files:**
- Modify: `src/tauri/types.ts`
- Modify: `src/tauri/ipc.ts`
- Modify: `src/store/backend-effects.ts`
- Create: `test/ipc/editor-terminal-ipc.test.ts`
- Create: `test/store/backend-effects-terminal.test.tsx`

- [ ] **Step 1: Write IPC wrapper tests**

Create `test/ipc/editor-terminal-ipc.test.ts`:

```ts
import { describe, expect, test } from "bun:test";
import { createDesktopIpc, type IpcAdapter } from "../../src/tauri/ipc";

function createRecordingAdapter() {
	const calls: Array<{ command: string; args?: Record<string, unknown> }> = [];
	const adapter: IpcAdapter = {
		invoke: async (command, args) => {
			calls.push({ command, args });
			if (command === "read_workspace_file") return { content: "hello", revision: "sha256:abc" } as never;
			if (command === "write_workspace_file") return { revision: "sha256:def" } as never;
			if (command === "list_workspace_files") return [{ path: "src", isDir: true }] as never;
			if (command === "terminal_create") return { shell: "/bin/zsh", pid: 1234 } as never;
			return undefined as never;
		},
		listen: async () => () => undefined,
	};
	return { adapter, calls };
}

describe("editor and terminal IPC", () => {
	test("maps file commands", async () => {
		const { adapter, calls } = createRecordingAdapter();
		const ipc = createDesktopIpc(adapter);
		expect(await ipc.readWorkspaceFile({ workspaceId: "w1", path: "a.ts" })).toEqual({ content: "hello", revision: "sha256:abc" });
		expect(await ipc.writeWorkspaceFile({ workspaceId: "w1", path: "a.ts", content: "next", expectedRevision: "sha256:abc" })).toEqual({ revision: "sha256:def" });
		expect(await ipc.listWorkspaceFiles({ workspaceId: "w1", path: "src" })).toEqual([{ path: "src", isDir: true }]);
		expect(calls).toEqual([
			{ command: "read_workspace_file", args: { request: { workspaceId: "w1", path: "a.ts" } } },
			{ command: "write_workspace_file", args: { request: { workspaceId: "w1", path: "a.ts", content: "next", expectedRevision: "sha256:abc" } } },
			{ command: "list_workspace_files", args: { request: { workspaceId: "w1", path: "src" } } },
		]);
	});

	test("maps terminal commands", async () => {
		const { adapter, calls } = createRecordingAdapter();
		const ipc = createDesktopIpc(adapter);
		expect(await ipc.terminalCreate({ workspaceId: "w1", tabId: "tab-1", cols: 80, rows: 24 })).toEqual({ shell: "/bin/zsh", pid: 1234 });
		await ipc.terminalInput({ workspaceId: "w1", tabId: "tab-1", data: "echo hi\n" });
		await ipc.terminalResize({ workspaceId: "w1", tabId: "tab-1", cols: 100, rows: 30 });
		await ipc.terminalClose({ workspaceId: "w1", tabId: "tab-1" });
		expect(calls).toEqual([
			{ command: "terminal_create", args: { request: { workspaceId: "w1", tabId: "tab-1", cols: 80, rows: 24 } } },
			{ command: "terminal_input", args: { request: { workspaceId: "w1", tabId: "tab-1", data: "echo hi\n" } } },
			{ command: "terminal_resize", args: { request: { workspaceId: "w1", tabId: "tab-1", cols: 100, rows: 30 } } },
			{ command: "terminal_close", args: { request: { workspaceId: "w1", tabId: "tab-1" } } },
		]);
	});
});
```

- [ ] **Step 2: Run IPC tests and verify failure**

Run:

```bash
bun test test/ipc/editor-terminal-ipc.test.ts
```

Expected: FAIL because wrappers do not exist.

- [ ] **Step 3: Extend `src/tauri/types.ts`**

Add:

```ts
export type FileEntry = { path: string; isDir: boolean };
export type WorkspaceFileRead = { content: string; revision: string };
export type WorkspaceFileWrite = { revision: string };
export type WorkspaceFileReadRequest = { workspaceId: WorkspaceId; path: string };
export type WorkspaceFileWriteRequest = { workspaceId: WorkspaceId; path: string; content: string; expectedRevision?: string };
export type WorkspaceFileListRequest = { workspaceId: WorkspaceId; path?: string };

export type TerminalCreateRequest = { workspaceId: WorkspaceId; tabId: string; cols: number; rows: number; shell?: string; cwd?: string };
export type TerminalCreateResponse = { shell: string; pid: number };
export type TerminalInputRequest = { workspaceId: WorkspaceId; tabId: string; data: string };
export type TerminalResizeRequest = { workspaceId: WorkspaceId; tabId: string; cols: number; rows: number };
export type TerminalCloseRequest = { workspaceId: WorkspaceId; tabId: string };
```

Extend `BackendEvent` with:

```ts
| { type: "terminal_output"; workspaceId: WorkspaceId; tabId: string; data: string }
| { type: "terminal_exit"; workspaceId: WorkspaceId; tabId: string; code: number | null }
```

- [ ] **Step 4: Extend `DesktopIpc`**

Add methods to `DesktopIpc` and `createDesktopIpc` using this mapping:

```ts
listWorkspaceFiles: request => adapter.invoke<FileEntry[]>("list_workspace_files", { request }),
readWorkspaceFile: request => adapter.invoke<WorkspaceFileRead>("read_workspace_file", { request }),
writeWorkspaceFile: request => adapter.invoke<WorkspaceFileWrite>("write_workspace_file", { request }),
terminalCreate: request => adapter.invoke<TerminalCreateResponse>("terminal_create", { request }),
terminalInput: request => adapter.invoke<void>("terminal_input", { request }),
terminalResize: request => adapter.invoke<void>("terminal_resize", { request }),
terminalClose: request => adapter.invoke<void>("terminal_close", { request }),
```

- [ ] **Step 5: Add terminal event routing hook signature**

Create a terminal runtime API in Task 8. For now, make `backend-effects.ts` dispatch a typed `CustomEvent` bridge. Add this type declaration near the top of `backend-effects.ts`:

```ts
/** Typed bridge event for terminal output — avoids `any` on CustomEvent.detail. */
export type TerminalOutputBridge = {
	type: "terminal_output";
	workspaceId: string;
	tabId: string;
	data: string;
};
```

Routing logic:

```ts
if (event.type === "terminal_exit") {
	dispatch({ type: "terminal_tab_status", workspaceId: event.workspaceId, tabId: event.tabId, status: "exited", code: event.code });
	return;
}
if (event.type === "terminal_output") {
	const bridge: TerminalOutputBridge = event;
	window.dispatchEvent(new CustomEvent<TerminalOutputBridge>("omp-terminal-output", { detail: bridge }));
	return;
}
```

This DOM event is a temporary narrow bridge until `TerminalRuntimeProvider` subscribes in Task 8. It keeps `terminal_output` out of the reducer.

- [ ] **Step 6: Write backend-effects routing test**

Create `test/store/backend-effects-terminal.test.tsx` with a minimal component that mounts `GuiStoreProvider` and `useBackendEvents`, injects a custom `DesktopIpc` only if the provider supports it. If `GuiStoreProvider` cannot inject IPC yet, first add optional props:

```ts
export function GuiStoreProvider({ children, ipc: providedIpc }: { children: ReactNode; ipc?: DesktopIpc }) {
	const [state, dispatch] = useReducer(reduceGuiState, initialGuiState);
	const defaultIpc = useMemo(() => createDesktopIpc(), []);
	const ipc = providedIpc ?? defaultIpc;
	const value = useMemo(() => ({ state, dispatch, ipc }), [state, ipc]);
	return <GuiStoreContext.Provider value={value}>{children}</GuiStoreContext.Provider>;
}
```

Test content:

```tsx
import { afterEach, describe, expect, test } from "bun:test";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { GuiStoreProvider, useGuiStore } from "../../src/store/gui-store";
import { useBackendEvents } from "../../src/store/backend-effects";
import type { BackendEvent } from "../../src/tauri/types";

function Harness({ onState, ipc }: { onState: (state: ReturnType<typeof useGuiStore>["state"]) => void; ipc: ReturnType<typeof makeIpc> }) {
	useBackendEvents();
	const { state } = useGuiStore();
	onState(state);
	return null;
}

function makeIpc(events: BackendEvent[]) {
	return {
		locateOmp: async () => ({ found: false, message: "", searchedPaths: [] as string[] }),
		startWorkspace: async () => undefined,
		stopWorkspace: async () => undefined,
		restartWorkspace: async () => undefined,
		acpRequest: async () => undefined,
		acpRespond: async () => undefined,
		listWorkspaceFiles: async () => [],
		readWorkspaceFile: async () => ({ content: "", revision: "sha256:empty" }),
		writeWorkspaceFile: async () => ({ revision: "sha256:empty" }),
		terminalCreate: async () => ({ shell: "/bin/sh", pid: 1 }),
		terminalInput: async () => undefined,
		terminalResize: async () => undefined,
		terminalClose: async () => undefined,
		onBackendEvent: async (handler: (event: BackendEvent) => void) => {
			queueMicrotask(() => events.forEach(handler));
			return () => undefined;
		},
	};
}

describe("backend-effects terminal routing", () => {
	let container: HTMLDivElement | undefined;
	afterEach(() => container?.remove());

	test("terminal_output emits runtime event and does not enter GuiState", async () => {
		container = document.createElement("div");
		document.body.appendChild(container);
		const received: unknown[] = [];
		window.addEventListener("omp-terminal-output", event => received.push((event as CustomEvent).detail), { once: true });
		let latestState: unknown;
		const ipc = makeIpc([{ type: "terminal_output", workspaceId: "w1", tabId: "tab-1", data: "hello" }]);

		await act(async () => {
			createRoot(container!).render(
				<GuiStoreProvider ipc={ipc}>
					<Harness ipc={ipc} onState={state => (latestState = state)} />
				</GuiStoreProvider>,
			);
			await Promise.resolve();
		});

		expect(received).toEqual([{ type: "terminal_output", workspaceId: "w1", tabId: "tab-1", data: "hello" }]);
		expect(JSON.stringify(latestState)).not.toContain("hello");
	});
});
```

- [ ] **Step 7: Run IPC and store tests**

Run:

```bash
bun test test/ipc test/store/backend-effects-terminal.test.tsx
```

Expected: PASS.

- [ ] **Step 8: Checkpoint**

Record changed files:

```text
src/tauri/types.ts
src/tauri/ipc.ts
src/store/backend-effects.ts
src/store/gui-store.tsx
test/ipc/editor-terminal-ipc.test.ts
test/store/backend-effects-terminal.test.tsx
```

Do not commit unless Dr. Lin asks.

---

## Task 4: Add revision-aware workspace file commands in Rust

**Files:**
- Modify: `src-tauri/src/workspace.rs`
- Modify: `src-tauri/src/commands.rs`
- Modify: `src/tauri/types.ts` if command response names need adjustment

- [ ] **Step 1: Write Rust unit tests for revisions**

Add to `src-tauri/src/workspace.rs` under `#[cfg(test)]`:

```rust
#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_dir() -> PathBuf {
        let suffix = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
        let dir = std::env::temp_dir().join(format!("omp-desktop-workspace-test-{suffix}"));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn read_file_with_revision_returns_content_and_hash() {
        let dir = temp_dir();
        fs::write(dir.join("a.txt"), "hello").unwrap();
        let read = read_file_with_revision(&dir, Path::new("a.txt")).unwrap();
        assert_eq!(read.content, "hello");
        assert!(read.revision.starts_with("sha256:"));
    }

    #[test]
    fn write_file_with_matching_revision_succeeds() {
        let dir = temp_dir();
        fs::write(dir.join("a.txt"), "hello").unwrap();
        let read = read_file_with_revision(&dir, Path::new("a.txt")).unwrap();
        let written = write_file_with_revision(&dir, Path::new("a.txt"), "world", Some(&read.revision)).unwrap();
        assert!(written.revision.starts_with("sha256:"));
        assert_eq!(fs::read_to_string(dir.join("a.txt")).unwrap(), "world");
    }

    #[test]
    fn write_file_with_stale_revision_rejects() {
        let dir = temp_dir();
        fs::write(dir.join("a.txt"), "hello").unwrap();
        let read = read_file_with_revision(&dir, Path::new("a.txt")).unwrap();
        fs::write(dir.join("a.txt"), "external").unwrap();
        let error = write_file_with_revision(&dir, Path::new("a.txt"), "world", Some(&read.revision)).unwrap_err();
        assert_eq!(error.code, "file_changed_on_disk");
        assert_eq!(fs::read_to_string(dir.join("a.txt")).unwrap(), "external");
    }
}
```

If `CommandError.code` is private, add a public accessor or assert on serialized error. Prefer making `code` public only if existing error type already uses public fields.

- [ ] **Step 2: Run Rust test and verify failure**

Run:

```bash
cd src-tauri && cargo test workspace::tests::read_file_with_revision_returns_content_and_hash
```

Expected: FAIL because `read_file_with_revision` does not exist.

- [ ] **Step 3: Implement workspace revision types**

In `src-tauri/src/workspace.rs`, add:

```rust
#[derive(Debug, Serialize)]
pub struct WorkspaceFileRead {
    pub content: String,
    pub revision: String,
}

#[derive(Debug, Serialize)]
pub struct WorkspaceFileWrite {
    pub revision: String,
}

fn revision_for_bytes(bytes: &[u8]) -> String {
    use sha2::{Digest, Sha256};
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    format!("sha256:{}", hex::encode(hasher.finalize()))
}
```

- [ ] **Step 4: Implement revision-aware read/write**

Add:

```rust
pub fn read_file_with_revision(cwd: &Path, relative: &Path) -> CommandResult<WorkspaceFileRead> {
    let target = normalize_child_path(cwd, relative)?;
    let bytes = fs::read(&target).map_err(|error| CommandError::new("read_file_failed", error.to_string()))?;
    if bytes.len() as u64 > MAX_FILE_BYTES {
        return Err(CommandError::new("file_too_large", format!("File size {} bytes exceeds maximum of {} bytes", bytes.len(), MAX_FILE_BYTES)));
    }
    let content = String::from_utf8(bytes.clone()).map_err(|error| CommandError::new("file_not_utf8", error.to_string()))?;
    Ok(WorkspaceFileRead { content, revision: revision_for_bytes(&bytes) })
}

pub fn write_file_with_revision(
    cwd: &Path,
    relative: &Path,
    content: &str,
    expected_revision: Option<&str>,
) -> CommandResult<WorkspaceFileWrite> {
    if content.len() as u64 > MAX_FILE_BYTES {
        return Err(CommandError::new("file_too_large", format!("File size {} bytes exceeds maximum of {} bytes", content.len(), MAX_FILE_BYTES)));
    }
    let target = normalize_child_path(cwd, relative)?;
    if let Some(expected) = expected_revision {
        if target.exists() {
            let current = fs::read(&target).map_err(|error| CommandError::new("read_file_failed", error.to_string()))?;
            let current_revision = revision_for_bytes(&current);
            if current_revision != expected {
                return Err(CommandError::new("file_changed_on_disk", "File changed on disk after it was opened"));
            }
        } else if expected != "sha256:missing" {
            return Err(CommandError::new("file_changed_on_disk", "File was removed after it was opened"));
        }
    }
    fs::write(&target, content).map_err(|error| CommandError::new("write_file_failed", error.to_string()))?;
    Ok(WorkspaceFileWrite { revision: revision_for_bytes(content.as_bytes()) })
}
```

Keep existing `read_file` and `write_file` only if other code still calls them; otherwise route them through revision-aware functions.

- [ ] **Step 5: Update command request/response structs**

In `src-tauri/src/commands.rs`, change `WorkspaceWriteRequest`:

```rust
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceWriteRequest {
    pub workspace_id: String,
    pub path: String,
    pub content: String,
    pub expected_revision: Option<String>,
}
```

Import response types:

```rust
use crate::workspace::{self, FileEntry, WorkspaceFileRead, WorkspaceFileWrite};
```

Update commands:

```rust
#[tauri::command]
pub async fn read_workspace_file(state: State<'_, AppState>, request: WorkspaceFileRequest) -> CommandResult<WorkspaceFileRead> {
    let workspaces = state.workspaces.lock().await;
    let workspace = workspaces.get(&request.workspace_id).ok_or_else(|| CommandError::new("unknown_workspace", &request.workspace_id))?;
    let path = request.path.ok_or_else(|| CommandError::new("missing_path", "path is required"))?;
    workspace::read_file_with_revision(&workspace.cwd, PathBuf::from(path).as_path())
}

#[tauri::command]
pub async fn write_workspace_file(state: State<'_, AppState>, request: WorkspaceWriteRequest) -> CommandResult<WorkspaceFileWrite> {
    let workspaces = state.workspaces.lock().await;
    let workspace = workspaces.get(&request.workspace_id).ok_or_else(|| CommandError::new("unknown_workspace", &request.workspace_id))?;
    workspace::write_file_with_revision(
        &workspace.cwd,
        PathBuf::from(request.path).as_path(),
        &request.content,
        request.expected_revision.as_deref(),
    )
}
```

- [ ] **Step 6: Run Rust workspace tests**

Run:

```bash
cd src-tauri && cargo test workspace::tests
```

Expected: PASS.

- [ ] **Step 7: Run IPC type check**

Run:

```bash
bun run check:types
```

Expected: PASS for updated file response types.

- [ ] **Step 8: Checkpoint**

Record changed files:

```text
src-tauri/src/workspace.rs
src-tauri/src/commands.rs
src-tauri/Cargo.toml
src/tauri/types.ts
```

Do not commit unless Dr. Lin asks.

---

## Task 5: Implement Rust terminal registry and commands

**Files:**
- Create: `src-tauri/src/terminal.rs`
- Modify: `src-tauri/src/state.rs`
- Modify: `src-tauri/src/commands.rs`
- Modify: `src-tauri/src/lib.rs`
- Modify: `src-tauri/capabilities/default.json`

- [ ] **Step 1: Add terminal request/response structs in Rust**

In `src-tauri/src/commands.rs`, add:

```rust
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TerminalCreateRequest {
    pub workspace_id: String,
    pub tab_id: String,
    pub cols: u16,
    pub rows: u16,
    pub shell: Option<String>,
    pub cwd: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TerminalInputRequest {
    pub workspace_id: String,
    pub tab_id: String,
    pub data: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TerminalResizeRequest {
    pub workspace_id: String,
    pub tab_id: String,
    pub cols: u16,
    pub rows: u16,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TerminalCloseRequest {
    pub workspace_id: String,
    pub tab_id: String,
}
```

- [ ] **Step 2: Create `terminal.rs` with registry skeleton**

Create `src-tauri/src/terminal.rs`:

```rust
use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use portable_pty::{native_pty_system, Child, CommandBuilder, PtySize};
use serde::Serialize;
use tauri::{AppHandle, Emitter};
use tokio::sync::Mutex;

use crate::errors::{CommandError, CommandResult};
use crate::security::normalize_child_path;

const MAX_TERMINAL_TABS_PER_WORKSPACE: usize = 8;
const MAX_TERMINAL_INPUT_BYTES: usize = 64 * 1024;
const OUTPUT_BUFFER_BYTES: usize = 16 * 1024;

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct TerminalDescriptor {
    pub shell: String,
    pub pid: u32,
}

#[derive(Debug, Serialize, Clone)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum TerminalEvent {
    TerminalOutput { workspace_id: String, tab_id: String, data: String },
    TerminalExit { workspace_id: String, tab_id: String, code: Option<i32> },
}

pub struct TerminalSession {
    pub workspace_id: String,
    pub tab_id: String,
    pub writer: Arc<Mutex<Box<dyn Write + Send>>>,
    pub child: Box<dyn Child + Send>,
    pub cols: u16,
    pub rows: u16,
    pub cwd: PathBuf,
}

#[derive(Default)]
pub struct TerminalRegistry {
    map: HashMap<String, HashMap<String, TerminalSession>>,
}
```

- [ ] **Step 3: Implement validation helpers**

Add to `terminal.rs`:

```rust
fn validate_size(cols: u16, rows: u16) -> CommandResult<()> {
    if cols < 2 || rows < 2 || cols > 500 || rows > 200 {
        return Err(CommandError::new("invalid_terminal_size", format!("invalid terminal size {cols}x{rows}")));
    }
    Ok(())
}

fn resolve_shell(requested: Option<&str>) -> CommandResult<PathBuf> {
    let candidates = requested
        .map(|shell| vec![shell.to_string()])
        .unwrap_or_else(|| {
            let mut values = Vec::new();
            if let Ok(shell) = std::env::var("OMP_TERMINAL_SHELL") { values.push(shell); }
            if let Ok(shell) = std::env::var("SHELL") { values.push(shell); }
            values.extend(["/bin/zsh".to_string(), "/bin/bash".to_string(), "/bin/sh".to_string()]);
            values
        });
    for candidate in candidates {
        let path = PathBuf::from(candidate);
        if path.is_file() {
            return Ok(path);
        }
    }
    Err(CommandError::new("terminal_shell_not_found", "no executable shell found"))
}

fn build_env(command: &mut CommandBuilder) {
    command.env("TERM", "xterm-256color");
    command.env("COLORTERM", "truecolor");
    if std::env::var("LANG").is_err() {
        command.env("LANG", "en_US.UTF-8");
    }
    if std::env::var("LC_CTYPE").is_err() {
        command.env("LC_CTYPE", "UTF-8");
    }
    command.env_remove("BASH_ENV");
    command.env_remove("ENV");
    command.env_remove("BASH_XTRACEFD");
}
```

If `CommandBuilder` lacks `env_remove`, build an explicit env map by iterating `std::env::vars()` and skipping the stripped keys.

- [ ] **Step 4: Implement create/input/resize/close**

Implement `TerminalRegistry` methods:

```rust
impl TerminalRegistry {
    /// Validate request and check capacity. Does NOT spawn or insert.
    /// Returns the resolved cwd and shell path for the caller to spawn outside the lock.
    pub fn validate(
        &mut self,
        workspace_id: &str,
        tab_id: &str,
        workspace_cwd: &Path,
        cwd: Option<&str>,
        shell: Option<&str>,
        cols: u16,
        rows: u16,
    ) -> CommandResult<(PathBuf, PathBuf)> {
        validate_size(cols, rows)?;
        let workspace_tabs = self.map.entry(workspace_id.to_string()).or_default();
        if workspace_tabs.contains_key(tab_id) {
            return Err(CommandError::new("terminal_tab_exists", tab_id));
        }
        if workspace_tabs.len() >= MAX_TERMINAL_TABS_PER_WORKSPACE {
            return Err(CommandError::new("terminal_tab_limit", "too many terminal tabs"));
        }
        let cwd_path = match cwd {
            Some(value) => normalize_child_path(workspace_cwd, Path::new(value))?,
            None => workspace_cwd.to_path_buf(),
        };
        let shell_path = resolve_shell(shell)?;
        Ok((cwd_path, shell_path))
    }

    /// Insert an already-spawned session. The PTY spawn must happen OUTSIDE
    /// the registry lock (spec §5.3). This method only stores the result.
    pub fn insert(&mut self, session: TerminalSession) {
        let workspace_id = session.workspace_id.clone();
        self.map.entry(workspace_id).or_default().insert(session.tab_id.clone(), session);
    }

    /// Spawn a PTY session. This is a free function — call it OUTSIDE the registry lock.
    /// It performs blocking I/O (openpty, spawn_command, try_clone_reader) and must
    /// not hold any mutex during those operations.
    pub fn spawn_pty(
        app: AppHandle,
        workspace_id: String,
        tab_id: String,
        cwd_path: PathBuf,
        shell_path: PathBuf,
        cols: u16,
        rows: u16,
    ) -> CommandResult<(TerminalSession, TerminalDescriptor)> {
        let pty_system = native_pty_system();
        let pair = pty_system.openpty(PtySize { rows, cols, pixel_width: 0, pixel_height: 0 })
            .map_err(|error| CommandError::new("terminal_open_failed", error.to_string()))?;
        let mut command = CommandBuilder::new(shell_path.to_string_lossy().to_string());
        command.cwd(&cwd_path);
        build_env(&mut command);
        let child = pair.slave.spawn_command(command)
            .map_err(|error| CommandError::new("terminal_spawn_failed", error.to_string()))?;
        let pid = child.process_id().unwrap_or(0);
        let writer = pair.master.take_writer()
            .map_err(|error| CommandError::new("terminal_writer_failed", error.to_string()))?;
        let mut reader = pair.master.try_clone_reader()
            .map_err(|error| CommandError::new("terminal_reader_failed", error.to_string()))?;
        let event_workspace_id = workspace_id.clone();
        let event_tab_id = tab_id.clone();
        std::thread::spawn(move || {
            let mut buf = vec![0_u8; OUTPUT_BUFFER_BYTES];
            loop {
                match reader.read(&mut buf) {
                    Ok(0) => break,
                    Ok(n) => {
                        let data = String::from_utf8_lossy(&buf[..n]).to_string();
                        let _ = app.emit("omp://backend-event", serde_json::json!({
                            "type": "terminal_output",
                            "workspaceId": event_workspace_id,
                            "tabId": event_tab_id,
                            "data": data,
                        }));
                    }
                    Err(_) => break,
                }
            }
        });
        let session = TerminalSession {
            workspace_id: workspace_id.clone(),
            tab_id: tab_id.clone(),
            writer: Arc::new(Mutex::new(writer)),
            child,
            cols,
            rows,
            cwd: cwd_path,
        };
        Ok((session, TerminalDescriptor { shell: shell_path.to_string_lossy().to_string(), pid }))
    }

    pub async fn input(&self, workspace_id: &str, tab_id: &str, data: &str) -> CommandResult<()> {
        if data.len() > MAX_TERMINAL_INPUT_BYTES {
            return Err(CommandError::new("terminal_input_too_large", "terminal input payload is too large"));
        }
        let session = self.map.get(workspace_id).and_then(|tabs| tabs.get(tab_id))
            .ok_or_else(|| CommandError::new("terminal_not_found", tab_id))?;
        let mut writer = session.writer.lock().await;
        writer.write_all(data.as_bytes()).map_err(|error| CommandError::new("terminal_write_failed", error.to_string()))
    }

    pub fn resize(&mut self, workspace_id: &str, tab_id: &str, cols: u16, rows: u16) -> CommandResult<()> {
        validate_size(cols, rows)?;
        let session = self.map.get_mut(workspace_id).and_then(|tabs| tabs.get_mut(tab_id))
            .ok_or_else(|| CommandError::new("terminal_not_found", tab_id))?;
        session.cols = cols;
        session.rows = rows;
        Ok(())
    }

    pub fn close(&mut self, workspace_id: &str, tab_id: &str) -> CommandResult<()> {
        let Some(tabs) = self.map.get_mut(workspace_id) else { return Ok(()); };
        let Some(mut session) = tabs.remove(tab_id) else { return Ok(()); };
        let _ = session.child.kill();
        let _ = session.child.wait();
        if tabs.is_empty() {
            self.map.remove(workspace_id);
        }
        Ok(())
    }

    pub fn close_workspace(&mut self, workspace_id: &str) -> CommandResult<()> {
        let Some(tabs) = self.map.remove(workspace_id) else { return Ok(()); };
        for (_, mut session) in tabs {
            let _ = session.child.kill();
            let _ = session.child.wait();
        }
        Ok(())
    }
}
```

If `portable-pty` APIs differ, adapt the method names while preserving these contracts: no registry lock across blocking wait, close removes before kill, duplicate close returns `Ok(())`.

- [ ] **Step 5: Add terminal registry to state**

In `src-tauri/src/state.rs`:

```rust
use crate::terminal::TerminalRegistry;

#[derive(Default)]
pub struct AppState {
    pub workspaces: Mutex<HashMap<String, WorkspaceProcess>>,
    pub terminals: Mutex<TerminalRegistry>,
}
```

- [ ] **Step 6: Add commands**

In `src-tauri/src/commands.rs`, add command functions. `terminal_create` follows the spec §5.3 concurrency contract: acquire lock → validate → drop lock → spawn (in `spawn_blocking`) → re-acquire lock → insert. The spawn step performs blocking syscalls (`openpty`, `spawn_command`, `try_clone_reader`) and must not run on the tokio executor thread directly.

```rust
#[tauri::command]
pub async fn terminal_create(app: AppHandle, state: State<'_, AppState>, request: TerminalCreateRequest) -> CommandResult<crate::terminal::TerminalDescriptor> {
    // 1. Resolve workspace cwd (short lock)
    let cwd = {
        let workspaces = state.workspaces.lock().await;
        workspaces.get(&request.workspace_id)
            .ok_or_else(|| CommandError::new("unknown_workspace", &request.workspace_id))?
            .cwd.clone()
    };

    // 2. Validate (registry lock — short)
    let (cwd_path, shell_path) = {
        let mut terminals = state.terminals.lock().await;
        terminals.validate(&request.workspace_id, &request.tab_id, &cwd, request.cwd.as_deref(), request.shell.as_deref(), request.cols, request.rows)?
    };

    // 3. Spawn PTY OUTSIDE any lock — blocking syscalls run on spawn_blocking
    let (session, descriptor) = tauri::async_runtime::spawn_blocking(move || {
        crate::terminal::TerminalRegistry::spawn_pty(app, request.workspace_id, request.tab_id, cwd_path, shell_path, request.cols, request.rows)
    })
    .await
    .map_err(|error| CommandError::new("terminal_spawn_task_failed", error.to_string()))??;

    // 4. Insert session (registry lock — short)
    {
        let mut terminals = state.terminals.lock().await;
        terminals.insert(session);
    }

    Ok(descriptor)
}

#[tauri::command]
pub async fn terminal_input(state: State<'_, AppState>, request: TerminalInputRequest) -> CommandResult<()> {
    let terminals = state.terminals.lock().await;
    terminals.input(&request.workspace_id, &request.tab_id, &request.data).await
}

#[tauri::command]
pub async fn terminal_resize(state: State<'_, AppState>, request: TerminalResizeRequest) -> CommandResult<()> {
    let mut terminals = state.terminals.lock().await;
    terminals.resize(&request.workspace_id, &request.tab_id, request.cols, request.rows)
}

#[tauri::command]
pub async fn terminal_close(state: State<'_, AppState>, request: TerminalCloseRequest) -> CommandResult<()> {
    let mut terminals = state.terminals.lock().await;
    terminals.close(&request.workspace_id, &request.tab_id)
}
```

- [ ] **Step 7: Close PTYs inside workspace lifecycle**

Update `stop_workspace` before killing ACP transport:

```rust
{
    let mut terminals = state.terminals.lock().await;
    terminals.close_workspace(&workspace_id)?;
}
```

Update `restart_workspace` if restart should preserve terminal tabs: keep terminal sessions alive. If restart should reset workspace native state, close PTYs there too. For v1, preserve terminal sessions across ACP restart because the spec only requires workspace close/app exit cleanup.

- [ ] **Step 8: Register module and commands**

In `src-tauri/src/lib.rs`:

```rust
mod terminal;
```

Add to `invoke_handler`:

```rust
commands::terminal_create,
commands::terminal_input,
commands::terminal_resize,
commands::terminal_close,
```

In `src-tauri/capabilities/default.json`, add terminal command permissions generated by Tauri for local commands. If the schema requires explicit command names, add entries for:

```json
"terminal_create",
"terminal_input",
"terminal_resize",
"terminal_close"
```

If Tauri capability syntax uses `core:default` plus generated app permissions, run `bun run tauri dev` once to inspect the generated schema and adjust to the accepted form.

- [ ] **Step 9: Add Rust terminal tests**

Add `#[cfg(test)]` tests in `terminal.rs` for:

```rust
#[test]
fn validate_size_rejects_pathological_dimensions() {
    assert!(validate_size(501, 24).is_err());
    assert!(validate_size(80, 201).is_err());
    assert!(validate_size(80, 24).is_ok());
}
```

For PTY spawn tests, gate Unix-only tests:

```rust
#[cfg(unix)]
#[test]
fn resolve_shell_finds_unix_shell() {
    assert!(resolve_shell(Some("/bin/sh")).unwrap().is_file());
}
```

Full spawn/input tests may require a Tauri `AppHandle`; if not practical as unit tests, cover registry validation in Rust and terminal command mapping in Bun, then run manual terminal verification in Task 10.

- [ ] **Step 10: Run Rust checks**

Run:

```bash
cd src-tauri && cargo test
```

Expected: PASS.

- [ ] **Step 11: Checkpoint**

Record changed files:

```text
src-tauri/src/terminal.rs
src-tauri/src/state.rs
src-tauri/src/commands.rs
src-tauri/src/lib.rs
src-tauri/capabilities/default.json
```

Do not commit unless Dr. Lin asks.

---

## Task 6: Build editor runtime and CodeMirror components

**Files:**
- Create: `src/components/editor/editor-runtime.tsx`
- Create: `src/components/editor/CodeMirrorEditor.tsx`
- Create: `src/components/editor/extensions/flexokiTheme.ts`
- Create: `src/components/editor/extensions/languageByExtension.ts`
- Create: `src/components/editor/extensions/saveKeymap.ts`
- Create: `test/editor/editor-runtime.test.tsx`

- [ ] **Step 1: Write editor runtime tests**

Create `test/editor/editor-runtime.test.tsx`:

```tsx
import { describe, expect, test } from "bun:test";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { EditorRuntimeProvider, useEditorRuntime } from "../../src/components/editor/editor-runtime";

function Harness({ onRuntime }: { onRuntime: (runtime: ReturnType<typeof useEditorRuntime>) => void }) {
	const runtime = useEditorRuntime();
	onRuntime(runtime);
	return null;
}

describe("editor runtime", () => {
	test("stores buffer and revision by workspace/path", async () => {
		const container = document.createElement("div");
		document.body.appendChild(container);
		let runtime: ReturnType<typeof useEditorRuntime> | undefined;
		await act(async () => {
			createRoot(container).render(<EditorRuntimeProvider><Harness onRuntime={value => (runtime = value)} /></EditorRuntimeProvider>);
		});
		await act(async () => {
			runtime!.setBuffer("w1", "a.ts", { content: "hello", savedContent: "hello", revision: "sha256:abc", loading: false, saving: false });
		});
		expect(runtime!.getBuffer("w1", "a.ts")?.content).toBe("hello");
		expect(runtime!.isDirty("w1", "a.ts")).toBe(false);
		await act(async () => runtime!.updateContent("w1", "a.ts", "changed"));
		expect(runtime!.isDirty("w1", "a.ts")).toBe(true);
		container.remove();
	});
});
```

- [ ] **Step 2: Implement `editor-runtime.tsx`**

Create a React context with this public API:

```ts
export type EditorBuffer = {
	content: string;
	savedContent: string;
	revision: string;
	loading: boolean;
	saving: boolean;
	conflict?: string;
};

export type EditorRuntime = {
	getBuffer: (workspaceId: string, path: string) => EditorBuffer | undefined;
	setBuffer: (workspaceId: string, path: string, buffer: EditorBuffer) => void;
	updateContent: (workspaceId: string, path: string, content: string) => void;
	markSaved: (workspaceId: string, path: string, content: string, revision: string) => void;
	markConflict: (workspaceId: string, path: string, message: string) => void;
	removeBuffer: (workspaceId: string, path: string) => void;
	isDirty: (workspaceId: string, path: string) => boolean;
};
```

Use key format `${workspaceId}\u0000${path}` to avoid `:` collisions. This is runtime-only, so the key never enters `GuiState`.

- [ ] **Step 3: Implement CodeMirror theme**

Create `flexokiTheme.ts`:

```ts
import { EditorView } from "@codemirror/view";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { tags } from "@lezer/highlight";

export const flexokiEditorTheme = EditorView.theme({
	"&": { backgroundColor: "var(--surface, #100f0f)", color: "var(--text, #cecdc3)", height: "100%" },
	".cm-content": { fontFamily: "var(--font-mono, ui-monospace, SFMono-Regular, Menlo, monospace)", fontSize: "13px" },
	".cm-gutters": { backgroundColor: "var(--surface, #100f0f)", color: "var(--muted, #878580)", border: "none" },
	".cm-activeLine": { backgroundColor: "rgba(255, 255, 255, 0.04)" },
	".cm-selectionBackground": { backgroundColor: "rgba(218, 170, 57, 0.25) !important" },
}, { dark: true });

const highlight = HighlightStyle.define([
	{ tag: tags.keyword, color: "#d14d41" },
	{ tag: tags.string, color: "#879a39" },
	{ tag: tags.number, color: "#3aa99f" },
	{ tag: tags.comment, color: "#878580", fontStyle: "italic" },
	{ tag: tags.function(tags.variableName), color: "#4385be" },
	{ tag: tags.typeName, color: "#ce5d97" },
]);

export const flexokiHighlighting = syntaxHighlighting(highlight);
```

- [ ] **Step 4: Implement language mapping**

Create `languageByExtension.ts`:

```ts
import { cpp } from "@codemirror/lang-cpp";
import { css } from "@codemirror/lang-css";
import { go } from "@codemirror/lang-go";
import { html } from "@codemirror/lang-html";
import { java } from "@codemirror/lang-java";
import { javascript } from "@codemirror/lang-javascript";
import { json } from "@codemirror/lang-json";
import { markdown } from "@codemirror/lang-markdown";
import { python } from "@codemirror/lang-python";
import { rust } from "@codemirror/lang-rust";
import { sql } from "@codemirror/lang-sql";
import { vue } from "@codemirror/lang-vue";
import { yaml } from "@codemirror/lang-yaml";
import { StreamLanguage } from "@codemirror/language";
import { r } from "@codemirror/legacy-modes/mode/r";
import { shell } from "@codemirror/legacy-modes/mode/shell";
import type { Extension } from "@codemirror/state";

const shellExtension = StreamLanguage.define(shell);
const rExtension = StreamLanguage.define(r);

export function languageByExtension(path: string): Extension[] {
	const lower = path.toLowerCase();
	if (/\.(ts|tsx)$/.test(lower)) return [javascript({ typescript: true, jsx: lower.endsWith(".tsx") })];
	if (/\.(js|jsx|mjs|cjs)$/.test(lower)) return [javascript({ jsx: lower.endsWith(".jsx") })];
	if (lower.endsWith(".json")) return [json()];
	if (lower.endsWith(".css")) return [css()];
	if (/\.(html|htm)$/.test(lower)) return [html()];
	if (/\.(md|markdown)$/.test(lower)) return [markdown()];
	if (lower.endsWith(".py")) return [python()];
	if (lower.endsWith(".rs")) return [rust()];
	if (lower.endsWith(".go")) return [go()];
	if (/\.(sh|bash|zsh|fish)$/.test(lower)) return [shellExtension];
	if (/\.(c|cpp|cxx|cc|h|hpp|hxx)$/.test(lower)) return [cpp()];
	if (lower.endsWith(".java")) return [java()];
	if (lower.endsWith(".vue")) return [vue()];
	if (/\.(r|rmd)$/.test(lower)) return [rExtension];
	if (/\.(yaml|yml)$/.test(lower)) return [yaml()];
	if (lower.endsWith(".sql")) return [sql()];
	return [];
}
```

- [ ] **Step 5: Implement save keymap**

Create `saveKeymap.ts`:

```ts
import { keymap } from "@codemirror/view";

export function saveKeymap(onSave: () => void) {
	return keymap.of([
		{ key: "Mod-s", preventDefault: true, run: () => { onSave(); return true; } },
	]);
}
```

- [ ] **Step 6: Implement `CodeMirrorEditor.tsx`**

Create a component that recreates the view when `path` changes and dispatches changes to runtime:

```tsx
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { bracketMatching, defaultHighlightStyle, foldGutter, indentOnInput, syntaxHighlighting } from "@codemirror/language";
import { lintGutter } from "@codemirror/lint";
import { highlightSelectionMatches, searchKeymap } from "@codemirror/search";
import { type Extension, EditorState } from "@codemirror/state";
import {
	crosshairCursor,
	drawSelection,
	dropCursor,
	EditorView,
	highlightActiveLine,
	highlightActiveLineGutter,
	highlightSpecialChars,
	keymap,
	lineNumbers,
	rectangularSelection,
} from "@codemirror/view";
import { useEffect, useRef } from "react";
import { flexokiEditorTheme, flexokiHighlighting } from "./extensions/flexokiTheme";
import { languageByExtension } from "./extensions/languageByExtension";
import { saveKeymap } from "./extensions/saveKeymap";

function editorBaseExtensions(): Extension[] {
	return [
		lineNumbers(),
		highlightActiveLineGutter(),
		highlightSpecialChars(),
		history(),
		foldGutter(),
		drawSelection(),
		dropCursor(),
		EditorState.allowMultipleSelections.of(true),
		indentOnInput(),
		syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
		bracketMatching(),
		rectangularSelection(),
		crosshairCursor(),
		highlightActiveLine(),
		highlightSelectionMatches(),
		lintGutter(),
		keymap.of([...defaultKeymap, ...historyKeymap, ...searchKeymap]),
	];
}

type CodeMirrorEditorProps = {
	path: string;
	content: string;
	onChange: (content: string) => void;
	onSave: () => void;
};

export function CodeMirrorEditor({ path, content, onChange, onSave }: CodeMirrorEditorProps) {
	const hostRef = useRef<HTMLDivElement | null>(null);
	const viewRef = useRef<EditorView | null>(null);
	const onChangeRef = useRef(onChange);
	const onSaveRef = useRef(onSave);
	onChangeRef.current = onChange;
	onSaveRef.current = onSave;

	useEffect(() => {
		const host = hostRef.current;
		if (!host) return;
		const view = new EditorView({
			parent: host,
			state: EditorState.create({
				doc: content,
				extensions: [
					...editorBaseExtensions(),
					flexokiEditorTheme,
					flexokiHighlighting,
					...languageByExtension(path),
					saveKeymap(() => onSaveRef.current()),
					EditorView.updateListener.of(update => {
						if (update.docChanged) onChangeRef.current(update.state.doc.toString());
					}),
				],
			}),
		});
		viewRef.current = view;
		return () => {
			view.destroy();
			viewRef.current = null;
		};
	}, [path]);

	useEffect(() => {
		const view = viewRef.current;
		if (!view) return;
		const current = view.state.doc.toString();
		if (current === content) return;
		view.dispatch({ changes: { from: 0, to: current.length, insert: content } });
	}, [content]);

	return <div className="code-editor-host" ref={hostRef} />;
}
```


- [ ] **Step 7: Run editor tests and type check**

Run:

```bash
bun test test/editor/editor-runtime.test.tsx
bun run check:types
```

Expected: PASS.

- [ ] **Step 8: Checkpoint**

Record changed files under `src/components/editor/` and `test/editor/`.

Do not commit unless Dr. Lin asks.

---

## Task 7: Build file tree and editor panel integration

**Files:**
- Create: `src/components/editor/EditorPanel.tsx`
- Create: `src/components/editor/EditorTabStrip.tsx`
- Create: `src/components/editor/EditorToolbar.tsx`
- Create: `src/components/files/FileTree.tsx`
- Create: `src/components/files/FileTreeNode.tsx`
- Modify: `src/components/files/FilePanel.tsx`
- Modify: `src/store/gui-store.tsx`
- Modify: `src/styles/app.css`

- [ ] **Step 1: Wrap app in `EditorRuntimeProvider`**

In `src/store/gui-store.tsx`, import `EditorRuntimeProvider` and wrap children inside `GuiStoreContext.Provider`:

```tsx
return (
	<GuiStoreContext.Provider value={value}>
		<EditorRuntimeProvider>{children}</EditorRuntimeProvider>
	</GuiStoreContext.Provider>
);
```

- [ ] **Step 2: Implement `EditorTabStrip.tsx`**

Use state from props only:

```tsx
type EditorTabStripProps = {
	paths: string[];
	selectedPath: string | null;
	dirtyPaths: string[];
	changedPaths: string[];
	onSelect: (path: string) => void;
	onClose: (path: string) => void;
};

export function EditorTabStrip({ paths, selectedPath, dirtyPaths, changedPaths, onSelect, onClose }: EditorTabStripProps) {
	return (
		<div className="editor-tab-strip" role="tablist" aria-label="Open editor tabs">
			{paths.map(path => {
				const dirty = dirtyPaths.includes(path);
				const changed = changedPaths.includes(path);
				return (
					<button key={path} type="button" role="tab" aria-selected={path === selectedPath} className={path === selectedPath ? "editor-tab active" : "editor-tab"} onClick={() => onSelect(path)}>
						<span className="editor-tab-label">{path}</span>
						{dirty ? <span className="dirty-dot" aria-label="Unsaved changes" /> : null}
						{changed ? <span className="changed-dot" aria-label="Changed on disk" /> : null}
						<span className="editor-tab-close" onClick={event => { event.stopPropagation(); onClose(path); }}>×</span>
					</button>
				);
			})}
		</div>
	);
}
```

- [ ] **Step 3: Implement `EditorToolbar.tsx`**

```tsx
type EditorToolbarProps = {
	canSave: boolean;
	expanded: boolean;
	onSave: () => void;
	onToggleExpanded: () => void;
	onHide: () => void;
};

export function EditorToolbar({ canSave, expanded, onSave, onToggleExpanded, onHide }: EditorToolbarProps) {
	return (
		<div className="editor-toolbar">
			<button type="button" className="panel-btn" disabled={!canSave} onClick={onSave}>Save</button>
			<button type="button" className="panel-btn" onClick={onToggleExpanded}>{expanded ? "Restore" : "Expand"}</button>
			<button type="button" className="panel-btn" onClick={onHide}>×</button>
		</div>
	);
}
```

- [ ] **Step 4: Implement `EditorPanel.tsx`**

Behavior:

- Determine active workspace from `state.activeWorkspaceId`.
- Determine open paths from `state.editor.openPathsByWorkspace[workspaceId] ?? []`.
- Load selected file once if no runtime buffer exists: `ipc.readWorkspaceFile({ workspaceId, path })`.
- On successful load, call `runtime.setBuffer`.
- On change, call `runtime.updateContent` and dispatch `editor_buffer_marked_dirty`.
- On save, call `ipc.writeWorkspaceFile` with `expectedRevision`; on conflict dispatch `editor_file_changed_on_disk`.
- On close dirty tab, use `window.confirm("Discard unsaved changes?")`; if false, keep tab.

Use exact conflict code check:

```ts
const code = error && typeof error === "object" && "code" in error ? String((error as { code: unknown }).code) : "";
if (code === "file_changed_on_disk") { ... }
```

- [ ] **Step 5: Implement file tree node**

`FileTreeNode.tsx` props:

```ts
export type FileTreeEntry = { path: string; isDir: boolean };

type FileTreeNodeProps = {
	entry: FileTreeEntry;
	depth: number;
	expanded: boolean;
	onToggle: (path: string) => void;
	onOpenFile: (path: string) => void;
};
```

Render folder icon `▸`/`▾` for dirs and `•` for files.

- [ ] **Step 6: Implement `FileTree.tsx`**

Behavior:

- Use active workspace.
- Keep `childrenByDir` local state: `Record<string, FileEntry[]>`.
- On mount or workspace change, load root `path: undefined`.
- On expand dir, dispatch `files_tree_toggle_expanded` and load that directory if absent.
- On file click, dispatch `editor_tab_opened`.

Use cache key `path || ""`.

- [ ] **Step 7: Replace `FilePanel.tsx` stub**

```tsx
import { FileTree } from "./FileTree";

export function FilePanel() {
	return (
		<section className="file-panel" aria-label="Files">
			<FileTree />
		</section>
	);
}
```

- [ ] **Step 8: Add editor/file styles**

Add to `src/styles/app.css`:

```css
.editor-panel { min-width: 320px; border-left: 1px solid var(--border); background: var(--surface); display: flex; flex-direction: column; min-height: 0; }
.editor-header { display: flex; align-items: center; border-bottom: 1px solid var(--border); min-height: 36px; }
.editor-tab-strip { display: flex; min-width: 0; overflow-x: auto; flex: 1; }
.editor-tab { display: inline-flex; align-items: center; gap: 6px; max-width: 220px; border: 0; background: transparent; color: var(--text-muted); padding: 6px 10px; cursor: pointer; }
.editor-tab.active { color: var(--text); border-bottom: 2px solid var(--primary); }
.editor-tab-label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dirty-dot { width: 7px; height: 7px; border-radius: 999px; background: var(--primary); }
.changed-dot { width: 7px; height: 7px; border-radius: 999px; background: var(--status-warning); }
.editor-toolbar { display: flex; gap: 4px; padding: 4px; }
.code-editor-host { height: 100%; min-height: 0; }
.file-tree { font-size: 13px; }
.file-tree-row { display: flex; align-items: center; gap: 6px; width: 100%; border: 0; background: transparent; color: var(--text); padding: 4px 8px; text-align: left; }
.file-tree-row:hover { background: var(--hover); }
```

Use existing CSS variables if names differ; keep the class names stable.

- [ ] **Step 9: Run targeted checks**

Run:

```bash
bun run check:types
bun test test/reducer test/ipc test/editor
```

Expected: PASS.

- [ ] **Step 10: Checkpoint**

Record changed editor/file component files and CSS.

Do not commit unless Dr. Lin asks.

---

## Task 8: Build terminal runtime and xterm components

**Files:**
- Create: `src/components/terminal/terminal-runtime.tsx`
- Create: `src/components/terminal/XtermView.tsx`
- Create: `src/components/terminal/TerminalTabStrip.tsx`
- Create: `src/components/terminal/TerminalToolbar.tsx`
- Modify: `src/components/terminal/TerminalPanel.tsx`
- Modify: `src/store/gui-store.tsx`
- Create: `test/terminal/terminal-runtime.test.tsx`
- Modify: `src/styles/app.css`

- [ ] **Step 1: Implement terminal runtime context**

Create `terminal-runtime.tsx` with:

```tsx
import { createContext, type ReactNode, useContext, useMemo, useRef } from "react";

type TerminalOutputEvent = { workspaceId: string; tabId: string; data: string };

type TerminalRuntime = {
	subscribe: (workspaceId: string, tabId: string, handler: (data: string) => void) => () => void;
	appendOutput: (event: TerminalOutputEvent) => void;
};

const TerminalRuntimeContext = createContext<TerminalRuntime | null>(null);

export function TerminalRuntimeProvider({ children }: { children: ReactNode }) {
	const subscribers = useRef(new Map<string, Set<(data: string) => void>>());
	const queued = useRef(new Map<string, string[]>());
	const raf = useRef<number | null>(null);

	const runtime = useMemo<TerminalRuntime>(() => {
		const key = (workspaceId: string, tabId: string) => `${workspaceId}\u0000${tabId}`;
		const flush = () => {
			raf.current = null;
			for (const [entryKey, chunks] of queued.current) {
				queued.current.delete(entryKey);
				const text = chunks.join("");
				for (const handler of subscribers.current.get(entryKey) ?? []) handler(text);
			}
		};
		return {
			subscribe(workspaceId, tabId, handler) {
				const entryKey = key(workspaceId, tabId);
				const set = subscribers.current.get(entryKey) ?? new Set();
				set.add(handler);
				subscribers.current.set(entryKey, set);
				return () => {
					set.delete(handler);
					if (set.size === 0) subscribers.current.delete(entryKey);
				};
			},
			appendOutput(event) {
				const entryKey = key(event.workspaceId, event.tabId);
				const chunks = queued.current.get(entryKey) ?? [];
				chunks.push(event.data);
				queued.current.set(entryKey, chunks);
				if (raf.current === null) raf.current = requestAnimationFrame(flush);
			},
		};
	}, []);

	return <TerminalRuntimeContext.Provider value={runtime}>{children}</TerminalRuntimeContext.Provider>;
}

export function useTerminalRuntime() {
	const value = useContext(TerminalRuntimeContext);
	if (!value) throw new Error("useTerminalRuntime must be used inside TerminalRuntimeProvider");
	return value;
}
```

- [ ] **Step 2: Wire runtime event listener**

Inside `TerminalRuntimeProvider`, add an effect that listens for `omp-terminal-output` and calls `appendOutput`:

```tsx
useEffect(() => {
	const handler = (event: Event) => {
		const detail = (event as CustomEvent).detail;
		if (!detail || detail.type !== "terminal_output") return;
		runtime.appendOutput({ workspaceId: detail.workspaceId, tabId: detail.tabId, data: detail.data });
	};
	window.addEventListener("omp-terminal-output", handler);
	return () => window.removeEventListener("omp-terminal-output", handler);
}, [runtime]);
```

- [ ] **Step 3: Wrap app in `TerminalRuntimeProvider`**

In `src/store/gui-store.tsx`, nest providers:

```tsx
<GuiStoreContext.Provider value={value}>
	<EditorRuntimeProvider>
		<TerminalRuntimeProvider>{children}</TerminalRuntimeProvider>
	</EditorRuntimeProvider>
</GuiStoreContext.Provider>
```

- [ ] **Step 4: Write terminal runtime test**

Create `test/terminal/terminal-runtime.test.tsx` to verify RAF coalescing:

```tsx
import { describe, expect, test } from "bun:test";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { TerminalRuntimeProvider, useTerminalRuntime } from "../../src/components/terminal/terminal-runtime";

function Harness({ onRuntime }: { onRuntime: (runtime: ReturnType<typeof useTerminalRuntime>) => void }) {
	const runtime = useTerminalRuntime();
	onRuntime(runtime);
	return null;
}

describe("terminal runtime", () => {
	test("coalesces output chunks", async () => {
		const container = document.createElement("div");
		document.body.appendChild(container);
		let runtime: ReturnType<typeof useTerminalRuntime> | undefined;
		const chunks: string[] = [];
		await act(async () => {
			createRoot(container).render(<TerminalRuntimeProvider><Harness onRuntime={value => (runtime = value)} /></TerminalRuntimeProvider>);
		});
		const unsubscribe = runtime!.subscribe("w1", "tab-1", data => chunks.push(data));
		runtime!.appendOutput({ workspaceId: "w1", tabId: "tab-1", data: "hel" });
		runtime!.appendOutput({ workspaceId: "w1", tabId: "tab-1", data: "lo" });
		await new Promise(requestAnimationFrame);
		expect(chunks).toEqual(["hello"]);
		unsubscribe();
		container.remove();
	});
});
```

> **Scrollback preservation (spec §5.8):** `XtermView` instances persist across tab switches — the parent `TerminalPanel` keeps all tab views mounted and hides inactive ones with `display: none`. The `Terminal` instance and its scrollback survive. The `useEffect` cleanup (Terminal disposal) runs only when the tab is actually closed, not when it becomes inactive.

- [ ] **Step 5: Implement xterm view**

Create `XtermView.tsx`:

```tsx
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { WebLinksAddon } from "@xterm/addon-web-links";
import "@xterm/xterm/css/xterm.css";
import { useEffect, useRef } from "react";
import { useTerminalRuntime } from "./terminal-runtime";

type XtermViewProps = {
	workspaceId: string;
	tabId: string;
	onInput: (data: string) => void;
	onResize: (cols: number, rows: number) => void;
};

export function XtermView({ workspaceId, tabId, onInput, onResize }: XtermViewProps) {
	const hostRef = useRef<HTMLDivElement | null>(null);
	const runtime = useTerminalRuntime();

	useEffect(() => {
		const host = hostRef.current;
		if (!host) return;
		const terminal = new Terminal({ convertEol: true, cursorBlink: true, scrollback: 1000, theme: { background: "#100f0f", foreground: "#cecdc3" } });
		const fit = new FitAddon();
		terminal.loadAddon(fit);
		terminal.loadAddon(new WebLinksAddon());
		terminal.open(host);
		fit.fit();
		onResize(terminal.cols, terminal.rows);
		const inputDisposable = terminal.onData(onInput);
		const unsubscribe = runtime.subscribe(workspaceId, tabId, data => terminal.write(data));
		const observer = new ResizeObserver(() => {
			fit.fit();
			onResize(terminal.cols, terminal.rows);
		});
		observer.observe(host);
		return () => {
			observer.disconnect();
			unsubscribe();
			inputDisposable.dispose();
			terminal.dispose();
		};
	}, [runtime, workspaceId, tabId, onInput, onResize]);

	return <div className="xterm-host" ref={hostRef} />;
}
```

- [ ] **Step 6: Implement tab strip and toolbar**

`TerminalTabStrip.tsx`:

```tsx
import type { TerminalTabState } from "../../acp/types";

type TerminalTabStripProps = {
	tabs: TerminalTabState[];
	activeTabId: string | null;
	onSelect: (tabId: string) => void;
	onClose: (tabId: string) => void;
};

export function TerminalTabStrip({ tabs, activeTabId, onSelect, onClose }: TerminalTabStripProps) {
	return <div className="terminal-tab-strip" role="tablist" aria-label="Terminal tabs">
		{tabs.map(tab => <button key={tab.tabId} type="button" className={tab.tabId === activeTabId ? "terminal-tab active" : "terminal-tab"} onClick={() => onSelect(tab.tabId)}>
			<span>{tab.label}</span>
			{tab.status === "exited" ? <span className="terminal-exit">[{tab.code ?? "?"}]</span> : null}
			<span className="terminal-tab-close" onClick={event => { event.stopPropagation(); onClose(tab.tabId); }}>×</span>
		</button>)}
	</div>;
}
```

`TerminalToolbar.tsx`:

```tsx
type TerminalToolbarProps = {
	expanded: boolean;
	onNewTab: () => void;
	onToggleExpanded: () => void;
	onCloseAll: () => void;
};

export function TerminalToolbar({ expanded, onNewTab, onToggleExpanded, onCloseAll }: TerminalToolbarProps) {
	return <div className="terminal-toolbar">
		<button type="button" className="panel-btn" onClick={onNewTab}>+</button>
		<button type="button" className="panel-btn" onClick={onToggleExpanded}>{expanded ? "Restore" : "Expand"}</button>
		<button type="button" className="panel-btn" onClick={onCloseAll}>×</button>
	</div>;
}
```

- [ ] **Step 7: Replace `TerminalPanel.tsx` stub**

Implement behavior:

- Use active workspace.
- If no tabs and panel open, create one tab when user clicks `+`; do not auto-spawn a PTY on mere visibility toggle.
- Generate tab IDs as `tab-${Date.now()}-${Math.random().toString(36).slice(2)}`.
- On new tab: dispatch `terminal_tab_added`, call `ipc.terminalCreate`, then keep status running.
- On input: call `ipc.terminalInput`.
- On resize: call `ipc.terminalResize`.
- On close tab: call `ipc.terminalClose`, then dispatch `terminal_tab_closed`.
- On close all: close each tab, dispatch closes, then set `terminal_panel_visibility_set` false.
- **Tab rendering (spec §5.8 scrollback preservation):** Render ALL open tabs' `XtermView` instances. Hide inactive ones with `style={{ display: tab.tabId === activeTabId ? undefined : "none" }}`. This preserves each Terminal's scrollback across tab switches. Only closing a tab (dispatching `terminal_tab_closed`) unmounts and disposes its `XtermView`. Hiding the terminal panel via `Cmd+J` or the toolbar toggle does NOT unmount any `XtermView`.

- [ ] **Step 8: Add terminal styles**

Add to `src/styles/app.css`:

```css
.terminal-panel { border-top: 1px solid var(--border); background: #100f0f; min-height: 0; display: flex; flex-direction: column; }
.terminal-panel.expanded { position: absolute; inset: 0; z-index: 20; }
.terminal-header { display: flex; align-items: center; min-height: 34px; border-bottom: 1px solid var(--border); background: var(--surface); }
.terminal-tab-strip { display: flex; flex: 1; min-width: 0; overflow-x: auto; }
.terminal-tab { border: 0; background: transparent; color: var(--text-muted); padding: 6px 10px; display: inline-flex; gap: 6px; align-items: center; }
.terminal-tab.active { color: var(--text); border-bottom: 2px solid var(--primary); }
.terminal-toolbar { display: flex; gap: 4px; padding: 4px; }
.xterm-host { height: 100%; width: 100%; min-height: 0; padding: 8px 10px; box-sizing: border-box; }
```

- [ ] **Step 9: Run terminal tests and type check**

Run:

```bash
bun test test/terminal/terminal-runtime.test.tsx
bun run check:types
```

Expected: PASS.

- [ ] **Step 10: Checkpoint**

Record terminal runtime/component/CSS files.

Do not commit unless Dr. Lin asks.

---

## Task 9: Wire shell layout, toolbar controls, and keyboard shortcuts

**Files:**
- Modify: `src/components/layout/ShellLayout.tsx`
- Modify: `src/components/layout/TopToolbar.tsx`
- Modify: `src/styles/app.css`
- Modify: `src/acp/reducer.ts` if `toggle_terminal` compatibility can now be removed

- [ ] **Step 1: Update `ShellLayout.tsx` imports**

Replace `FilePanel` center import with `EditorPanel`. Keep `FilePanel` only in right sidebar.

```tsx
import { EditorPanel } from "../editor/EditorPanel";
import { TerminalPanel } from "../terminal/TerminalPanel";
```

- [ ] **Step 2: Implement center workbench layout**

Replace the current `<main className="center-stack">` content with:

```tsx
<main className="center-workbench" aria-label="Agent workspace">
	<div className="center-top-region">
		<div className="chat-region">
			<ChatPane />
		</div>
		<EditorPanel />
	</div>
	<TerminalPanel />
</main>
```

`EditorPanel` and `TerminalPanel` return `null` when closed.

- [ ] **Step 3: Add toolbar buttons**

In `TopToolbar.tsx`, replace terminal toggle dispatch with:

```tsx
<button type="button" className="toolbar-btn" onClick={() => dispatch({ type: "editor_panel_toggled" })}>
	Files
</button>
<button type="button" className="toolbar-btn" onClick={() => dispatch({ type: "terminal_panel_toggled" })}>
	Term
</button>
```

Remove `toggle_terminal` caller. After this compiles, remove `toggle_terminal` from `GuiAction` and reducer if no other code uses it.

- [ ] **Step 4: Add global keyboard shortcuts**

Create a `useGlobalPanelShortcuts` hook inside `ShellLayout.tsx`:

```tsx
function useGlobalPanelShortcuts() {
	const { dispatch } = useGuiStore();
	useEffect(() => {
		const onKeyDown = (event: KeyboardEvent) => {
			const mod = event.metaKey || event.ctrlKey;
			if (!mod) return;
			if (event.shiftKey && event.key.toLowerCase() === "e") {
				event.preventDefault();
				dispatch({ type: "editor_panel_toggled" });
			}
			if (!event.shiftKey && event.key.toLowerCase() === "j") {
				event.preventDefault();
				dispatch({ type: "terminal_panel_toggled" });
			}
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [dispatch]);
}
```

Call it inside `DesktopShell`.

- [ ] **Step 5: Add split layout CSS**

Add:

```css
.center-workbench { position: relative; display: flex; flex-direction: column; min-width: 0; min-height: 0; overflow: hidden; }
.center-top-region { display: flex; flex: 1; min-width: 0; min-height: 0; overflow: hidden; }
.chat-region { flex: 1 1 auto; min-width: 360px; min-height: 0; overflow: hidden; }
.center-top-region > .editor-panel { flex: 0 0 min(50%, 720px); }
.terminal-panel { flex: 0 0 300px; }
```

The drag splitter can ship in a later polish task only if all acceptance criteria already pass; v1 must persist state slots but can use fixed default sizes.

- [ ] **Step 6: Run type check**

Run:

```bash
bun run check:types
```

Expected: PASS.

- [ ] **Step 7: Checkpoint**

Record layout and toolbar changes.

Do not commit unless Dr. Lin asks.

---

## Task 10: End-to-end verification and cleanup

**Files:**
- Modify: only files required by failures found in this task

- [ ] **Step 1: Run frontend reducer, IPC, editor, terminal tests**

Run:

```bash
bun test test/reducer test/ipc test/store test/editor test/terminal
```

Expected: PASS.

- [ ] **Step 2: Run all frontend tests**

Run:

```bash
bun test --parallel
```

Expected: PASS.

- [ ] **Step 3: Run type and lint checks**

Run:

```bash
bun run check
```

Expected: PASS.

- [ ] **Step 4: Run Rust tests**

Run:

```bash
cd src-tauri && cargo test
```

Expected: PASS.

- [ ] **Step 5: Manual app smoke**

Run:

```bash
bun run dev:app
```

Manual checks:

1. Open a workspace.
2. Open right-sidebar Files tab.
3. Expand a directory and open a text file.
4. Edit text, save, close, reopen, and verify saved content appears.
5. Modify the same file outside the editor, try saving stale editor content, and verify conflict banner appears.
6. Open terminal panel.
7. Create terminal tab.
8. Run `echo hello`.
9. Hide terminal with `Cmd+J`, show it again, and verify the PTY tab remains.
10. Close terminal tab and verify no visible running tab remains.
11. Close workspace while terminal is open and verify app remains responsive.

- [ ] **Step 6: Verify no orphan process in manual smoke**

Use Activity Monitor or a platform-appropriate process view to confirm no stray child shell remains after closing terminal tab/workspace. Do not add shell-based verification to automated plan unless Dr. Lin asks for process-inspection scripts.

- [ ] **Step 7: Cleanup**

Remove:

- unused imports;
- compatibility `toggle_terminal` action if no caller remains;
- temporary comments that repeat the code;
- development-only console logging.

- [ ] **Step 8: Final check**

Run:

```bash
bun run check && bun test --parallel
```

Expected: PASS.

Then run:

```bash
cd src-tauri && cargo test
```

Expected: PASS.

- [ ] **Step 9: Handoff summary**

Report:

```text
Implemented:
- reducer/editor/terminal state
- revision-aware workspace file read/write
- CodeMirror editor panel
- lazy file tree
- Rust PTY terminal backend
- xterm terminal panel
- terminal_output runtime routing outside reducer

Verified:
- exact Bun test commands and PASS/FAIL output
- exact Rust test command and PASS/FAIL output
- manual smoke checks performed
```

Do not claim success without observed command output.

---

## Self-review

### Spec coverage

- Layout contract: Task 9 implements center workbench, editor right of chat, bottom terminal dock, toolbar toggles, and keyboard shortcuts. **v1 note:** Split sizes are stored in `GuiState` with fixed defaults; the draggable splitter handle is deferred to a later polish task per Task 9 Step 5.
- Editor state ownership: Task 2 adds serializable `files` and `editor`; Task 6 keeps buffers/revisions in runtime context.
- File tree integration: Task 7 implements lazy tree and opens editor tabs.
- Explicit save + conflict detection: Task 4 adds revision-aware Rust file commands; Task 7 handles dirty state and conflict UI.
- Diff integration: Plan leaves `DiffView` untouched and does not parse `rawOutput` as authority.
- File-open security: Task 4 keeps Rust path validation; Task 7 opens through IPC only.
- Terminal backend: Task 5 adds `portable-pty`, registry, commands, validation, and cleanup.
- Terminal output routing: Task 3 and Task 8 route `terminal_output` outside reducer.
- WebView/IPC isolation: Task 5 updates command registration/capabilities for main window commands.
- Performance: Task 8 RAF-batches output; Task 7 lazy-loads tree entries; Task 6 keeps editor runtime separate.
- Testing: Tasks 2–5, 6, 8, and 10 define reducer, IPC, runtime, Rust, and manual checks.

### Type consistency

- State names match the spec: `files`, `editor`, `terminal`, `openPathsByWorkspace`, `dirtyPathsByWorkspace`, `changedOnDiskPathsByWorkspace`, `tabsByWorkspace`, `activeTabByWorkspace`.
- IPC names match the spec: `terminalCreate`, `terminalInput`, `terminalResize`, `terminalClose`, `listWorkspaceFiles`, `readWorkspaceFile`, `writeWorkspaceFile`.
- Backend event names match the spec: `terminal_output`, `terminal_exit`.

### Known implementation cautions

- `portable-pty` trait method names may differ slightly from the pseudocode. Preserve the behavior contract even if the exact API calls need adjustment.
- Tauri capability syntax may require generated permission identifiers rather than bare command names. Use the generated schema and keep terminal commands scoped to the main window.
- The plan intentionally avoids commit steps because `AGENTS.md` forbids committing unless Dr. Lin explicitly asks.
