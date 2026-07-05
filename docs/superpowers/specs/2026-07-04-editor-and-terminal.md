# Editor and Terminal Panels — Design Spec

**Date**: 2026-07-04
**Status**: Draft (revised after design review)
**Authors**: Dr. Lin & Mr. Spock
**Supersedes**: `ARCHITECTURE.md` §151-156 (Known Uncertainties for editor and terminal)
**Source of truth after approval**: this file + `docs/superpowers/plans/2026-07-04-editor-and-terminal.md` (companion plan, not yet written)

---

## 1. Goal

Add two first-class panels to the desktop shell's center workbench:

1. **Editor panel** — a multi-tab read/write file viewer and editor using CodeMirror 6. Users open files from the right-sidebar `files` tree, tool-card file paths, or later explicit user-picked file grants.
2. **Terminal panel** — a multi-tab interactive shell using xterm.js, backed by per-workspace Rust PTY sessions.

Both panels are local GUI affordances. ACP remains the desktop app's product and protocol boundary. The panels must not duplicate agent behavior, MCP, plugin, slash-command, model, or session logic.

## 2. Non-Goals

- Inline diff vs `git HEAD`. The existing `DiffView` (`src/components/tools/DiffView.tsx`) remains the tool-card diff renderer.
- Replacing the right-sidebar Git panel. The right-sidebar Git/Files tabs stay; the Files tab opens files into the editor panel instead of inlining file contents.
- WebView-based editors or terminals. Editor and terminal render inside the main app WebView.
- Browser preview, HTML preview, embedded stats, or Inspect capture. Those follow the browser/WebView addendum.
- VS Code-style workspace trust prompts. Workspace selection already gates access through `openWorkspaceFlow`; trust prompts are deferred.
- Terminal persistence across app restarts. Terminal output and PTY sessions are runtime state only.

## 3. Layout

Match the visible geometry of the OpenChamber screenshot, not OpenChamber's opencode-specific runtime architecture.

```text
desktop-shell
├── TopToolbar
├── WorkspaceTree                         // left rail
├── center-workbench
│   ├── top-region                        // horizontal split
│   │   ├── ChatPane                      // composer remains here
│   │   └── EditorPanel                   // optional, right of chat
│   └── BottomTerminalDock                // optional, spans chat + editor only
└── RightSidebar                          // git/files, independent of editor
```

### 3.1 Layout contract

- The **center workbench** has two nested splits:
  - A horizontal split in the top region: `ChatPane | EditorPanel`.
  - A vertical dock split below the top region: `BottomTerminalDock`.
- `editor.open === false`: top region contains only chat.
- `editor.open === true`: editor sits right of chat. The right sidebar remains a separate column to the right of the center workbench.
- `terminal.open === false`: no bottom dock is shown. Existing PTY tabs, if any, stay alive.
- `terminal.open === true`: terminal dock spans the full width of the center workbench (`chat + editor`) and never covers the right sidebar.
- `terminal.expanded === true`: terminal fills the center workbench below the top toolbar as an overlay/dock-fullscreen. Left rail, top toolbar, and right sidebar remain visible. This follows OpenChamber's `BottomTerminalDock` behavior more closely than a fixed 30/70 split.
- Split sizes are persisted in `GuiState`, clamped by min/max values, and resettable by user action.

Recommended initial split values:

| Split | Default | Minimum | Maximum |
| --- | ---: | ---: | ---: |
| Chat width when editor is open | 50% of center top region | 360 px | center width - 320 px |
| Editor width | remaining top-region width | 320 px | center width - 360 px |
| Terminal height | 300 px | 180 px | 60% of center workbench height |

### 3.2 Toolbar controls

**Editor panel toolbar** (top of editor column, left to right):

- Chat/editor splitter handle:
  - draggable vertical separator between chat and editor
  - keyboard-accessible separator semantics
  - double-click resets to the default split
  - optional chevron button collapses/restores the editor
- Tab strip: `[path/to/file.ts] [another.md] [+]`
- Save button: enabled only when the active tab is dirty.
- Expand panel button: toggles `editor.expanded`. Expanded editor shrinks chat to its minimum width and takes the remaining top-region width.
- Hide panel button: sets `editor.open = false` and **preserves tabs and buffers**. It does not close tabs.
- Optional in the plan: file-type icon and breadcrumb.

Closing tabs is separate from hiding the panel:

- Closing one clean tab removes that tab.
- Closing one dirty tab prompts before discarding the buffer.
- Closing all editor tabs is a separate menu action, not the toolbar hide button.

**Terminal panel toolbar** (top of terminal dock, left to right):

- Tab strip: `[zsh — ~] [Terminal 2]`
- New tab button: creates a new PTY session bound to the active workspace's cwd.
- Expand terminal button: toggles `terminal.expanded`. Expanded terminal fills the center workbench below the top toolbar.
- Close current tab button: terminates only the active PTY tab.
- Close terminal panel button: closes all terminal tabs for the active workspace and terminates their PTYs.
- Optional in the plan: shell picker, restart tab, clear buffer.

Hiding and closing differ:

- Top toolbar terminal toggle and `Cmd/Ctrl+J` show or hide the dock. They do not kill PTYs.
- The terminal toolbar close button kills PTYs for the active workspace's terminal tabs.

**Top toolbar** (`TopToolbar.tsx`) gains two buttons:

- Editor toggle: sets `editor.open = !editor.open`. Default off.
- Terminal toggle: sets `terminal.open = !terminal.open`. Default off, matching the current prototype's `terminalOpen: false`.

### 3.3 Keyboard shortcuts

| Action | Shortcut | Scope |
| --- | --- | --- |
| Toggle editor visibility | `Cmd/Ctrl+Shift+E` | Global |
| Toggle terminal visibility | `Cmd/Ctrl+J` | Global |
| New terminal tab | `Cmd/Ctrl+Shift+T` | Terminal open/focused |
| Close current editor/terminal tab | `Cmd/Ctrl+W` | Editor or terminal focused |
| Next/previous tab | `Cmd/Ctrl+Alt+→/←` | Tab strip focused |
| Save dirty file | `Cmd/Ctrl+S` | Editor focused |
| Find in file | `Cmd/Ctrl+F` | Editor focused |
| Go to line | `Cmd/Ctrl+G` | Editor focused |

## 4. Editor Panel — CodeMirror 6

### 4.1 Library choices

| Package | Why |
| --- | --- |
| `@codemirror/state` | `EditorState`, compartments |
| `@codemirror/view` | `EditorView` |
| `@codemirror/commands` | history, default keymap |
| `@codemirror/language` | language registry, syntax highlighting, `StreamLanguage` for legacy modes |
| `@codemirror/lang-javascript` | static import for JS/JSX/TS/TSX |
| `@codemirror/lang-json` | static import |
| `@codemirror/lang-css` | static import |
| `@codemirror/lang-html` | static import |
| `@codemirror/lang-markdown` | static import |
| `@codemirror/lang-python` | static import |
| `@codemirror/lang-rust` | static import |
| `@codemirror/lang-go` | static import |
| `@codemirror/lang-cpp` | static import for C/C++ (`.c` `.cpp` `.cxx` `.cc` `.h` `.hpp` `.hxx`) |
| `@codemirror/lang-java` | static import (`.java`) |
| `@codemirror/lang-vue` | static import (`.vue`) |
| `@codemirror/lang-yaml` | static import (`.yaml` `.yml`) |
| `@codemirror/lang-sql` | static import (`.sql`) |
| `@codemirror/legacy-modes` | shell (`.sh` `.bash` `.zsh` `.fish`) and R (`.r` `.rmd`) via `StreamLanguage.define()` |
| `@codemirror/language-data` | fallback for unknown extensions |
| `@codemirror/search` | in-editor search panel |
| `@codemirror/lint` | diagnostics host; v1 emits no diagnostics |
| `@lezer/highlight` | Flexoki-style tag highlighter |

Static imports are acceptable for a desktop bundle. `@codemirror/lang-typescript` does not exist as a separate package — TypeScript/JSX support is provided by `@codemirror/lang-javascript` with `{ typescript: true, jsx: true }` options. Shell and R use `@codemirror/legacy-modes` via `StreamLanguage.define()` because no native CM6 language package exists for them. If bundle size becomes a measured problem, language extensions can be converted into lazy chunks.

Do not adopt Monaco. It brings a larger bundle, a separate LSP model, and a separate keymap system. Do not adopt TipTap, Slate, or ProseMirror; they solve rich-text editing, not source editing.

### 4.2 State ownership

`GuiState` owns serializable shell state. Runtime React contexts own non-serializable editor and terminal instances.

```ts
// appended to GuiState — see §11 for migration notes
files: {
  expandedPathsByWorkspace: Record<WorkspaceId, string[]>;
};

editor: {
  open: boolean;
  expanded: boolean;
  sizePx: number; // chat column width in the top-region split
  openPathsByWorkspace: Record<WorkspaceId, string[]>;
  selectedPathByWorkspace: Record<WorkspaceId, string | null>;
  dirtyPathsByWorkspace: Record<WorkspaceId, string[]>;
  changedOnDiskPathsByWorkspace: Record<WorkspaceId, string[]>;
};

terminal: {
  open: boolean;
  expanded: boolean;
  heightPx: number;
  tabsByWorkspace: Record<WorkspaceId, TerminalTabState[]>;
  activeTabByWorkspace: Record<WorkspaceId, string | null>;
};
```

Editor runtime context owns:

- `EditorView` refs
- CodeMirror compartments
- in-memory buffer text
- last saved snapshot hash/revision
- pending load/save state
- request cancellation flags

Do not put `EditorView`, `EditorState`, xterm instances, `FitAddon`, PTY output chunks, or DOM refs into `GuiState`.

### 4.3 File-tree integration

- The right-sidebar `files` tab (`RightSidebar.tsx` → `FilePanel.tsx`) becomes a real lazy tree backed by `list_workspace_files`.
- Clicking a file calls `openEditorTab(workspaceId, path)`.
- `editor_tab_opened` behavior:
  - If the path is absent, append it to `editor.openPathsByWorkspace[workspaceId]` and select it.
  - If the path is already open, select it without reordering the tab strip.
  - Opening the first tab sets `editor.open = true`.
- `files.expandedPathsByWorkspace[workspaceId]` stores tree expansion state. Tree entries remain component-local cache, not global reducer state.
- The file tree should borrow OpenChamber's useful behavior, not its store architecture: normalize paths, dedupe expansions, sanitize persisted state, and keep a small per-workspace cache so closing/reopening the sidebar does not blank the tree.

### 4.4 Editor instance lifecycle

- One `EditorView` exists per open tab after the tab has loaded.
- Closing a tab destroys its `EditorView` and removes runtime buffers.
- Closing a workspace forcibly destroys all editor views for that workspace.
- Switching tabs keeps inactive tabs mounted but hidden with `display: none`. This preserves undo/selection state and avoids reparsing files on every switch.
- If memory usage becomes a measured problem, the plan may switch to lazy remounting for inactive clean tabs. The v1 default keeps open tabs warm.

### 4.5 Save semantics and conflict detection

Dr. Lin picked explicit save. The contract is:

1. Editor buffers are local UI state. The agent never sees unsaved buffers.
2. `Cmd/Ctrl+S` and the editor save button dispatch one `write_workspace_file` IPC call for the active tab.
3. Each successful read records a file revision in the editor runtime. The revision is a content hash or an equivalent Rust-provided `(mtime, size, hash)` token.
4. `write_workspace_file` accepts an optional `expectedRevision` and rejects the write with `file_changed_on_disk` when the file changed after the editor loaded it.
5. On successful save, the runtime updates the saved snapshot/revision, clears the dirty marker, and clears the changed-on-disk marker for that path.
6. On `file_changed_on_disk`, the editor keeps the user's buffer, marks the tab, and shows a banner with `Reload from disk`, `Overwrite`, and `Keep editing`.
7. Closing a dirty tab prompts before discarding the buffer. There is no global `skipDirtyPrompt` in v1.

The current Rust command accepts only `{ workspace_id, path, content }`. The implementation plan must extend the frontend wrapper and Rust request type to support revision-aware writes before claiming reliable conflict detection. If the plan chooses not to implement revisions in v1, this spec's conflict behavior must be explicitly downgraded before implementation starts.

### 4.6 Diff integration with tool cards

Tool-card edit results still arrive through ACP tool updates. `DiffView` renders those diffs inline. The editor panel does not auto-apply tool diffs and does not replace ACP-reported diffs with local filesystem diffs.

The editor may mark an already-open dirty tab as changed on disk only when it has a reliable path/revision signal:

1. A structured ACP tool update includes a workspace-relative path.
2. A save attempt detects a revision mismatch.
3. A user explicitly reloads or refocuses a file and the revision differs.

Do not parse arbitrary `rawOutput` diff text as the authoritative source of changed paths.

### 4.7 File-open security

- Rust validation is the security boundary. Frontend tree membership is not.
- All reads and writes go through `read_workspace_file` and `write_workspace_file`, which validate paths with `normalize_child_path` (`src-tauri/src/security.rs`).
- File tree requests go through `list_workspace_files`, which also validates the relative path.
- v1 has no arbitrary path text input.
- Editor may open:
  1. paths returned by the file tree;
  2. workspace-relative paths from tool cards when `read_workspace_file` accepts them;
  3. future user-picked files only through explicit native-dialog grants.
- Directory clicks expand or collapse tree nodes. The UI never expands `..` and never follows symlinks outside the workspace.

## 5. Terminal Panel — xterm.js + Rust PTY

### 5.1 Library choices

| Package | Why |
| --- | --- |
| `@xterm/xterm` | terminal renderer |
| `@xterm/addon-fit` | resize-to-container |
| `@xterm/addon-web-links` | clickable URLs |
| `@xterm/addon-webgl` (optional) | GPU renderer if measured scrollback performance needs it |

Do not use `ghostty-web` in this prototype. OpenChamber needs its renderer; `omp-desktop` needs a smaller and more boring terminal surface.

### 5.2 Rust PTY backend

Use `portable-pty` for per-workspace PTY tabs.

Cargo dependency:

```toml
portable-pty = "0.8"
```

New Rust module: `src-tauri/src/terminal.rs`.

The exact trait-object fields must follow `portable-pty`'s ownership model during implementation. This pseudocode defines responsibilities, not final trait bounds:

```rust
pub struct TerminalSession {
    pub workspace_id: String,
    pub tab_id: String,
    pub writer: Arc<Mutex<Box<dyn Write + Send>>>,
    pub child: Box<dyn portable_pty::Child + Send>,
    pub reader_task: tokio::task::JoinHandle<()>,
    pub cols: u16,
    pub rows: u16,
    pub cwd: PathBuf,
}

pub struct TerminalRegistry {
    // workspace_id -> tab_id -> TerminalSession
    map: HashMap<String, HashMap<String, TerminalSession>>,
}
```

`TerminalRegistry` owns create, input, resize, close, and close-workspace operations. Missing workspace/tab close requests are idempotent and return `Ok(())` after no-op cleanup.

### 5.3 Rust concurrency contract

Terminal code must not deadlock or block the async runtime.

- Never hold the `TerminalRegistry` mutex across PTY read, child wait, event emit, or blocking I/O.
- All terminal commands follow a **split lock pattern**: acquire the registry lock only long enough to manipulate the session map, then release it before any blocking syscall.

| Operation | Lock phase (short) | Outside lock (blocking) |
|-----------|-------------------|----------------------|
| `terminal_create` | `validate()` checks capacity | `spawn_pty()` opens PTY, spawns child |
| `terminal_close` | `remove_session()` extracts session from map | `reap_terminal_session()` calls `child.kill()` + `child.wait()` |
| `stop_workspace` | `remove_workspace_sessions()` extracts all sessions | `reap_terminal_session()` per session |
| `RunEvent::Exit` | `drain_all()` extracts all sessions | `reap_terminal_session()` per session |
| `terminal_resize` | `resize()` calls `master.resize()` (fast ioctl, µs) | — (pragmatic exception: ioctl is near-instant) |

- `TerminalRegistry` provides map-only methods (`remove_session`, `remove_workspace_sessions`, `drain_all`) that extract sessions without killing. The free function `reap_terminal_session(session)` performs `kill()` + `wait()` and must be called outside the registry lock.
- Convenience wrappers (`close`, `close_workspace`, `close_all`) call remove + reap internally. They are safe for tests and non-latency-sensitive callers. **Tauri commands and the Exit hook must use the split pattern**, not the convenience wrappers.
- Output reader tasks own only reader handles, the workspace/tab ids, and an `AppHandle`. They must not lock the registry while emitting output chunks.
- Writer access is serialized per tab. `terminal_input` must not write after `terminal_close` has removed the tab.
- `terminal_close` uses `spawn_blocking` to reap the child so the tokio executor is not blocked during `wait()`.
- Duplicate close is safe. A close racing with process exit must produce one final visible `terminal_exit` state and no panic.
- portable-pty calls `libc::setsid()` in the child's `pre_exec` hook before exec'ing the shell, making the child its own process group leader. `killpg(pid, SIGKILL)` kills the child and all descendants that haven't called `setsid`/`setpgid` themselves. No parent-side `setpgid` is needed — `setsid` is race-free because it runs in the child before exec.
- Each PTY session has a child watcher thread that polls `try_wait()` every 100ms. When the child exits naturally, the watcher emits `terminal_exit` with the real exit code and sets an `exited` flag. When `reap_terminal_session` is called for explicit close, it checks the `exited` flag and skips `kill()`+`wait()` if the watcher already reaped. Exactly one `terminal_exit` event per session.

### 5.4 IPC surface

All commands require the main app WebView. In Tauri 2, app-defined commands (`#[tauri::command]`) are **not** gated by the capability ACL — that system only restricts plugin/core commands. App commands are reachable from any webview that shares the app's invoke handler. To isolate future browser/preview webviews, they must be created in a separate webview that does NOT share the app's `invoke_handler` registration, or `invoke` must be unavailable in their context. The `capabilities/default.json` documents this architectural decision.

| Command | Args | Returns |
| --- | --- | --- |
| `terminal_create` | `{ workspaceId, tabId, cols, rows, shell?, cwd? }` | `{ shell, pid }` |
| `terminal_input` | `{ workspaceId, tabId, data }` | `void` |
| `terminal_resize` | `{ workspaceId, tabId, cols, rows }` | `void` |
| `terminal_close` | `{ workspaceId, tabId }` | `void` |

`terminal_close_workspace` may exist as an internal Rust helper. The normal frontend workspace-close path must call only `stop_workspace`; Rust `stop_workspace` closes PTYs before it closes the ACP child.

Backend events:

```ts
| { type: "terminal_output"; workspaceId: WorkspaceId; tabId: string; data: string }
| { type: "terminal_exit"; workspaceId: WorkspaceId; tabId: string; code: number | null }
```

Routing rule:

- `terminal_output` bypasses `reduceGuiState`. `backend-effects.ts` routes it to terminal runtime queues by `workspaceId` and `tabId`.
- `terminal_exit` dispatches a lightweight reducer action to mark the tab exited and stores the exit code.
- Terminal output chunks do not enter `GuiState`, ACP fixture replay, or raw-frame diagnostics.

### 5.5 Command validation

`terminal_create` rejects:

- unknown `workspaceId`;
- duplicate `tabId` within the workspace;
- `cwd` outside the workspace cwd;
- `cols < 2`, `rows < 2`, `cols > 500`, or `rows > 200`;
- more than 8 terminal tabs per workspace;
- a shell path that cannot be resolved to an executable file.

`terminal_input` rejects:

- unknown workspace/tab;
- input after exit/close;
- single payloads above a conservative size cap, for example 64 KiB.

`terminal_resize` rejects unknown tabs and the same size bounds as create.

### 5.6 Spawn and shell resolution

- Default shell resolution order (v1: Unix/macOS only):
  1. `OMP_TERMINAL_SHELL` if it resolves to an executable file;
  2. `SHELL` on Unix if it resolves to an executable file;
  3. `/bin/zsh`, `/bin/bash`, `/bin/sh` on Unix.
  4. Windows: `ComSpec`, `pwsh.exe`, `powershell.exe`, `cmd.exe` — deferred to post-v1.
- Initial cwd is the workspace container cwd, matching the cwd used to launch `omp acp`.
- A caller-provided `cwd` must remain inside the workspace cwd after normalization.
- Env passes through the parent env with overrides: `TERM=xterm-256color`, `COLORTERM=truecolor`, `LANG=${LANG:-en_US.UTF-8}`, `LC_CTYPE=${LC_CTYPE:-UTF-8}`.
- Strip `BASH_ENV`, `ENV`, and `BASH_XTRACEFD` to avoid non-interactive shell injection.
- Interactive shell startup files remain user-controlled by design. The terminal is a user shell affordance, not a sandbox.
- Initial PTY size is 80×24, then xterm.js `FitAddon` sends the measured size through `terminal_resize`.

### 5.7 Lifecycle

- Tab created → frontend generates `tabId` → `terminal_create` → Rust spawns PTY → output reader emits `terminal_output`.
- User types → `terminal_input` writes bytes to the PTY writer.
- Container resizes → `FitAddon` measures → `terminal_resize` updates PTY size.
- Current tab closes → `terminal_close` removes the session, kills the child, and marks the tab closed/exited.
- Terminal panel close-all → frontend closes all tabs for the active workspace through `terminal_close` calls or one Rust batch helper.
- Workspace closes → frontend calls `stop_workspace` only. Rust `stop_workspace` calls `TerminalRegistry::close_workspace(workspace_id)` before closing/killing the ACP child.
- App exits → Tauri exit hook force-closes all terminal sessions with a timeout-bounded kill path.

### 5.8 Output handling, buffer, and scrollback

- Rust reads PTY output in chunks and emits `terminal_output` events. Chunk size should stay bounded, for example 8–32 KiB per event.
- Frontend must coalesce output chunks with `requestAnimationFrame` before calling `xterm.write`. This is required in v1.
- Each terminal tab keeps at most a bounded replay buffer for remount, for example 1 MiB. xterm.js scrollback remains the visual scrollback.
- xterm.js default scrollback is 1000 lines unless measured use requires a higher cap.
- Terminal output is not persisted across app restarts.

## 6. Reducer + IPC additions

### 6.1 New `GuiAction` variants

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

`files_tree_set` is intentionally omitted from `GuiState`. Tree entries are component-local cached data, not reducer state.

### 6.2 New `DesktopIpc` methods

```ts
terminalCreate(req: {
  workspaceId: WorkspaceId;
  tabId: string;
  cols: number;
  rows: number;
  shell?: string;
  cwd?: string;
}): Promise<{ shell: string; pid: number }>;

terminalInput(req: { workspaceId: WorkspaceId; tabId: string; data: string }): Promise<void>;
terminalResize(req: { workspaceId: WorkspaceId; tabId: string; cols: number; rows: number }): Promise<void>;
terminalClose(req: { workspaceId: WorkspaceId; tabId: string }): Promise<void>;

listWorkspaceFiles(req: { workspaceId: WorkspaceId; path?: string }): Promise<FileEntry[]>;
readWorkspaceFile(req: { workspaceId: WorkspaceId; path: string }): Promise<WorkspaceFileRead>;
writeWorkspaceFile(req: {
  workspaceId: WorkspaceId;
  path: string;
  content: string;
  expectedRevision?: string;
}): Promise<WorkspaceFileWrite>;
```

`WorkspaceFileRead` includes file content and a revision token. `WorkspaceFileWrite` includes the new revision token on success. Existing Rust file commands must be extended for revision-aware writes; `list_workspace_files` remains unchanged.

### 6.3 File tree snapshot policy

- Expanding a directory triggers `ipc.listWorkspaceFiles({ workspaceId, path })`.
- Entries live in `FileTree` component state or a small module-level cache keyed by workspace/root + directory path.
- `files.expandedPathsByWorkspace` is the only file-tree state in `GuiState`.
- The cache must normalize paths, dedupe directories, evict old workspaces, and clear on workspace close.

## 7. Component layout

### 7.1 New files

```text
src/components/editor/
  EditorPanel.tsx                    // container, toolbar, tab strip
  EditorTabStrip.tsx                 // tabs + close button + dirty/changed markers
  EditorToolbar.tsx                  // save / expand / hide
  CodeMirrorEditor.tsx               // single EditorView host
  editor-runtime.tsx                 // runtime-only context: views, buffers, revisions
  extensions/
    flexokiTheme.ts                  // theme matching prototype palette
    languageByExtension.ts           // maps extension -> CodeMirror language extension
    saveKeymap.ts                    // Cmd/Ctrl+S -> onSave
src/components/files/
  FileTree.tsx                       // real tree for right-sidebar Files tab
  FileTreeNode.tsx
src/components/terminal/
  TerminalPanel.tsx                  // container, toolbar, tab strip
  TerminalTabStrip.tsx
  TerminalToolbar.tsx                // new tab / expand / close
  XtermView.tsx                      // single xterm.js host per tab
  terminal-runtime.tsx               // runtime-only context: xterm refs, fit addons, RAF queues
```

### 7.2 Modified files

```text
src/components/layout/ShellLayout.tsx     // center workbench split + bottom dock
src/components/layout/TopToolbar.tsx      // editor + terminal toggles
src/components/files/FilePanel.tsx        // delegate to FileTree
src/store/gui-store.tsx                   // expose reducer state/actions through existing store
src/store/backend-effects.ts              // route terminal_output outside reducer; terminal_exit into reducer
src/acp/reducer.ts                        // handle serializable editor/terminal actions
src/acp/types.ts                          // extend GuiState and action/event types
src/tauri/types.ts                        // extend BackendEvent and file read/write response types
src/tauri/ipc.ts                          // add typed wrappers
src-tauri/src/lib.rs                      // register terminal_* commands
src-tauri/src/terminal.rs                 // new module
src-tauri/src/state.rs                    // add TerminalRegistry to AppState
src-tauri/src/commands.rs                 // revision-aware file writes; stop_workspace terminal cleanup
src-tauri/Cargo.toml                      // add portable-pty
src-tauri/capabilities/default.json       // explicitly allow terminal_* and revised file commands for main window
```

No `src/store/editor-store.ts` or `src/store/terminal-store.ts` should be created. Runtime contexts belong under their component directories to avoid a second global source of truth.

## 8. Testing

### 8.1 Reducer tests (Bun)

| Test | Assertion |
| --- | --- |
| `editor_tab_opened` new path | appends path, selects it, opens panel |
| `editor_tab_opened` existing path | selects without duplicate and without reordering |
| `editor_tab_closed` selected path | removes tab, picks a remaining tab or null |
| `editor_tab_closed` dirty path | clears dirty and changed-on-disk markers |
| `editor_panel_toggled` | toggles visibility without clearing tabs |
| `editor_buffer_marked_dirty` | adds/removes path in `dirtyPathsByWorkspace` |
| `editor_file_changed_on_disk` | adds/removes path in `changedOnDiskPathsByWorkspace` |
| `files_tree_toggle_expanded` | normalizes, dedupes, and toggles paths |
| `terminal_panel_toggled` | toggles visibility without clearing tabs |
| `terminal_tab_added` | adds unique tab per workspace and selects it |
| `terminal_tab_closed` | removes tab and selects a remaining tab or null |
| `terminal_tab_status` | keeps exited tab visible with exit code |

### 8.2 IPC tests (Bun)

- `terminalCreate` maps camelCase request fields to `terminal_create`.
- `terminalInput`, `terminalResize`, and `terminalClose` map to their Tauri commands.
- `readWorkspaceFile` returns `{ content, revision }`.
- `writeWorkspaceFile` sends `expectedRevision` and returns the new revision.
- `backend-effects` routes `terminal_output` to terminal runtime and does not dispatch it into `reduceGuiState`.

### 8.3 Rust tests

- `terminal_spawn_emits_initial_output` — spawn a shell command that prints `hello`, assert output and exit.
- `terminal_input_roundtrip` — spawn an interactive shell, write `printf hello\nexit\n`, assert output contains `hello`.
- `terminal_resize_updates_pty_size` — resize through the PTY API and assert the backend records the new size.
- `terminal_close_terminates_child` — spawn a long-running child, close it, and assert bounded termination.
- `terminal_close_workspace_is_idempotent` — close a workspace twice and assert no panic/error.
- Existing `transport.rs` and `security.rs` tests stay in place.

### 8.4 Integration tests (Bun, scripted adapter)

- `editor_open_close_roundtrip` — mock `readWorkspaceFile` and `writeWorkspaceFile`; open a tab, edit, save, and assert dirty state clears.
- `editor_conflict_preserves_buffer` — mock `writeWorkspaceFile` conflict; assert dirty state remains and changed-on-disk marker appears.
- `terminal_create_exit_roundtrip` — create a tab, simulate `terminal_exit`, and assert tab remains visible as exited.
- `terminal_output_bypasses_reducer` — simulate output event and assert reducer state is unchanged except runtime write queue.
- `workspace_stop_closes_terminals_in_backend` — invoke `stop_workspace` path in the adapter and assert terminal cleanup is part of backend stop, not a separate frontend prerequisite.

### 8.5 Manual verification

1. Open workspace → right sidebar Files tab → expand `src/` → click `reducer.ts` → editor opens with TypeScript highlighting.
2. Edit buffer, do not save → close tab → confirmation prompt → cancel → tab and buffer remain intact.
3. Edit buffer → `Cmd+S` → dirty dot clears → reload/read file through the app path and verify disk content changed.
4. Edit buffer while the file changes on disk → save → conflict banner appears → `Reload`, `Overwrite`, and `Keep editing` behave as labeled.
5. Open terminal tab → type `echo hello` → output appears → type `exit` → tab remains visible and marked exited.
6. Hide terminal with `Cmd+J` → show it again → PTY tab and scrollback remain.
7. Close terminal tab → PTY child exits.
8. Close workspace while terminal tab runs → Rust stop path kills PTY before ACP child cleanup; no orphan PTY remains.
9. Quit app while terminal runs → no orphan PTY remains.

## 9. Security

### 9.1 Editor

- Rust path validation is authoritative for read, write, and list operations.
- The frontend does not trust tree membership as a security boundary.
- v1 exposes no path text input.
- Future user-picked outside-workspace files require explicit native-dialog grants and a separate reconciliation design.
- Revision-aware writes prevent silent overwrite when the file changed after load.

### 9.2 Terminal

- PTY runs as the same OS user as the desktop app. It is not an agent tool and does not use ACP permission prompts in v1.
- `terminal_create` validates workspace ownership, cwd scope, shell executability, tab count, and PTY dimensions.
- Env hardening strips `BASH_ENV`, `ENV`, and `BASH_XTRACEFD`.
- Interactive shell dotfiles remain user-controlled by design.
- Resize caps reject `cols > 500` or `rows > 200`.
- Per-workspace tab cap defaults to 8.
- PTY output uses Tauri events and frontend runtime routing, not Tauri command responses.
- Output buffering has byte caps in the frontend runtime.
- Workspace close and app exit force-kill running PTY children with bounded waits.

### 9.3 WebView / IPC isolation

- The main app WebView is the only renderer for editor and terminal.
- `terminal_*` commands and file read/write/list commands are granted only to the main window capability.
- Future browser/preview WebViews must not receive terminal or file command ACL grants.
- Raw terminal output is never rendered as trusted HTML.

## 10. Performance

- File tree loads on demand per directory. The app does not eagerly walk the whole workspace.
- File-tree entries live in a small per-workspace cache; expansion state lives in `GuiState`.
- CodeMirror language packages are statically imported for v1. If measured bundle cost warrants it, lazy-load `languageByExtension`.
- Inactive editor tabs stay mounted to preserve editor state. The open tab list is clamped at 20 paths per workspace. Opening the 21st file evicts the least-recently-used clean tab; dirty tabs are never evicted silently.
- Terminal output is RAF-batched before xterm writes.
- Terminal runtime keeps a bounded replay buffer, for example 1 MiB per tab.
- Terminal output does not enter the reducer or persisted state.

## 11. Migration plan

- `GuiState` extension is additive but requires updating `initialGuiState` and reducer fixture helpers.
- Existing reducer tests need `files`, `editor`, and `terminal` defaults in helper state.
- `BackendEvent` gains terminal lifecycle/output variants; `terminal_output` requires special routing in `backend-effects.ts`.
- IPC adapter interface gains terminal methods and revised file read/write responses.
- Rust `AppState` gains a terminal registry.
- Rust `stop_workspace` changes internally to close terminal sessions before ACP child cleanup.
- Tauri capability config must explicitly grant new terminal commands to the main window.
- No ACP method renames. No Tauri plugin additions. No browser/WebView work.

## 12. Open questions

1. Should the editor later support diff mode at a commit/ref, for example `openEditorTab({ path, ref: "HEAD~1" })`? Out of scope for v1.
2. Should we add `terminal_send_signal`? Keep it out of v1. `Ctrl+C` through xterm writes byte `0x03` to PTY stdin and should work without a separate command.
3. Should terminal access require a permission gate? No for v1. This is a user-owned GUI terminal, not an agent shell tool.
4. Should workspace trust prompts exist? Defer. Current workspace selection is the v1 gate.

## 13. Acceptance criteria

A reviewer can verify:

1. Open a workspace, click a file in the right-sidebar Files tree, and see it open in the CodeMirror editor with syntax highlighting.
2. Edit a file, save with `Cmd+S`, and verify the saved content through the app's file read path.
3. Trigger a disk-change conflict and confirm the editor preserves the unsaved buffer.
4. Open a terminal tab, run `git status`, see colored output, and close the tab without orphan processes.
5. Hide and show the terminal without killing the PTY tab.
6. Toggle expand/hide/close controls for editor and terminal independently.
7. Close a dirty editor tab, cancel the prompt, and see the tab remain open with its buffer intact.
8. Run the relevant Bun tests: reducer, IPC, backend-effects, and editor/terminal integration tests.
9. Run the relevant Rust tests: terminal lifecycle plus existing transport/security tests.
10. Manual app close leaves no orphan `omp acp` or PTY child processes.
