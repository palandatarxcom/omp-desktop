# ARCHITECTURE

This document describes the high-level architecture of **Oh My Pi Desktop** (omp-desktop).
It helps contributors understand where major functionality lives and how the main parts fit together.

## Bird's-Eye View

Oh My Pi Desktop is a standalone Tauri 2 desktop GUI that launches the existing external `omp acp` agent, communicates with it over ACP (JSON-RPC over stdio), and renders ACP sessions, tool calls, permissions, diffs, command output, scoped file panels, editor tabs, and local PTY terminal tabs in a React desktop shell.

The agent backend is **external**. It lives in the Oh My Pi agent repository, not in this repo. This repo owns only the desktop GUI, frontend state, typed IPC bridge, Rust transport/process layer, scoped workspace file commands, and local GUI PTY lifecycle.

The runtime has four durable layers:

1. **Rust backend** (`src-tauri/`) — spawns and supervises `omp acp`, owns NDJSON framing, request/response correlation, stdout/stderr separation, workspace child lifecycle, scoped file commands, native dialogs, and local PTY terminal sessions.
2. **ACP domain layer** (`src/acp/`) — defines protocol/state types, ACP method constants, the deterministic reducer, and session-client helpers for initialize/authenticate/session/prompt flows.
3. **Bridge and runtime-state layer** (`src/tauri/`, `src/store/`, editor/terminal runtime providers) — wraps Tauri `invoke`/`listen`, subscribes to backend events, owns React store wiring, and routes high-volume or transient runtime state outside `GuiState`.
4. **Presentation and rendering layer** (`src/components/`, `src/security/`) — renders the shell, chat, tools, permissions, git/files/editor/terminal panels, raw diagnostics, and sanitized HTML surfaces.

ACP data flow:

```text
omp acp stdout
  -> Rust AcpTransport NDJSON parser
  -> Tauri "omp://backend-event"
  -> src/tauri/types.ts BackendEvent
  -> backend-effects.ts
  -> reduceGuiState({ type: "acp_frame" })
  -> normalized GuiState
  -> React components
```

Runtime stream exception: local terminal PTY output also uses Tauri events, but `terminal_output` bypasses `reduceGuiState` and is routed by `backend-effects.ts` into `TerminalRuntimeProvider` queues. Only terminal lifecycle/status enters `GuiState`.

Editor runtime exception: file contents, loading/saving flags, and revision-aware buffer data live in `EditorRuntimeProvider`. `GuiState` stores editor shell state only: panel visibility, open paths, selected path, dirty markers, disk-change markers, and sizing.

## Runtime UML

```mermaid
classDiagram
    direction LR

    class ReactShell {
      +ShellLayout
      +ChatPane
      +EditorPanel
      +TerminalPanel
      +RightSidebar
    }

    class GuiStore {
      +GuiState state
      +dispatch(GuiAction)
      +DesktopIpc ipc
    }

    class Reducer {
      +reduceGuiState(state, action) GuiState
      +pure function
    }

    class RuntimeProviders {
      +EditorRuntimeProvider
      +TerminalRuntimeProvider
      +transient buffers and streams
    }

    class DesktopIpc {
      +invoke(command, args)
      +listen(event, handler)
      +typed command methods
    }

    class BackendEffects {
      +onBackendEvent()
      +dispatch reducer actions
      +route terminal_output
    }

    class TauriCommands {
      +start_workspace()
      +stop_workspace()
      +acp_request()
      +read_workspace_file()
      +write_workspace_file()
      +terminal_create()
      +terminal_input()
      +terminal_resize()
      +terminal_close()
    }

    class AcpTransport {
      +spawn omp acp
      +NDJSON framing
      +pending request map
      +serialized stdin writes
    }

    class TerminalRegistry {
      +spawn PTY
      +input / resize / close
      +workspace cleanup
    }

    class WorkspaceSecurity {
      +normalize_child_path()
      +scope file operations
      +revision checks
    }

    class ExternalOmp {
      +omp acp
      +model/tools/sessions/MCP
    }

    ReactShell --> GuiStore : useGuiStore()
    GuiStore --> Reducer : dispatch()
    GuiStore --> DesktopIpc : typed IPC
    GuiStore --> RuntimeProviders : wraps providers
    BackendEffects --> GuiStore : lifecycle/status actions
    BackendEffects --> RuntimeProviders : terminal stream chunks
    DesktopIpc --> TauriCommands : Tauri invoke/listen
    TauriCommands --> AcpTransport : ACP lifecycle and requests
    TauriCommands --> TerminalRegistry : local PTY commands
    TauriCommands --> WorkspaceSecurity : scoped file commands
    AcpTransport --> ExternalOmp : JSON-RPC over stdio
```

## Code Map

### `src/acp/` — ACP Domain Types, Reducer, and Session Client

This is the core ACP domain layer. It defines `GuiState`, `GuiSession`, `GuiToolCall`, `ApprovalRequest`, ACP method constants, the reducer that converts ACP frames plus local actions into normalized GUI state, and session-client helpers for initialize/authenticate/create/load/resume/prompt flows.

Start here when changing ACP frame interpretation, adding session update types, modifying state shape, or changing protocol semantics.

**Architecture Invariant:** This layer has zero runtime dependencies on Tauri, React, or DOM APIs. The reducer is pure: no side effects, no async, no IPC, no time, no random IDs.

**API Boundary:** `src/acp/` is the ACP protocol contract surface. Changes to ACP method names, state shapes, reducer interpretation, or session-client protocol flow start here and ripple outward.

### `src-tauri/src/` — Rust Backend

This layer owns native and process concerns:

- `transport.rs` implements `AcpTransport`: spawn `omp acp`, parse NDJSON stdout, separate stderr, correlate requests through `oneshot` channels, serialize stdin writes, and watch child exit.
- `commands.rs` exposes Tauri commands: workspace lifecycle (`locate_omp`, `start_workspace`, `stop_workspace`, `restart_workspace`), ACP request/response (`acp_request`, `acp_respond`), scoped file operations (`list_workspace_files`, `read_workspace_file`, `write_workspace_file`), and terminal PTY operations (`terminal_create`, `terminal_input`, `terminal_resize`, `terminal_close`).
- `workspace.rs` lists, reads, and writes files under the selected workspace with revision checks.
- `security.rs` validates workspace-scoped paths.
- `terminal.rs` owns local GUI PTY sessions through `portable-pty`, terminal eventing, terminal input/resize/close, process cleanup, and `TerminalRegistry`.
- `state.rs` holds `AppState`: per-workspace `AcpTransport` handles plus `TerminalRegistry`.
- `lib.rs` registers commands, manages global app state, and performs best-effort PTY cleanup on app exit.

Start here when changing process lifecycle, transport framing, scoped native commands, file access, terminal PTY behavior, or app shutdown behavior.

**Architecture Invariant:** The Rust backend owns transport correctness, native process lifecycle, scoped filesystem access, and local PTY lifecycle. It emits typed `BackendEvent` payloads to the frontend. It does not interpret ACP domain semantics beyond transport-level request/response handling.

### `src/tauri/` — IPC Bridge

`types.ts` defines frontend/backend boundary types: `BackendEvent`, command requests/responses, file entries, and terminal descriptors. `ipc.ts` defines `createDesktopIpc()`, a typed wrapper around Tauri `invoke`/`listen` behind an injectable `IpcAdapter`.

Start here when adding Tauri commands, changing command payloads, or changing backend event shape.

**Architecture Invariant:** Frontend code never imports `@tauri-apps/api` outside `src/tauri/ipc.ts`. Components may call IPC only through `useGuiStore().ipc`; command names stay centralized in `createDesktopIpc()`.

### `src/store/` — Store, Backend Effects, and Workspace Flow

`gui-store.tsx` provides a React context wrapping `useReducer(reduceGuiState)`, `DesktopIpc`, `TerminalRuntimeProvider`, and `EditorRuntimeProvider`. `backend-effects.ts` subscribes to `onBackendEvent`, dispatches reducer actions for ACP/process/lifecycle events, and routes `terminal_output` into runtime queues without entering `GuiState`. `workspace-flow.ts` contains workspace bootstrap: register → start → initialize → authenticate → create session.

Start here when changing how frontend state reacts to backend events or workspace lifecycle.

**Architecture Invariant:** Backend event subscription lives in `backend-effects.ts`. Components do not parse raw backend events or construct raw Tauri command names.

### Runtime Providers — Transient Data Outside `GuiState`

`EditorRuntimeProvider` owns editor file content, saved content, revisions, loading/saving flags, and conflict metadata. The reducer stores only editor shell state: open paths, selected path, dirty markers, changed-on-disk markers, panel visibility, expansion, and size.

`TerminalRuntimeProvider` owns terminal output queues and subscribers keyed by workspace and tab. PTY output must not be persisted in `GuiState`; only tab lifecycle/status belongs in reducer state.

**Architecture Invariant:** High-volume terminal output and editor buffer text stay out of `GuiState`. This keeps reducer replay deterministic and avoids storing unbounded local stream data.

### `src/components/` — Presentation Layer

React components are organized by concern:

- `layout/` — desktop shell, toolbar, workspace/session tree, right sidebar.
- `chat/` — composer, chat pane, messages.
- `tools/` — tool cards and diff view.
- `permissions/` — permission dialog with server-supplied options.
- `git/` — current git panel mockup.
- `files/` — workspace file tree.
- `editor/` — CodeMirror editor panel, toolbar, tab strip, runtime provider, language/theme extensions.
- `terminal/` — xterm.js terminal panel, toolbar, tab strip, runtime provider, view binding.
- `onboarding/` — first-run gate and screen.
- `dev/` — raw-frame diagnostics.

Start here when changing UI structure, adding components, or adjusting layout. Cross-check against `prototype/` for surfaces the prototypes cover.

**Architecture Invariant:** Components consume normalized `GuiState` and runtime providers. They do not parse raw ACP frames. They may call backend commands only through `useGuiStore().ipc`.

### `src/security/` — Safe Rendering

`escape.ts` provides HTML/attribute escaping. `markdown.ts` renders Markdown through an allowlist sanitizer. `ansi.ts` strips/escapes ANSI text for non-terminal HTML surfaces. `html.tsx` defines `SafeHtml`, the single audited `dangerouslySetInnerHTML` site.

Transcript text, assistant Markdown, tool output previews, diffs, raw frames, diagnostics, and copied terminal snippets must be escaped or sanitized before HTML insertion.

Local PTY output is different: it is not converted to HTML. It is written to xterm.js through `TerminalRuntimeProvider`. If PTY output is copied into logs, previews, raw-frame panels, diagnostics, or any HTML-rendered surface, that derived representation must be escaped or sanitized.

**Architecture Invariant:** `SafeHtml` is the only `dangerouslySetInnerHTML` site. Untrusted content reaches HTML only through `src/security/` utilities. xterm stream data bypasses `SafeHtml` and `GuiState`.

### `test/` — Test Suite

Tests are organized by contract area: `test/acp`, `test/reducer`, `test/ipc`, `test/security`, `test/store`, `test/components`, `test/permissions`, `test/editor`, `test/terminal`, plus ACP fixture streams in `test/fixtures`. Tests use `bun:test` with jsdom/happy-dom setup where DOM behavior is required.

**Architecture Invariant:** Tests assert behavior, protocol contracts, and required side effects. Whitebox tests may observe implementation-owned side effects such as PTY resize, process cleanup, event routing, and file writes when those side effects are the contract.

### `prototype/` — HTML Prototypes

Pure HTML/CSS mockups serve as the visual baseline for surfaces they cover. They are not part of the build.

Prototype → component mapping:

| Prototype file | Primary components |
|---|---|
| `prototype/chat.html` | `ShellLayout`, `TopToolbar`, `WorkspaceTree`, `ChatPane`, `Composer`, `MessageList`, `ToolCard`, `DiffView`, `RightSidebar`, `GitPanel` |
| `prototype/permission.html` | `PermissionDialog` |
| `prototype/first-run.html` | `FirstRunGate`, `FirstRunScreen` |

Approved feature addenda supersede prototype details where explicitly stated. Editor and terminal layout is governed by `docs/superpowers/specs/2026-07-04-editor-and-terminal.md`.

### `scripts/` — Build and Tooling

`check-rust.ts` performs Rust preflight. `build.sh` is the release build source of truth. `version.ts` syncs versions across `package.json`, `src-tauri/tauri.conf.json`, and `src-tauri/Cargo.toml`. `smoke-acp.ts` validates the real `omp acp` initialize handshake.

## Boundaries and Invariants

- **Layering:** Presentation → Store/runtime providers → ACP domain. The domain layer (`src/acp/`) depends on nothing above it. The Rust backend is a separate compilation target with its own native boundary.
- **IPC monopoly:** All Tauri command calls go through `src/tauri/ipc.ts`. No component imports `@tauri-apps/api` directly or constructs raw command names.
- **Reducer purity:** `reduceGuiState` is pure. Backend ACP/process/lifecycle events are dispatched as actions by `backend-effects.ts`; high-volume runtime streams such as `terminal_output` bypass the reducer.
- **Runtime state boundary:** Editor file contents and terminal output chunks stay in runtime providers, not `GuiState`. Lifecycle/status and shell metadata may enter `GuiState`; bulk text must not.
- **Security perimeter:** HTML insertion of untrusted content goes through `src/security/`. `SafeHtml` is the only `dangerouslySetInnerHTML` site. xterm PTY streams are not HTML-rendered.
- **Process ownership:** Only the Rust backend spawns and kills `omp acp` children and local PTY children. The frontend requests lifecycle changes through IPC.
- **Protocol version negotiation:** The GUI sends `protocolVersion` during initialize and rejects incompatible agents before authentication. This logic lives in `src/acp/session-client.ts`.
- **Permission binding:** Permission decisions bind to the original `sessionId`, `toolCallId`, and server-supplied `optionId`. Stale approvals are disabled after cancel, restart, session close, or option replacement.
- **Command reachability:** Tauri capability files gate plugin/core permissions. App-defined commands registered through `invoke_handler` are not assumed to be capability-gated. Browser/preview WebViews must prove they cannot call privileged app commands before they are enabled.

## Cross-Cutting Concerns

### Testing

Tests use `bun:test` with `--parallel`. Security and component tests use DOM setup from `bunfig.toml` and `test/setup.ts`. Rust tests are co-located `#[cfg(test)]` modules run via `cargo test`. `scripts/smoke-acp.ts` validates a real `omp acp` initialize handshake.

For lifecycle, process, IPC, security, and editor/terminal behavior, passing state-only tests is insufficient. Apply `docs/superpowers/specs/whitebox-testing-rules.md`: trace spec contract → code path → observable side effect → negative path.

Change → test mapping:

| Change area | Must-pass tests |
|---|---|
| `src/acp/reducer.ts` | `bun test test/reducer` |
| `src/acp/session-client.ts` | `bun test test/acp` |
| `src/security/*` | `bun test test/security` |
| `src/tauri/ipc.ts` or IPC payload types | `bun test test/ipc` |
| `src/store/backend-effects.ts` | `bun test test/store` plus relevant reducer/runtime tests |
| `src-tauri/src/security.rs` or `workspace.rs` | `cd src-tauri && cargo test` |
| `src-tauri/src/transport.rs` | `cd src-tauri && cargo test` |
| `src/components/editor/*` or editor runtime/state | `bun test test/editor test/reducer/editor-terminal-state.test.ts test/ipc/editor-terminal-ipc.test.ts` |
| `src/components/terminal/*` or terminal runtime/routing | `bun test test/terminal test/store/backend-effects-terminal.test.tsx test/reducer/editor-terminal-state.test.ts` |
| `src-tauri/src/terminal.rs` | `cd src-tauri && cargo test terminal::tests`; for lifecycle/process changes also run `cd src-tauri && cargo test` |
| Any ACP contract change | `bun test --parallel` plus `bun run smoke:acp` |

### Error Handling

ACP protocol errors such as incompatible protocol version are caught in `workspace-flow.ts`, which stops the child and dispatches `incompatible_protocol` status. Rust command errors use `CommandError` with structured `code` and `message`. The reducer must not throw on malformed frames; it preserves raw frames where possible and records recoverable anomalies in diagnostics rather than crashing the UI.

### Configuration

`configOptions` are driven dynamically from ACP session responses and `config_option_update` events. The Composer renders config selects from `session.configOptions`; it must not hard-code mode/model/thinking tuples.

### Concurrency

The Rust backend uses `tokio::sync::Mutex` for workspace state. Each workspace has its own `AcpTransport` with independent stdin lock and pending-request map. `TerminalRegistry` must avoid holding locks across PTY reads, child waits, event emits, or blocking I/O. The frontend is single-threaded React with `useReducer`; runtime providers own high-volume or transient streams outside reducer state.

### Browser/WebView (not yet active)

In-app browser functionality is designed but **not implemented**. When activated, it must follow `docs/superpowers/specs/2026-07-03-in-app-browser-tauri-multiwebview.md` and AGENTS.md browser rules. Tauri `multiwebview` remains behind the `unstable` feature until a pinned-minor PoC passes. Browser/preview WebViews must prove they cannot call app-defined privileged commands; Tauri capability files alone are not treated as proof. DOM-side Inspect capture is provisional and must pass a PoC; otherwise ship metadata-only Inspect. This work will live in a future `src/browser/` module.

## How to Navigate This Repository

- Change ACP frame interpretation → `src/acp/reducer.ts`.
- Add an ACP session update type → `reduceSessionUpdate` in `src/acp/reducer.ts` plus a fixture in `test/fixtures/`.
- Change ACP protocol flow → `src/acp/session-client.ts`.
- Add a Tauri command → `src-tauri/src/commands.rs`, `src/tauri/types.ts`, `src/tauri/ipc.ts`, and command reachability/isolation tests.
- Change scoped file access → `src-tauri/src/workspace.rs`, `src-tauri/src/security.rs`, editor/file IPC tests, and Rust path-scope tests.
- Change local terminal PTY behavior → `src-tauri/src/terminal.rs`, `src-tauri/src/commands.rs`, `src/tauri/ipc.ts`, `src/components/terminal/`, and terminal Rust/Bun tests.
- Change editor buffer behavior → `src/components/editor/`, `src/acp/reducer.ts` editor state, and `test/editor`.
- Change workspace bootstrap → `src/store/workspace-flow.ts`.
- Modify UI layout → `src/components/layout/` plus applicable prototypes/spec addenda.
- Change safe rendering → `src/security/` plus `test/security`.
- Change build/packaging → `scripts/build.sh`, `scripts/check-rust.ts`, `scripts/version.ts`, and `src-tauri/tauri.conf.json`.
- Understand ACP product contract → `docs/superpowers/specs/2026-07-03-desktop-gui-design.md`.

## Known Uncertainties / Hardening Gaps

- **Git panel data source:** `GitPanel.tsx` is a static mockup. Real git status needs a dedicated, scoped Rust command for `git status --porcelain=v2` or an equivalent safe data source.
- **Diff computation:** `DiffView.tsx` shows old/new text side-by-side without line-level diffing. Production needs a diff library or structured ACP diff data.
- **Terminal process-tree cleanup:** PTY cleanup must prove no shell-spawned descendants survive close/workspace close/app exit. Direct child death is not enough.
- **Terminal natural exit:** Natural shell exit must be reaped exactly once, should surface the real exit code if the spec requires it, and must reject input after exit.
- **Editor async races:** Editor load/save paths must preserve user edits typed during in-flight reads or writes and must keep revision metadata consistent with disk writes.
- **Browser/WebView isolation:** Browser/preview WebViews are blocked until a PoC proves they cannot reach privileged app-defined commands. Tauri 2 app-defined commands (`#[tauri::command]`) are NOT gated by the capability ACL — that system only restricts plugin/core commands. The `invoke_handler` registered on `Builder` in `lib.rs` is shared by ALL webviews in the app. A future browser/preview WebView that inherits the same invoke handler will have full access to terminal/workspace/ACP commands. **Precondition for browser addendum:** browser webviews must be created without app invoke handler registration, or invoke must be unavailable in their context.
- **CSP `style-src 'unsafe-inline'`:** Required by xterm.js inline styles and CodeMirror theme injection. `script-src` is strict (`'self'` only). If a future markdown renderer sets inline styles, audit for XSS surface. See `tauri.conf.json:24`.

## Staleness Policy

If this document disagrees with code, code is evidence and this document is stale. Update `ARCHITECTURE.md` in the same change that alters module ownership, runtime boundaries, command surfaces, security invariants, process lifecycle, or test ownership.
