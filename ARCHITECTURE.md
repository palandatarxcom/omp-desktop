# ARCHITECTURE

This document describes the high-level architecture of **Oh My Pi Desktop** (omp-desktop).
It helps contributors understand where major functionality lives and how the main parts fit together.

## Bird's-Eye View

Oh My Pi Desktop is a Tauri 2 desktop GUI that launches the existing `omp acp` agent as a child process, communicates over ACP (Agent Client Protocol / JSON-RPC over stdio), and renders ACP sessions, tool calls, permissions, diffs, command output, and local PTY terminal panels in a React desktop shell.

The agent backend is **external** — it lives in the oh-my-pi agent repository, not here. This repo contains only the GUI client and its Rust process/transport layer.

Conceptually, the system has four layers:

1. **Rust backend** (`src-tauri/`) — spawns `omp acp`, owns the stdio transport (NDJSON framing, request/response correlation), manages child lifecycle, scoped file commands, native dialogs, and, when implemented, local PTY terminal sessions.
2. **ACP domain layer** (`src/acp/`) — type definitions, ACP method constants, the deterministic GUI state reducer, and session-client helpers (initialize/authenticate/prompt).
3. **Bridge layer** (`src/tauri/`, `src/store/`) — typed IPC wrapper around Tauri `invoke`/`listen`, React store provider, backend event subscription, and high-volume runtime stream routing.
4. **Presentation layer** (`src/components/`, `src/security/`) — React components for shell layout, chat, tools, permissions, git panel, editor/terminal panels, and safe rendering utilities.

ACP data flow: `omp acp` stdout → Rust NDJSON parser → Tauri event → frontend `BackendEvent` → reducer `acp_frame` action → normalized `GuiState` → React components.

Runtime stream exception: local terminal PTY output also uses Tauri events, but `terminal_output` bypasses `reduceGuiState` and is routed by `backend-effects.ts` into terminal runtime queues. Only terminal lifecycle/status enters `GuiState`.

## Code Map

### `src/acp/` — ACP Domain Types, Reducer, and Session Client

This is the core domain layer. It defines all GUI state shapes (`GuiState`, `GuiSession`, `GuiToolCall`, `ApprovalRequest`), ACP method constants, the deterministic reducer that converts ACP frames + local actions into normalized state, and session-client helpers that implement the ACP lifecycle (initialize with protocol version negotiation, authenticate, create session, send prompt).

Start here when changing how ACP frames are interpreted, when adding new session update types, or when modifying the state model.

**Architecture Invariant:** This layer has zero runtime dependencies on Tauri, React, or DOM APIs. The reducer is a pure function. Types are the contract that all other layers depend on.

**API Boundary:** Yes. The entire `src/acp/` directory is the ACP protocol contract surface — `types.ts` (state shapes), `methods.ts` (protocol constants), `reducer.ts` (frame interpretation), and `session-client.ts` (negotiation/auth/prompt). Any change to ACP method names, state shapes, or protocol semantics starts here and ripples outward.

### `src-tauri/src/` — Rust Backend

Owns all native and process concerns: `transport.rs` implements `AcpTransport` (spawn child, NDJSON line parsing, request/response correlation via `oneshot` channels, stdout/stderr separation, exit waiter). Writes are serialized through a `tokio::sync::Mutex<ChildStdin>` lock — concurrent frontend requests produce complete, non-interleaved JSON lines. `commands.rs` exposes Tauri commands (`locate_omp`, `start_workspace`, `stop_workspace`, `acp_request`, `acp_respond`, file commands), `security.rs` validates path scope, `workspace.rs` provides scoped file operations, `state.rs` holds `AppState` with per-workspace `AcpTransport` handles.

Editor and terminal architecture is defined in `docs/superpowers/specs/2026-07-04-editor-and-terminal.md`. When that addendum is implemented, `terminal.rs` owns local GUI PTY sessions (`portable-pty`), terminal input/resize/close commands, output eventing, and bounded cleanup. `state.rs` holds `TerminalRegistry` alongside workspace transports, and `stop_workspace` closes workspace PTYs before closing/killing the ACP child.

Start here when changing process lifecycle, transport framing, or native command surface.

**Architecture Invariant:** The Rust backend owns transport correctness and native process lifecycle, including local PTY lifecycle when implemented, but it does not own the GUI domain reducer. It emits `BackendEvent` to the frontend; it does not interpret ACP semantics.

### `src/tauri/` — IPC Bridge

Defines the frontend/backend boundary types (`BackendEvent`, `LocateOmpResponse`, `WorkspaceStartRequest`, `AcpRequest`) and `createDesktopIpc()` — a factory that wraps Tauri `invoke`/`listen` behind an injectable `IpcAdapter`. The adapter pattern enables testing without a running Tauri runtime.

Start here when adding new Tauri commands or changing the event protocol.

**Architecture Invariant:** Frontend code never calls `@tauri-apps/api` directly outside this module. All IPC goes through `DesktopIpc`.

### `src/store/` — State Management

`gui-store.tsx` provides a React context wrapping `useReducer(reduceGuiState)` + `DesktopIpc`. `backend-effects.ts` subscribes to `onBackendEvent`, dispatches reducer actions for ACP/process/lifecycle events, and routes high-volume runtime streams such as `terminal_output` to component runtime queues without entering `GuiState`. `workspace-flow.ts` contains the shared workspace bootstrap flow (register → start → initialize → authenticate → create session) used by both `FirstRunGate` and `WorkspaceTree`.

Start here when changing how the frontend reacts to backend events or when modifying workspace lifecycle.

**Architecture Invariant:** Components interact with backend state only through `useGuiStore()` — never call IPC or dispatch raw events directly.

### `src/components/` — Presentation Layer

React components organized by concern: `layout/` (shell, toolbar, workspace tree, right sidebar), `chat/` (composer with dual Send/Stop button, message list, chat pane), `tools/` (tool cards, diff view), `permissions/` (permission dialog with server-supplied options), `git/` (git panel mockup), `onboarding/` (first-run gate + screen), `files/`, `terminal/`, `dev/` (raw frame panel).

Start here when changing UI structure, adding components, or adjusting layout. Cross-check against `prototype/` HTML files which are the visual ground truth.

**Architecture Invariant:** Components consume normalized `GuiState` from the store. They do not parse raw ACP frames. All HTML rendering of untrusted content goes through `src/security/` sanitizers.

### `src/security/` — Safe Rendering

`escape.ts` (HTML/attribute escaping), `markdown.ts` (marked + DOMPurify allowlist), `ansi.ts` (ANSI strip + escape), `html.tsx` (`SafeHtml` component — the single audited `dangerouslySetInnerHTML` site).

**Architecture Invariant:** Untrusted content (assistant messages, tool output, terminal output, diffs, raw frames) must pass through a `security/` sanitizer before reaching the DOM. The only `dangerouslySetInnerHTML` in the codebase is inside `SafeHtml`.

### `test/` — Test Suite

Reducer tests (`test/reducer/`), security tests (`test/security/`), IPC mapping tests (`test/ipc/`), ACP protocol negotiation tests (`test/acp/`), and 10 fixture `.jsonl` files (`test/fixtures/`). Tests use `bun:test` with jsdom for DOM-dependent security tests.

**Architecture Invariant:** Tests assert behavioral contracts (reducer determinism, security escape correctness, protocol negotiation), not implementation details. Fixtures are hand-authored ACP-like frame streams.

### `prototype/` — HTML Prototypes

Pure HTML/CSS mockups that serve as the visual ground truth for UI implementation. Not part of the build. Cross-check components against these when implementing or modifying UI.

Prototype → component mapping:

| Prototype file | Primary components |
|---|---|
| `prototype/chat.html` | `ShellLayout`, `TopToolbar`, `WorkspaceTree`, `ChatPane`, `Composer`, `MessageList`, `ToolCard`, `DiffView`, `RightSidebar`, `GitPanel` |
| `prototype/permission.html` | `PermissionDialog` |
| `prototype/first-run.html` | `FirstRunGate`, `FirstRunScreen` |

If a prototype and its component diverge, the prototype is the visual authority unless a later approved feature addendum supersedes it. Editor and terminal layout is superseded by `docs/superpowers/specs/2026-07-04-editor-and-terminal.md`.

### `scripts/` — Build and Tooling

`check-rust.ts` (Rust preflight), `build.sh` (release build source of truth), `version.ts` (version sync across package.json/tauri.conf.json/Cargo.toml), `smoke-acp.ts` (ACP initialize smoke test).

## Boundaries and Invariants

- **Layering:** Presentation → Store → ACP Domain. The domain layer (`src/acp/`) depends on nothing above it. The Rust backend is a separate compilation target with its own boundary.
- **IPC monopoly:** All Tauri command calls go through `src/tauri/ipc.ts`. No component imports `@tauri-apps/api` directly.
- **Reducer purity:** `reduceGuiState` is a pure function — no side effects, no async. Backend ACP/process/lifecycle events are dispatched as actions by `backend-effects.ts`; high-volume runtime streams such as `terminal_output` bypass the reducer.
- **Security perimeter:** Untrusted content is sanitized in `src/security/` before any DOM insertion. `SafeHtml` is the only `dangerouslySetInnerHTML` site.
- **Process ownership:** Only the Rust backend spawns and kills `omp acp` children. The frontend requests lifecycle changes through IPC commands.
- **Protocol version negotiation:** The GUI sends `protocolVersion` during initialize and rejects incompatible agents before authentication. This logic lives in `src/acp/session-client.ts`.
- **Permission binding:** Permission decisions bind to the original `sessionId`, `toolCallId`, and server-supplied `optionId`. Stale approvals are disabled after cancel, restart, or session close.
- **Runtime stream boundary:** High-volume local streams (`terminal_output`) stay in runtime contexts. Lifecycle/status may enter `GuiState`; bulk stream chunks must not.

## Cross-Cutting Concerns

### Testing

Tests use `bun:test` with `--parallel`. Security tests require jsdom (configured via `bunfig.toml` + `test/setup.ts`). Rust tests are co-located `#[cfg(test)]` modules run via `cargo test`. The smoke test (`scripts/smoke-acp.ts`) validates the real `omp acp` initialize handshake.

Change → test mapping (which tests must pass for a given change):

| Change area | Must-pass tests |
|---|---|
| `src/acp/reducer.ts` | `bun test test/reducer` (all reducer tests + fixtures harness) |
| `src/acp/session-client.ts` | `bun test test/acp` (protocol negotiation) |
| `src/security/*` | `bun test test/security` (escape, markdown, ANSI) |
| `src/tauri/ipc.ts` | `bun test test/ipc` (command mapping) |
| `src-tauri/src/security.rs` | `cd src-tauri && cargo test` (path scope) |
| `src-tauri/src/transport.rs` | `cd src-tauri && cargo test` (NDJSON framing) |
| `src/components/editor/*` / editor reducer state | `bun test test/reducer test/ipc` plus editor integration tests |
| `src/components/terminal/*` / `src/store/backend-effects.ts` terminal routing | terminal runtime routing tests + reducer status tests |
| `src-tauri/src/terminal.rs` | `cd src-tauri && cargo test` (PTY spawn/input/resize/close and cleanup) |
| Any ACP contract change | `bun test --parallel` (full suite) + `bun run smoke:acp` |

### Error Handling

ACP protocol errors (e.g., incompatible version) are caught in `workspace-flow.ts`, which stops the child and dispatches `incompatible_protocol` status. Rust command errors use `CommandError` with structured `code` + `message`. The reducer never throws — malformed frames are silently dropped to diagnostics.

### Configuration

`configOptions` (mode/model/thinking) are driven dynamically from ACP session responses and `config_option_update` events. They are never hard-coded. The Composer renders config selects from `session.configOptions`.

### Concurrency

The Rust backend uses `tokio::sync::Mutex` for workspace state. Each workspace has its own `AcpTransport` with independent stdin lock and pending-request map. When terminal support is implemented, `TerminalRegistry` must avoid holding locks across PTY reads, child waits, event emits, or blocking I/O. The frontend is single-threaded React with `useReducer`; runtime streams such as PTY output bypass reducer state.

### Browser/WebView (not yet active)

In-app browser functionality is designed but **not implemented**. When activated, it must follow the rules in `docs/superpowers/specs/2026-07-03-in-app-browser-tauri-multiwebview.md` and AGENTS.md "Browser/WebView Addendum". Key constraints: Tauri `multiwebview` behind `unstable` feature only after PoC; child browser webviews get no privileged IPC; DOM-side Inspect capture requires PoC. This will live in a future `src/browser/` module.

## How to Navigate This Repository

- To change how ACP frames are interpreted → `src/acp/reducer.ts`
- To add a new ACP session update type → `reduceSessionUpdate` in `reducer.ts` + add a fixture in `test/fixtures/`
- To add a new Tauri command → `src-tauri/src/commands.rs` + `src/tauri/types.ts` + `src/tauri/ipc.ts`
- To add or change local terminal PTY commands → `src-tauri/src/terminal.rs` + `src-tauri/src/commands.rs` + `src/tauri/ipc.ts` + `src-tauri/capabilities/default.json`
- To change the workspace bootstrap flow → `src/store/workspace-flow.ts`
- To modify UI layout → `src/components/layout/` + cross-check `prototype/`
- To add a new UI panel → `src/components/` + wire into `ShellLayout.tsx`
- To change security sanitization → `src/security/` + update `test/security/escape-untrusted.test.ts`
- To change build/packaging → `scripts/build.sh` + `src-tauri/tauri.conf.json`
- To understand the ACP protocol contract → `docs/superpowers/specs/2026-07-03-desktop-gui-design.md`

## Known Uncertainties

- **Git panel data source:** `GitPanel.tsx` is a static mockup. Real git status needs a dedicated Rust Tauri command shelling out to `git status --porcelain=v2`. Not yet implemented.
- **Diff computation:** `DiffView.tsx` shows old/new text side-by-side without line-level diffing. A diff library or structured ACP diff is needed for production.

## Pending Implementations

- **Editor and terminal:** Architecture is defined in `docs/superpowers/specs/2026-07-04-editor-and-terminal.md` (CodeMirror 6 + xterm.js + Rust PTY). Current `TerminalPanel.tsx` and `FilePanel.tsx` are stubs awaiting implementation per that spec.
