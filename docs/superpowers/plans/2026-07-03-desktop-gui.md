# Oh My Pi Desktop GUI Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a Tauri desktop GUI prototype that launches `omp acp`, creates ACP sessions, streams transcript/tool/permission updates, and renders them safely in a React desktop shell.

**Architecture:** The desktop GUI lives at this repo's root. The Rust Tauri backend owns process transport, ACP JSONL framing, request correlation, workspace child lifecycle, scoped file commands, and native dialogs. The React frontend owns presentation, normalized GUI state, ACP reducer semantics, safe rendering, and user actions that call Tauri commands.

**Tech Stack:** Bun (standalone repo), React 19, Vite, Tauri 2, Rust 2024, ACP JSON-RPC over stdio, `@tauri-apps/api`, `@tauri-apps/plugin-dialog`, `@tauri-apps/plugin-opener`, `lucide-react`, `marked`, `dompurify`, Bun tests for frontend logic, Rust unit tests for transport and path-scope logic.

**Execution note:** Create a dedicated worktree before implementation. Do not commit unless Dr. Lin explicitly asks.

---

## Source Requirements

Implement against `docs/superpowers/specs/2026-07-03-desktop-gui-design.md`.

**HTML prototypes** in `prototype/` are the visual ground truth for layout, component structure, and interaction patterns. Always cross-check against them when implementing UI:

- `prototype/chat.html` — main 3-pane layout: top toolbar, workspace tree sidebar, chat transcript with tool cards, composer with dual Send/Stop button, right sidebar with git panel.
- `prototype/permission.html` — permission dialog with server-supplied options and stale-disable state.
- `prototype/first-run.html` — omp detection, workspace selection, incompatible-protocol error (3 variants).
- `prototype/index.html` — navigation page with thumbnails.
- `prototype/assets/` — generated icon set (source: `prototype/pi-white.icns`).

Validated facts from the **oh-my-pi agent repository** (the external backend this GUI talks to over ACP; not in this omp-desktop repo):

- `packages/coding-agent/src/commands/acp.ts` exposes `omp acp`.
- `packages/coding-agent/src/modes/acp/acp-mode.ts` uses `AgentSideConnection` with `ndJsonStream` over stdio.
- `packages/coding-agent/src/modes/acp/acp-agent.ts` dynamically builds `configOptions`, advertises terminal auth only when the client sends `clientCapabilities.auth.terminal`, and supports session lifecycle operations.
- `packages/coding-agent/src/modes/acp/acp-client-bridge.ts` maps ACP client fs/terminal/permission capabilities.
- `packages/coding-agent/src/modes/acp/acp-event-mapper.ts` maps `tool_execution_start`, `tool_execution_update`, and `tool_execution_end` into ACP tool updates.

Toolchain conventions (biome, tsgo, `bun test --parallel`) are adopted from the oh-my-pi agent repository for consistency, but this repo carries its own standalone configs.

Tauri packaging reference is `../palangent-feature-timesheet` (external repo), but its broad fs/shell permissions are too permissive for this GUI and must not be copied as-is.

---

## File Structure

### Repo root files (standalone project)

- Create: `package.json`
  - Standalone private package (`omp-desktop`), no workspace catalog.
  - Defines `dev`, `build`, `preview`, `tauri`, `dev:app`, `build:app`, `check`, `check:types`, `lint`, `fix`, `fmt`, and `test` scripts.
  - All dependencies version-pinned directly; `@biomejs/biome` and `@typescript/native-preview` (tsgo) are devDependencies since scripts reference them.

- Create: `tsconfig.json`
  - Self-contained (no `../tsconfig.workspace.json` to extend). Merges ES2024/module/strict base with React JSX and DOM libs.

- Create: `biome.json`
  - Standalone Biome config (the repo has no parent config to inherit).

- Create: `index.html`
  - Vite/React app entry.

- Create: `vite.config.ts`
  - React plugin, fixed dev port `1421`, strict host `127.0.0.1`.

- Create: `src/main.tsx`
  - React root bootstrap.

- Create: `src/app.tsx`
  - App composition: provider, shell layout, permission modal.

- Create: `src/styles/app.css`
  - Dark desktop shell, layout grid, accessible focus styles.

### Frontend ACP/state files

- Create: `src/acp/types.ts`
  - ACP frame, request, response, notification, config option, session, tool, permission, and GUI state types.

- Create: `src/acp/methods.ts`
  - ACP method constants used by the frontend.

- Create: `src/acp/reducer.ts`
  - Deterministic reducer from local actions + backend events + ACP frames into `GuiState`.

- Create: `test/fixtures/bootstrap.jsonl`
- Create: `test/fixtures/message-streaming.jsonl`
- Create: `test/fixtures/thinking-updates.jsonl`
- Create: `test/fixtures/tool-args-progress-result.jsonl`
- Create: `test/fixtures/permission-request.jsonl`
- Create: `test/fixtures/cancellation.jsonl`
- Create: `test/fixtures/config-option-update.jsonl`
- Create: `test/fixtures/duplicate-frames.jsonl`
- Create: `test/fixtures/late-update-after-cancel.jsonl`
- Create: `test/fixtures/child-restart.jsonl`
  - Recorded or hand-authored ACP-like fixture streams used by reducer tests.

- Create: `test/reducer/idempotent-replay.test.ts`
- Create: `test/reducer/tool-call-lifecycle.test.ts`
- Create: `test/reducer/config-option-update.test.ts`
- Create: `test/reducer/cancellation-boundary.test.ts`
- Create: `test/reducer/process-lifecycle.test.ts`
- Create: `test/reducer/fixtures-harness.test.ts`
- Create: `test/reducer/message-streaming.test.ts`
  - Contract tests for deterministic reducer behavior and fixture coverage.

### Frontend Tauri IPC files

- Create: `src/tauri/types.ts`
  - Rust command request/response types and backend event types.

- Create: `src/tauri/ipc.ts`
  - Thin typed wrapper around `invoke` and `listen`.

- Create: `test/ipc/command-state-mapping.test.ts`
  - Tests command result mapping through injected invoke/listen adapters and stale command rejection.

- Create: `test/acp/protocol-version.test.ts`
  - Tests initialize sends supported ACP version and rejects incompatible response versions before authenticate/session creation.

### Frontend state/store files

- Create: `src/store/gui-store.tsx`
  - React context using `useReducer` around `reduceGuiState`.

- Create: `src/store/backend-effects.ts`
  - Effect hooks that subscribe to backend events and dispatch reducer actions.

### Frontend security/rendering files

- Create: `src/security/escape.ts`
  - `escapeHtml`, `escapeAttribute`, and text helpers.

- Create: `src/security/markdown.ts`
  - Safe Markdown-to-HTML renderer using `marked` + DOMPurify allowlist.

- Create: `src/security/ansi.ts`
  - Minimal ANSI sanitizer for prototype terminal/tool output.

- Create: `test/security/escape-untrusted.test.ts`
  - Contract tests proving untrusted content cannot render executable HTML or privileged IPC triggers.

### Frontend components

- Create: `src/components/layout/ShellLayout.tsx`
- Create: `src/components/layout/TopToolbar.tsx`
  - Replaces HeaderBar. Top toolbar with session/workspace title, ACP status, context usage ring, usage/MCP popovers, terminal toggle, left/right sidebar toggles. No mode/model/thinking (moved to Composer). See HTML prototype `prototype/chat.html`.
- Create: `src/components/layout/WorkspaceTree.tsx`
  - Replaces WorkspaceSidebar. Workspace → sessions collapsible tree. Each workspace row has hover toolbar (+ New Session, ⋯ popup: Rename / Close Project). Active session highlighted. Footer shows omp version. See HTML prototype.
- Create: `src/components/layout/RightSidebar.tsx`
  - Two tabs only: `git` and `files` (context tab excluded from prototype). Tab switching logic.
- Create: `src/components/chat/ChatPane.tsx`
- Create: `src/components/chat/MessageList.tsx`
- Create: `src/components/chat/Composer.tsx`
  - Prompt textarea + dynamic config selects (mode/model/thinking, driven by ACP configOptions) + keyboard hints + dual Send/Stop button (Send when idle, Stop when streaming). See HTML prototype.
- Create: `src/components/tools/ToolCard.tsx`
- Create: `src/components/tools/DiffView.tsx`
- Create: `src/components/onboarding/FirstRunGate.tsx`
  - Chooses between the first-run screen and the desktop shell. Renders found/missing/incompatible `omp` states from `locate_omp` and workspace start results. See `prototype/first-run.html`.
- Create: `src/components/onboarding/FirstRunScreen.tsx`
  - Three variants: detected compatible `omp`, missing `omp`, and incompatible ACP protocol. Primary actions share the same workspace-open and binary-selection helpers used by the shell.
- Create: `src/components/permissions/PermissionDialog.tsx`
- Create: `src/components/files/FilePanel.tsx`
- Create: `src/components/git/GitPanel.tsx`
  - Full git tab: branch selector, upstream sync pill, staged/unstaged groups, commit area. See HTML prototype and spec Git Tab section.
- Create: `src/components/terminal/TerminalPanel.tsx`
- Create: `src/components/dev/RawFramePanel.tsx`

### Tauri files

- Create: `src-tauri/Cargo.toml`
  - Standalone Tauri app crate (no root Cargo workspace in this repo).

- Create: `src-tauri/build.rs`
- Create: `src-tauri/tauri.conf.json`
- Create: `src-tauri/capabilities/default.json`
- Create: `src-tauri/entitlements.plist`
- Create: `src-tauri/icons/` (32x32.png, 128x128.png, 128x128@2x.png, icon.icns, icon.ico)
  - Generated from `prototype/pi-white.icns`. See Task 2 for conversion commands.
- Create: `src-tauri/src/main.rs`
- Create: `src-tauri/src/lib.rs`
- Create: `src-tauri/src/state.rs`
- Create: `src-tauri/src/commands.rs`
- Create: `src-tauri/src/acp.rs`
- Create: `src-tauri/src/transport.rs`
- Create: `src-tauri/src/workspace.rs`
- Create: `src-tauri/src/security.rs`
- Create: `src-tauri/src/errors.rs`

### Scripts

- Create: `scripts/check-rust.ts`
  - Rust preflight check. Requires `rustup` Rust, rejects Homebrew Rust for cross-target work.

- Create: `scripts/build.sh`
  - Product build source of truth. Prototype build only packages external-omp mode; sidecar branch is prepared but gated.

- Create: `scripts/version.ts`
  - Sync package version, `tauri.conf.json`, and `src-tauri/Cargo.toml`.

### Package docs/changelog

- Create: `CHANGELOG.md`
  - `[Unreleased]` with `### Added` entry for the desktop GUI prototype.

---

## Shared Contracts

### ACP method constants

Create `src/acp/methods.ts` with these constants. The transport sends raw JSON-RPC; reducer tests do not depend on the SDK package.

```ts
export const ACP_METHODS = {
  initialize: "initialize",
  authenticate: "authenticate",
  newSession: "session/new",
  loadSession: "session/load",
  listSessions: "session/list",
  resumeSession: "session/resume",
  closeSession: "session/close",
  prompt: "session/prompt",
  cancel: "session/cancel",
  setSessionConfigOption: "session/set_config_option",
  setSessionMode: "session/set_mode",
} as const;

export type AcpMethod = (typeof ACP_METHODS)[keyof typeof ACP_METHODS];

export const SUPPORTED_ACP_PROTOCOL_VERSION = 1;
export const SUPPORTED_ACP_PROTOCOL_VERSIONS = new Set<number>([SUPPORTED_ACP_PROTOCOL_VERSION]);
```

If an integration test against real `omp acp` proves a method name differs, update this file and the one failing integration fixture in the same task. Do not scatter method strings through components.

### Backend event contract

Create `src/tauri/types.ts` with this public frontend/backend boundary:

```ts
import type { AcpFrame, WorkspaceId } from "../acp/types";

export type BackendStatus = "missing_omp" | "stopped" | "starting" | "ready" | "restarting" | "stopping" | "crashed" | "incompatible_protocol";

export type BackendEvent =
  | { type: "workspace_status"; workspaceId: WorkspaceId; status: BackendStatus; message?: string }
  | { type: "acp_frame"; workspaceId: WorkspaceId; frame: AcpFrame }
  | { type: "process_stderr"; workspaceId: WorkspaceId; line: string }
  | { type: "process_exit"; workspaceId: WorkspaceId; code: number | null; signal: string | null };

export type LocateOmpResponse =
  | { found: true; path: string; version: string; searchedPaths: string[] }
  | { found: false; message: string; searchedPaths: string[] };

export type WorkspaceStartRequest = {
  workspaceId: WorkspaceId;
  cwd: string;
  ompPath?: string;
};

export type WorkspaceStartResponse = {
  workspaceId: WorkspaceId;
  status: "starting" | "ready";
};

export type AcpRequest = {
  workspaceId: WorkspaceId;
  method: string;
  params?: unknown;
};

export type AcpRequestResponse = {
  result: unknown;
};
```

### GUI state contract

Create `src/acp/types.ts` with focused types:

```ts
export type WorkspaceId = string;
export type SessionId = string;
export type ToolCallId = string;
export type PermissionRequestId = string;

export type AcpFrame =
  | { jsonrpc: "2.0"; id: string | number; result: unknown }
  | { jsonrpc: "2.0"; id: string | number; error: { code: number; message: string; data?: unknown } }
  | { jsonrpc: "2.0"; id: string | number; method: string; params?: unknown }
  | { jsonrpc: "2.0"; method: string; params?: unknown };

export type GuiConfigOption = {
  id: string;
  name: string;
  category?: string;
  type: "select" | string;
  currentValue?: string;
  options: Array<{ value: string; name: string; description?: string }>;
};

export type GuiMessage = {
  id: string;
  role: "user" | "assistant" | "system";
  text: string;
  streaming: boolean;
  thought?: string;
};

export type GuiToolCall = {
  id: ToolCallId;
  title: string;
  kind?: string;
  status: "pending" | "in_progress" | "completed" | "failed";
  rawInput?: unknown;
  rawOutput?: unknown;
  content: GuiToolContent[];
  locations: GuiToolLocation[];
};

export type GuiToolContent =
  | { type: "text"; text: string }
  | { type: "diff"; path?: string; oldText: string; newText: string }
  | { type: "terminal"; text: string };

export type GuiToolLocation = { path: string; line?: number };

export type ApprovalRisk = "low" | "medium" | "high" | "unknown";

export type ApprovalAffectedFile = {
  path: string;
  access: "read" | "write" | "execute" | "unknown";
};

export type ApprovalRequest = {
  id: PermissionRequestId;
  frameId: number;
  workspaceId: WorkspaceId;
  sessionId: SessionId;
  toolCallId: ToolCallId;
  title: string;
  subtitle?: string;
  intent: string;
  arguments?: unknown;
  affectedFiles: ApprovalAffectedFile[];
  risk: ApprovalRisk;
  options: Array<{ optionId: string; name: string; kind?: string; description?: string }>;
  stale: boolean;
  staleReason?: string;
};

export type GuiSession = {
  id: SessionId;
  cwd: string;
  title?: string;
  status: "idle" | "streaming" | "cancelling" | "closed" | "error";
  modes: unknown[];
  configOptions: Record<string, GuiConfigOption>;
  messages: GuiMessage[];
  toolCalls: Record<ToolCallId, GuiToolCall>;
};

export type WorkspaceState = {
  id: WorkspaceId;
  cwd: string;
  backendStatus: "missing_omp" | "stopped" | "starting" | "ready" | "restarting" | "stopping" | "crashed" | "incompatible_protocol";
  activeSessionId?: SessionId;
  childMessage?: string;
};

export type GuiState = {
  workspaces: Record<WorkspaceId, WorkspaceState>;
  activeWorkspaceId?: WorkspaceId;
  sessions: Record<SessionId, GuiSession>;
  pendingApprovals: Record<PermissionRequestId, ApprovalRequest>;
  rawFrames: Array<{ workspaceId: WorkspaceId; frame: AcpFrame }>;
  leftSidebarOpen: boolean;
  rightSidebarOpen: boolean;
  terminalOpen: boolean;
};

export const initialGuiState: GuiState = {
  workspaces: {},
  sessions: {},
  pendingApprovals: {},
  rawFrames: [],
  leftSidebarOpen: true,
  rightSidebarOpen: true,
  terminalOpen: false,
};
```

---

## Testing Contract

Tests must defend observable contracts. Do not add tests that read implementation source text, assert default literals, or only prove that code runs without throwing.

### ACP protocol negotiation

Create `test/acp/protocol-version.test.ts`:

- `initialize sends the latest supported protocolVersion`
  - Input: fake IPC adapter captures the `initialize` request.
  - Expected: `params.protocolVersion === SUPPORTED_ACP_PROTOCOL_VERSION` and capabilities are sent in the same request.
- `matching initialize response allows authentication to continue`
  - Input: initialize response `{ protocolVersion: 1 }`.
  - Expected: `initializeWorkspace` resolves and the caller may proceed to `authenticate`.
- `missing protocolVersion rejects before authenticate`
  - Input: initialize response without `protocolVersion`.
  - Expected: `initializeWorkspace` throws; no `authenticate` call is made.
- `unsupported protocolVersion closes workspace child and marks incompatible`
  - Input: initialize response `{ protocolVersion: 2 }` while GUI supports only `1`.
  - Expected: `stopWorkspace(workspaceId)` is called, workspace backend status becomes `incompatible_protocol`, and no session is created.
- `error message names both supported and returned versions`
  - Input: returned version `2`.
  - Expected: user-facing message includes supported version `1`, returned version `2`, and remediation text to update GUI or select a compatible `omp`.


### Reducer replay and routing

Create `test/reducer/idempotent-replay.test.ts`:

- `reduces a recorded bootstrap+stream fixture to identical GuiState across N replays`
  - Input: fixture frames for initialize, authenticate, session creation with `cwd=/repo`, config options, assistant message start, three partial deltas, and message end.
  - Expected: reducing from empty state once equals reducing the already-reduced state with the same fixture again; final session has one assistant message with concatenated text and no duplicate tool cards.
- `reduction is order-stable for independent session updates routed by sessionId`
  - Input: interleaved updates for sessions `A` and `B` in two different orderings.
  - Expected: both orderings produce equal final states per session because routing uses `sessionId`, not arrival position.
- `unknown-session update does not mutate active session and is captured as a diagnostic`
  - Input: active session `A`; update for session `ghost`.
  - Expected: session `A` is unchanged; diagnostic includes `{ type: \"unknown-session\", sessionId: \"ghost\" }`.
- `duplicate frame applied twice yields one transition`
  - Input: the same session update delivered twice.
  - Expected: no duplicate message, no duplicate tool card, and second application has no observable state diff.

### Tool-call lifecycle

Create `test/reducer/tool-call-lifecycle.test.ts`:

- `start arguments progress result collapses to one completed tool call`
  - Input: updates sharing `toolCallId=\"tc1\"`: start for `bash`, two argument deltas, progress text, and completed result.
  - Expected: one `tc1` card; status `completed`; arguments are concatenated; result output is visible.
- `failed result surfaces stderr and exit code without dropping args`
  - Input: bash start with `make`; failed result with `exitCode=2` and `stderr=\"no rule\"`.
  - Expected: card status is `failed`; stderr and exit code are visible; start arguments remain visible.
- `same toolCallId start updates existing card and different toolCallId creates another card`
  - Input: starts for `tc1`, `tc2`, then another start for `tc1`.
  - Expected: exactly two cards; `tc1` reflects the latest start payload.
- `progress before start is buffered and attached`
  - Input: progress for `tc-x`, then start for `tc-x`, then result.
  - Expected: one `tc-x` card with the early progress attached; no orphan card.
- `edit diff result replaces interim content while preserving start args`
  - Input: edit start with `path=\"a.ts\"`, then diff result.
  - Expected: diff is visible; `path` remains visible; diff is not duplicated into chat messages.

### Assistant message streaming

Create `test/reducer/message-streaming.test.ts`:

- `string deltas concatenate into one streaming message`
  - Input: session with no messages; three `sessionUpdate: "string"` deltas for text `"Hello"`, `" world"`, `"!"`.
  - Expected: one assistant message with `text === "Hello world!"` and `streaming === true`.
- `message with status complete sets streaming to false`
  - Input: streaming message; delta with `status: "complete"`.
  - Expected: `streaming === false`; session status returns to `idle`.
- `reasoning deltas concatenate into thought field`
  - Input: two `sessionUpdate: "reasoning"` deltas.
  - Expected: one assistant message with `thought` concatenated and `text` empty.
- `new string delta after completed message starts a new message`
  - Input: completed assistant message; new string delta.
  - Expected: two messages; the second is streaming.

### Dynamic config options

Create `test/reducer/config-option-update.test.ts`:

- `session with only mode option renders no model selector`
  - Input: session response with only `{ id: \"mode\" }`.
  - Expected: `configOptions` has only `mode`; derived panel list excludes `model`.
- `config_option_update changes one option without touching siblings`
  - Input: mode current value `plan`, model current value `gpt-5`; update mode to `default`.
  - Expected: mode changes; model remains `gpt-5`.
- `config_option_update may introduce a new option`
  - Input: state has only `mode`; update introduces full `thinking` metadata.
  - Expected: `thinking` is added and selectable.
- `changed option metadata refreshes options and clears invalid currentValue`
  - Input: model options `[a,b]`, current `b`; update options `[a,c]`.
  - Expected: options become `[a,c]`; current value is cleared because `b` is no longer selectable.

### Cancellation and process boundaries

Create `test/reducer/cancellation-boundary.test.ts`:

- `late assistant delta after cancel is late output, not transcript append`
  - Input: streaming session, cancel action, then stray assistant delta.
  - Expected: transcript text is unchanged; late-output buffer records the delta; status does not return to `streaming`.
- `late tool result after cancellation does not make the card completed`
  - Input: cancelled turn with running tool `tc1`, then result.
  - Expected: card is not shown as fresh completed output; late result is marked late.
- `cancel on idle session is no-op`
  - Input: idle session and cancel action.
  - Expected: returned state equals input.
- `cancel marks all approvals for the session stale`
  - Input: streaming session with two pending approvals.
  - Expected: no approval for that session remains submittable.

Create `test/reducer/process-lifecycle.test.ts`:

- `crash event marks backend error and preserves transcript`
  - Input: live session with messages; process crashed event.
  - Expected: backend status is error/crashed; session read-only or error; messages length unchanged; approvals stale.
- `ready after restart does not merge new server frames into old transcript`
  - Input: crash, restarting, ready with new server instance.
  - Expected: old transcript remains read-only until explicit reload/resume.
- `stopped event disables pending approvals`
  - Input: streaming session with pending approval; stopped event.
  - Expected: approval is stale and cannot submit.

### Permission freshness and IPC mapping

Create `test/permissions/stale-disabling.test.ts`:

- `fresh approval becomes unsubmittable after cancel`
  - Input: permission with allow/reject options, then cancel.
  - Expected: options no longer submit; submit path returns stale rejection.
- `child restart creates a distinct new approval even with same toolCallId`
  - Input: approval for `tc1`, process restart, then approval for `tc1` from new server instance.
  - Expected: old approval stale; new approval submittable.
- `session close disables approvals`
  - Input: pending approval and session close.
  - Expected: approval stale.
- `option replacement invalidates old approval`
  - Input: request options `[allow,reject]`, then same tool call options `[allow_once,reject]`.
  - Expected: first approval stale; second approval submittable with exact new option ids.
- `decision payload preserves sessionId toolCallId optionId`
  - Input: resolve with `optionId=\"allow_once\"`.
  - Expected: emitted payload equals the original triple; no rewriting.

Create `test/ipc/command-state-mapping.test.ts`:

- `submitApproval maps bound identifiers without renaming`
  - Input: fresh approval resolved with `allow_once`.
  - Expected: fake backend observes `{ sessionId, toolCallId, optionId: \"allow_once\" }`.
- `submitApproval on stale approval makes no backend call`
  - Input: stale approval and submit attempt.
  - Expected: no backend command invoked; state records stale rejection.
- `cancelTurn only cancels the named session`
  - Input: sessions `A` and `B` both streaming; cancel `A`.
  - Expected: only `A` becomes cancelling; command payload carries only `A`.
- `path escape is refused by command validator`
  - Input: read `/etc/passwd` while workspace root is `/repo`.
  - Expected: path-scope error; no file content.
- `backend child events bridge into reducer without transformation`
  - Input: fake event emitter emits ready/crashed/stopped.
  - Expected: output state equals direct reducer input.

### Security rendering

Create `test/security/escape-untrusted.test.ts`:

- `assistant HTML payload renders inertly`
  - Input: `<script>window.__TAURI__.invoke(\"quit\")</script><img src=x onerror=alert(1)>`.
  - Expected: no script element, no inline event handler, no Tauri invocation.
- `raw frame pane cannot break out of text context`
  - Input: `</textarea><script>doEvil()</script>{{x}}`.
  - Expected: text content equals input; no script node.
- `ANSI terminal output strips escape codes and escapes HTML`
  - Input: `\\x1b[31m<svg/onload=alert(1)>\\x1b[0m`.
  - Expected: no escape bytes, no executable attribute, visible plain text.
- `diff line containing javascript link is not a link`
  - Input: diff line `+<a href=javascript:evil>x</a>`.
  - Expected: no anchor node; no `javascript:` attribute.
- `Markdown allowlist strips script and iframe`
  - Input: Markdown with `<script>`, `<iframe>`, and normal HTTPS link.
  - Expected: script/iframe absent; HTTPS link has `rel=\"noopener noreferrer\"`.
- `HTML preview has no Tauri IPC`
  - Input: untrusted HTML preview document.
  - Expected: preview realm has no `window.__TAURI__`.
- `rendered content cannot mutate omp path setting`
  - Input: tool output text suggesting a malicious omp path.
  - Expected: stored omp path is unchanged.

### Fixture harness

Create `test/reducer/fixtures-harness.test.ts`:

- `fixture suite covers all required categories`
  - Input: files under `test/fixtures`.
  - Expected: set contains `bootstrap`, `message-streaming`, `thinking-updates`, `tool-args-progress-result`, `permission-request`, `cancellation`, `config-option-update`, `duplicate-frames`, `late-update-after-cancel`, and `child-restart`.
- `every fixture reduces without throwing`
  - Input: each fixture file.
  - Expected: final state has at least one session or a diagnostic; reducer does not throw.

### Rust transport tests

Create co-located Rust `#[cfg(test)]` modules in `src-tauri/src/transport.rs` and split them into helper modules if the file grows:

- NDJSON framing:
  - complete frame with newline emits one frame and empty residual.
  - partial line emits nothing until newline.
  - multiple frames in one chunk preserve residual bytes.
  - malformed JSON line produces parse error and parser recovers on following valid frame.
  - blank lines are ignored.
  - `\\r\\n` line endings parse without leaking `\\r`.
- Write serialization:
  - concurrent requests produce complete non-interleaved JSON lines.
  - responses resolve waiters by JSON-RPC id, not arrival order.
- Process lifecycle:
  - start to ready captures server instance once.
  - close kills after timeout if graceful stop hangs.
  - crash surfaces stderr tail and keeps last server instance id for stale approval binding.
  - close on stopped child is idempotent.
- stdout/stderr separation:
  - stderr lines never enter NDJSON parser.
  - non-JSON stdout banner becomes diagnostic and parsing resumes.

---

## Task 1: Scaffold Standalone Desktop Project

**Files:**

- Create: `package.json`
- Create: `tsconfig.json`
- Create: `biome.json`
- Create: `index.html`
- Create: `vite.config.ts`
- Create: `src/main.tsx`
- Create: `src/app.tsx`
- Create: `src/styles/app.css`
- Create: `CHANGELOG.md`

- [ ] **Step 1: Create root package manifest**

Create `package.json` at the repo root. This is a standalone private package — no workspace catalog, all dependencies version-pinned directly:

```json
{
  "type": "module",
  "name": "omp-desktop",
  "version": "0.0.0",
  "private": true,
  "description": "Tauri desktop GUI prototype for Oh My Pi ACP sessions",
  "homepage": "https://omp.sh",
  "author": "Can Boluk",
  "license": "MIT",
  "scripts": {
    "dev": "vite --host 127.0.0.1 --port 1421",
    "build": "vite build",
    "preview": "vite preview --host 127.0.0.1 --port 1421",
    "tauri": "tauri",
    "dev:app": "bun scripts/check-rust.ts && tauri dev",
    "build:app": "bun scripts/check-rust.ts && ./scripts/build.sh current",
    "check": "biome check . && bun run check:types",
    "check:types": "tsgo -p tsconfig.json --noEmit",
    "lint": "biome lint .",
    "fix": "biome check --write --unsafe .",
    "fmt": "biome format --write .",
    "test": "bun test --parallel"
  },
  "dependencies": {
    "@tauri-apps/api": "^2.10.1",
    "@tauri-apps/plugin-dialog": "^2.6.0",
    "@tauri-apps/plugin-opener": "^2",
    "dompurify": "^3.3.0",
    "lucide-react": "^1.17.0",
    "marked": "^18.0.5",
    "react": "19.2.7",
    "react-dom": "19.2.7"
  },
  "devDependencies": {
    "@biomejs/biome": "^2.4.16",
    "@tauri-apps/cli": "^2.10.0",
    "@types/bun": "^1.3.14",
    "@types/react": "^19.2.17",
    "@types/react-dom": "^19.2.3",
    "@typescript/native-preview": "7.0.0-dev.20260609.1",
    "@vitejs/plugin-react": "^4.6.0",
    "happy-dom": "^20.6.1",
    "vite": "^8.0.16"
  },
  "engines": {
    "bun": ">=1.3.14"
  }
}
```

- [ ] **Step 2: Create TypeScript config**

Create `tsconfig.json` (self-contained — no `../tsconfig.workspace.json` to extend):

```json
{
  "include": ["src", "scripts", "test", "vite.config.ts"],
  "exclude": ["node_modules", "dist", "src-tauri"],
  "compilerOptions": {
    "target": "ES2024",
    "module": "ESNext",
    "lib": ["ES2024", "DOM", "DOM.Iterable"],
    "moduleResolution": "Bundler",
    "moduleDetection": "force",
    "strict": true,
    "skipLibCheck": true,
    "allowArbitraryExtensions": true,
    "verbatimModuleSyntax": true,
    "noEmit": true,
    "resolveJsonModule": true,
    "esModuleInterop": true,
    "forceConsistentCasingInFileNames": true,
    "jsx": "react-jsx",
    "types": ["bun", "react", "react-dom"]
  }
}
```

- [ ] **Step 3: Create Biome config**

Create `biome.json` (standalone — this repo has no parent Biome config to inherit):

```json
{
  "vcs": { "enabled": true, "clientKind": "git", "useIgnoreFile": true, "defaultBranch": "main" },
  "linter": {
    "enabled": true,
    "includes": ["**"],
    "rules": {
      "preset": "recommended",
      "a11y": "off",
      "correctness": {
        "noUnusedImports": "error",
        "noUnusedVariables": { "level": "warn", "fix": "none" },
        "noVoidTypeReturn": "off"
      },
      "style": { "noNonNullAssertion": "off", "useConst": "error", "useNodejsImportProtocol": "off" },
      "suspicious": { "noExplicitAny": "off", "noControlCharactersInRegex": "off", "noEmptyInterface": "off", "noConstEnum": "off" }
    }
  },
  "formatter": { "enabled": true, "indentStyle": "tab", "indentWidth": 3, "lineWidth": 120, "lineEnding": "lf" },
  "javascript": { "formatter": { "semicolons": "always", "quoteStyle": "double", "trailingCommas": "all", "bracketSpacing": true, "arrowParentheses": "asNeeded" } },
  "files": { "includes": ["src/**/*.ts", "src/**/*.tsx", "test/**/*.ts", "scripts/**/*.ts", "*.ts"] },
  "assist": { "actions": { "source": { "organizeImports": "on" } } }
}
```

- [ ] **Step 4: Create Vite entry files**

Create `index.html`:

```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Oh My Pi Desktop</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.tsx"></script>
  </body>
</html>
```

Create `vite.config.ts`:

```ts
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  server: { host: "127.0.0.1", port: 1421, strictPort: true },
});
```

Create `src/main.tsx`:

```tsx
import { createRoot } from "react-dom/client";
import { App } from "./app";
import "./styles/app.css";

const root = document.getElementById("root");
if (!root) {
  throw new Error("Missing #root element");
}

createRoot(root).render(<App />);
```

Create `src/app.tsx`:

```tsx
export function App() {
  return <div className="app-shell">Oh My Pi Desktop</div>;
}
```

Create `src/styles/app.css`:

```css
:root {
  color-scheme: dark;
  font-family: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  background: #0d1117;
  color: #e6edf3;
}

* { box-sizing: border-box; }

html, body, #root { width: 100%; height: 100%; margin: 0; }

button, input, textarea, select { font: inherit; }

button:focus-visible, input:focus-visible, textarea:focus-visible, select:focus-visible {
  outline: 2px solid #58a6ff;
  outline-offset: 2px;
}

.app-shell { min-height: 100%; display: grid; place-items: center; background: #0d1117; }
```

Create `CHANGELOG.md`:

```markdown
# Changelog

## [Unreleased]

### Added

- Added the initial Tauri desktop GUI for ACP session visualization.
```

- [ ] **Step 5: Run project checks**

Run:

```bash
bun install
bun run check
bun run build
```

Expected:

- `bun install` completes.
- `biome check` and `tsgo` pass.
- Vite build emits `dist`.

---

## Task 2: Add Tauri Shell and Rust Preflight

**Files:**

- Create: `src-tauri/Cargo.toml`
- Create: `src-tauri/build.rs`
- Create: `src-tauri/tauri.conf.json`
- Create: `src-tauri/capabilities/default.json`
- Create: `src-tauri/entitlements.plist`
- Create: `src-tauri/src/main.rs`
- Create: `src-tauri/src/lib.rs`
- Create: `scripts/check-rust.ts`

- [ ] **Step 1: Create Tauri Cargo manifest**

Create `src-tauri/Cargo.toml`:

```toml
[package]
name = "omp-desktop-gui"
version = "0.0.0"
description = "Oh My Pi desktop GUI"
authors = ["Can Boluk"]
license = "MIT"
repository = "https://github.com/can1357/oh-my-pi"
edition = "2024"

[lib]
name = "omp_desktop_gui_lib"
crate-type = ["staticlib", "cdylib", "rlib"]

[build-dependencies]
tauri-build = { version = "2", features = [] }

[dependencies]
anyhow = "1"
serde = { version = "1", features = ["derive"] }
serde_json = "1"
tauri = { version = "2", features = [] }
tauri-plugin-dialog = "2"
tauri-plugin-opener = "2"
tokio = { version = "1", features = ["io-util", "macros", "process", "rt-multi-thread", "sync", "time"] }
```

- [ ] **Step 2: Create Tauri build and config files**

Create `src-tauri/build.rs`:

```rust
fn main() {
    tauri_build::build();
}
```

Create `src-tauri/tauri.conf.json`:

```json
{
  "$schema": "https://schema.tauri.app/config/2",
  "productName": "Oh My Pi Desktop",
  "version": "0.0.0",
  "identifier": "sh.omp.desktop",
  "build": {
    "beforeDevCommand": "bun run dev",
    "devUrl": "http://127.0.0.1:1421",
    "beforeBuildCommand": "bun run build",
    "frontendDist": "../dist"
  },
  "app": {
    "windows": [
      {
        "title": "Oh My Pi Desktop",
        "width": 1440,
        "height": 920,
        "minWidth": 960,
        "minHeight": 640,
        "devtools": true
      }
    ],
    "security": {
      "csp": "default-src 'self'; img-src 'self' asset: http://asset.localhost data: blob:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; connect-src 'self' ipc: http://ipc.localhost; script-src 'self'"
    }
  },
  "bundle": {
    "active": true,
    "targets": "all",
    "icon": [
      "icons/32x32.png",
      "icons/128x128.png",
      "icons/128x128@2x.png",
      "icons/icon.icns",
      "icons/icon.ico"
    ],
    "macOS": {
      "entitlements": "entitlements.plist"
    }
  }
}
```

Application icon source: `prototype/pi-white.icns` (1024×1024 π logo, provided by Dr. Lin). Before building, generate the platform icon set from it:

```bash
mkdir -p src-tauri/icons
sips -s format png -z 32 32 prototype/pi-white.icns --out src-tauri/icons/32x32.png
sips -s format png -z 128 128 prototype/pi-white.icns --out src-tauri/icons/128x128.png
sips -s format png -z 256 256 prototype/pi-white.icns --out src-tauri/icons/128x128@2x.png
cp prototype/pi-white.icns src-tauri/icons/icon.icns
# icon.ico requires a Windows tool (e.g. png2ico or ImageMagick) — generate on Windows host or CI
```


Create `src-tauri/capabilities/default.json`:

```json
{
  "$schema": "../gen/schemas/desktop-schema.json",
  "identifier": "default",
  "description": "Capability for the main Oh My Pi Desktop window",
  "windows": ["main"],
  "permissions": [
    "core:default",
    "dialog:default",
    "opener:default"
  ]
}
```

Create `src-tauri/entitlements.plist`:

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>com.apple.security.cs.allow-jit</key>
  <true/>
  <key>com.apple.security.cs.allow-unsigned-executable-memory</key>
  <true/>
  <key>com.apple.security.cs.disable-library-validation</key>
  <true/>
</dict>
</plist>
```

- [ ] **Step 3: Create Rust entrypoint**

Create `src-tauri/src/main.rs`:

```rust
fn main() {
    omp_desktop_gui_lib::run();
}
```

Create `src-tauri/src/lib.rs`:

```rust
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .run(tauri::generate_context!())
        .expect("error while running Oh My Pi Desktop");
}
```

- [ ] **Step 4: Add Rust preflight script**

Create `scripts/check-rust.ts`:

```ts
import { $ } from "bun";

const rustc = await $`rustc --version --verbose`.quiet().nothrow();
if (rustc.exitCode !== 0) {
  console.error("Rust is required for Tauri development. Install it with rustup: https://rustup.rs");
  process.exit(1);
}

const output = rustc.text();
if (!output.includes("release:")) {
  console.error("Unable to parse rustc --version --verbose output.");
  process.exit(1);
}

const rustup = await $`rustup show active-toolchain`.quiet().nothrow();
if (rustup.exitCode !== 0) {
  console.error("Rust must be managed by rustup for Tauri target discovery. Install rustup and select a stable toolchain.");
  process.exit(1);
}

console.log(`Using ${rustup.text().trim()}`);
```

- [ ] **Step 5: Run Tauri dev check**

Run:

```bash
bun run check
bun run tauri info
```

Expected:

- TypeScript check passes.
- `tauri info` prints environment information and does not fail on missing config.

---

## Task 3: Implement Rust Backend State, Commands, and Scoped Paths

**Files:**

- Create: `src-tauri/src/errors.rs`
- Create: `src-tauri/src/state.rs`
- Create: `src-tauri/src/security.rs`
- Create: `src-tauri/src/workspace.rs`
- Create: `src-tauri/src/commands.rs`
- Modify: `src-tauri/src/lib.rs`

- [ ] **Step 1: Add Rust modules to lib**

Modify `src-tauri/src/lib.rs`:

```rust
mod commands;
mod errors;
mod security;
mod state;
mod workspace;

use state::AppState;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(AppState::default())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            commands::locate_omp,
            commands::start_workspace,
            commands::stop_workspace,
            commands::restart_workspace,
            commands::list_workspace_files,
            commands::read_workspace_file,
            commands::write_workspace_file,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Oh My Pi Desktop");
}
```

- [ ] **Step 2: Define error type**

Create `src-tauri/src/errors.rs`:

```rust
use serde::Serialize;

#[derive(Debug, Serialize)]
pub struct CommandError {
    pub code: &'static str,
    pub message: String,
}

impl CommandError {
    pub fn new(code: &'static str, message: impl Into<String>) -> Self {
        Self { code, message: message.into() }
    }
}

pub type CommandResult<T> = Result<T, CommandError>;
```

- [ ] **Step 3: Define shared state**

Create `src-tauri/src/state.rs`:

```rust
use std::collections::HashMap;
use std::path::PathBuf;
use std::process::Child;
use std::sync::Mutex;

#[derive(Debug)]
pub struct WorkspaceProcess {
    pub workspace_id: String,
    pub cwd: PathBuf,
    pub omp_path: PathBuf,
    pub child: Option<Child>,
}

#[derive(Default)]
pub struct AppState {
    pub workspaces: Mutex<HashMap<String, WorkspaceProcess>>,
}
```

This task stores `Child` temporarily. Task 4 replaces it with async transport state.

- [ ] **Step 4: Implement scoped path checks**

Create `src-tauri/src/security.rs`:

```rust
use std::path::{Component, Path, PathBuf};

use crate::errors::{CommandError, CommandResult};

pub fn normalize_child_path(workspace: &Path, requested: &Path) -> CommandResult<PathBuf> {
    let candidate = if requested.is_absolute() {
        requested.to_path_buf()
    } else {
        workspace.join(requested)
    };

    let mut normalized = PathBuf::new();
    for component in candidate.components() {
        match component {
            Component::Prefix(prefix) => normalized.push(prefix.as_os_str()),
            Component::RootDir => normalized.push(component.as_os_str()),
            Component::CurDir => {}
            Component::ParentDir => {
                normalized.pop();
            }
            Component::Normal(part) => normalized.push(part),
        }
    }

    if !normalized.starts_with(workspace) {
        return Err(CommandError::new(
            "path_outside_workspace",
            format!("Path {} is outside workspace {}", normalized.display(), workspace.display()),
        ));
    }

    Ok(normalized)
}

#[cfg(test)]
mod tests {
    use super::normalize_child_path;
    use std::path::Path;

    #[test]
    fn accepts_child_path_inside_workspace() {
        let path = normalize_child_path(Path::new("/tmp/project"), Path::new("src/main.ts")).unwrap();
        assert_eq!(path, Path::new("/tmp/project/src/main.ts"));
    }

    #[test]
    fn rejects_parent_escape() {
        let err = normalize_child_path(Path::new("/tmp/project"), Path::new("../secret.txt")).unwrap_err();
        assert_eq!(err.code, "path_outside_workspace");
    }
}
```

- [ ] **Step 5: Implement workspace file commands**

Create `src-tauri/src/workspace.rs`:

```rust
use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};

use crate::errors::{CommandError, CommandResult};
use crate::security::normalize_child_path;

#[derive(Debug, Serialize)]
pub struct FileEntry {
    pub path: String,
    pub is_dir: bool,
}

pub fn list_files(cwd: &Path, relative: Option<&Path>) -> CommandResult<Vec<FileEntry>> {
    let target = match relative {
        Some(path) => normalize_child_path(cwd, path)?,
        None => cwd.to_path_buf(),
    };
    let mut entries = Vec::new();
    for entry in fs::read_dir(&target).map_err(|error| CommandError::new("read_dir_failed", error.to_string()))? {
        let entry = entry.map_err(|error| CommandError::new("read_dir_entry_failed", error.to_string()))?;
        let file_type = entry.file_type().map_err(|error| CommandError::new("file_type_failed", error.to_string()))?;
        let path = entry.path();
        if let Ok(relative_path) = path.strip_prefix(cwd) {
            entries.push(FileEntry {
                path: relative_path.to_string_lossy().to_string(),
                is_dir: file_type.is_dir(),
            });
        }
    }
    entries.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(entries)
}

pub fn read_file(cwd: &Path, relative: &Path) -> CommandResult<String> {
    let target = normalize_child_path(cwd, relative)?;
    fs::read_to_string(target).map_err(|error| CommandError::new("read_file_failed", error.to_string()))
}

pub fn write_file(cwd: &Path, relative: &Path, content: &str) -> CommandResult<()> {
    let target = normalize_child_path(cwd, relative)?;
    fs::write(target, content).map_err(|error| CommandError::new("write_file_failed", error.to_string()))
}
```

Create initial command handlers in `src-tauri/src/commands.rs`:

```rust
use std::path::PathBuf;
use std::process::Command;

use serde::{Deserialize, Serialize};
use tauri::State;

use crate::errors::{CommandError, CommandResult};
use crate::state::{AppState, WorkspaceProcess};
use crate::workspace::{self, FileEntry};

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocateOmpResponse {
    pub found: bool,
    pub path: Option<String>,
    pub version: Option<String>,
    pub message: Option<String>,
    pub searched_paths: Vec<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceRequest {
    pub workspace_id: String,
    pub cwd: String,
    pub omp_path: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceFileRequest {
    pub workspace_id: String,
    pub path: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceWriteRequest {
    pub workspace_id: String,
    pub path: String,
    pub content: String,
}

#[tauri::command]
pub fn locate_omp() -> LocateOmpResponse {
    // Common paths to search for the omp binary
    let candidate_dirs = [
        "/usr/local/bin",
        "/opt/homebrew/bin",
        "/usr/bin",
        &*format!("{}/.bun/bin", std::env::var("HOME").unwrap_or_default()),
        &*format!("{}/.cargo/bin", std::env::var("HOME").unwrap_or_default()),
    ];
    let searched_paths: Vec<String> = std::env::var("PATH")
        .unwrap_or_default()
        .split(':')
        .map(String::from)
        .chain(candidate_dirs.iter().map(|d| d.to_string()))
        .collect::<Vec<_>>();

    let output = Command::new("omp").arg("--version").output();
    match output {
        Ok(output) if output.status.success() => {
            let path = which("omp").unwrap_or_else(|| "omp".to_string());
            LocateOmpResponse {
                found: true,
                path: Some(path),
                version: Some(String::from_utf8_lossy(&output.stdout).trim().to_string()),
                message: None,
                searched_paths,
            }
        }
        Ok(output) => LocateOmpResponse {
            found: false,
            path: None,
            version: None,
            message: Some(String::from_utf8_lossy(&output.stderr).trim().to_string()),
            searched_paths,
        },
        Err(error) => LocateOmpResponse {
            found: false,
            path: None,
            version: None,
            message: Some(error.to_string()),
            searched_paths,
        },
    }
}

/// Minimal `which` implementation: search PATH for `omp`.
fn which(bin: &str) -> Option<String> {
    let path = std::env::var("PATH").ok()?;
    for dir in path.split(':') {
        let candidate = std::path::Path::new(dir).join(bin);
        if candidate.is_file() {
            return Some(candidate.to_string_lossy().to_string());
        }
    }
    None
}

#[tauri::command]
pub fn start_workspace(state: State<'_, AppState>, request: WorkspaceRequest) -> CommandResult<()> {
    let cwd = PathBuf::from(&request.cwd);
    if !cwd.is_dir() {
        return Err(CommandError::new("invalid_workspace", format!("{} is not a directory", cwd.display())));
    }
    let omp_path = PathBuf::from(request.omp_path.unwrap_or_else(|| "omp".to_string()));
    let mut workspaces = state.workspaces.lock().map_err(|_| CommandError::new("state_poisoned", "Workspace state is unavailable"))?;
    workspaces.insert(request.workspace_id.clone(), WorkspaceProcess {
        workspace_id: request.workspace_id,
        cwd,
        omp_path,
        child: None,
    });
    Ok(())
}

#[tauri::command]
pub fn stop_workspace(state: State<'_, AppState>, workspace_id: String) -> CommandResult<()> {
    let mut workspaces = state.workspaces.lock().map_err(|_| CommandError::new("state_poisoned", "Workspace state is unavailable"))?;
    workspaces.remove(&workspace_id);
    Ok(())
}

#[tauri::command]
pub fn restart_workspace(state: State<'_, AppState>, workspace_id: String) -> CommandResult<()> {
    let workspaces = state.workspaces.lock().map_err(|_| CommandError::new("state_poisoned", "Workspace state is unavailable"))?;
    if !workspaces.contains_key(&workspace_id) {
        return Err(CommandError::new("unknown_workspace", workspace_id));
    }
    Ok(())
}

#[tauri::command]
pub fn list_workspace_files(state: State<'_, AppState>, request: WorkspaceFileRequest) -> CommandResult<Vec<FileEntry>> {
    let workspaces = state.workspaces.lock().map_err(|_| CommandError::new("state_poisoned", "Workspace state is unavailable"))?;
    let workspace = workspaces.get(&request.workspace_id).ok_or_else(|| CommandError::new("unknown_workspace", &request.workspace_id))?;
    let relative = request.path.as_ref().map(PathBuf::from);
    workspace::list_files(&workspace.cwd, relative.as_deref())
}

#[tauri::command]
pub fn read_workspace_file(state: State<'_, AppState>, request: WorkspaceFileRequest) -> CommandResult<String> {
    let workspaces = state.workspaces.lock().map_err(|_| CommandError::new("state_poisoned", "Workspace state is unavailable"))?;
    let workspace = workspaces.get(&request.workspace_id).ok_or_else(|| CommandError::new("unknown_workspace", &request.workspace_id))?;
    let path = request.path.ok_or_else(|| CommandError::new("missing_path", "path is required"))?;
    workspace::read_file(&workspace.cwd, PathBuf::from(path).as_path())
}

#[tauri::command]
pub fn write_workspace_file(state: State<'_, AppState>, request: WorkspaceWriteRequest) -> CommandResult<()> {
    let workspaces = state.workspaces.lock().map_err(|_| CommandError::new("state_poisoned", "Workspace state is unavailable"))?;
    let workspace = workspaces.get(&request.workspace_id).ok_or_else(|| CommandError::new("unknown_workspace", &request.workspace_id))?;
    workspace::write_file(&workspace.cwd, PathBuf::from(request.path).as_path(), &request.content)
}
```

- [ ] **Step 6: Run Rust tests**

Run:

```bash
cd src-tauri && cargo test
```

Expected:

- `security::tests::accepts_child_path_inside_workspace` passes.
- `security::tests::rejects_parent_escape` passes.

---

## Task 4: Implement ACP Transport in Rust

**Files:**

- Create: `src-tauri/src/acp.rs`
- Create: `src-tauri/src/transport.rs`
- Modify: `src-tauri/src/state.rs`
- Modify: `src-tauri/src/commands.rs`
- Modify: `src-tauri/src/lib.rs`

- [ ] **Step 1: Define ACP frame types**

Create `src-tauri/src/acp.rs`:

```rust
use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JsonRpcRequest {
    pub jsonrpc: String,
    pub id: u64,
    pub method: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub params: Option<Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(untagged)]
pub enum JsonRpcFrame {
    Response { jsonrpc: String, id: u64, result: Value },
    Error { jsonrpc: String, id: u64, error: JsonRpcError },
    Request { jsonrpc: String, id: u64, method: String, params: Option<Value> },
    Notification { jsonrpc: String, method: String, params: Option<Value> },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct JsonRpcError {
    pub code: i64,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub data: Option<Value>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum BackendEvent {
    WorkspaceStatus { workspace_id: String, status: String, message: Option<String> },
    AcpFrame { workspace_id: String, frame: JsonRpcFrame },
    ProcessStderr { workspace_id: String, line: String },
    ProcessExit { workspace_id: String, code: Option<i32>, signal: Option<String> },
}
```

- [ ] **Step 2: Implement line parsing and request writing**

Create `src-tauri/src/transport.rs`:

```rust
use std::collections::HashMap;
use std::process::Stdio;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;

use serde_json::Value;
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, ChildStdin, Command};
use tokio::sync::{oneshot, Mutex};

use crate::acp::{BackendEvent, JsonRpcFrame, JsonRpcRequest};
use crate::errors::{CommandError, CommandResult};

pub struct AcpTransport {
    workspace_id: String,
    next_id: AtomicU64,
    stdin: Mutex<ChildStdin>,
    pending: Mutex<HashMap<u64, oneshot::Sender<CommandResult<Value>>>>,
    child: Mutex<Child>,
}

impl AcpTransport {
    pub async fn spawn(app: AppHandle, workspace_id: String, cwd: String, omp_path: String) -> CommandResult<Arc<Self>> {
        let mut child = Command::new(omp_path)
            .arg("acp")
            .current_dir(cwd)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|error| CommandError::new("spawn_failed", error.to_string()))?;

        let stdin = child.stdin.take().ok_or_else(|| CommandError::new("missing_stdin", "child stdin unavailable"))?;
        let stdout = child.stdout.take().ok_or_else(|| CommandError::new("missing_stdout", "child stdout unavailable"))?;
        let stderr = child.stderr.take().ok_or_else(|| CommandError::new("missing_stderr", "child stderr unavailable"))?;

        let transport = Arc::new(Self {
            workspace_id: workspace_id.clone(),
            next_id: AtomicU64::new(1),
            stdin: Mutex::new(stdin),
            pending: Mutex::new(HashMap::new()),
            child: Mutex::new(child),
        });

        spawn_stdout_reader(app.clone(), workspace_id.clone(), stdout, transport.clone());
        spawn_stderr_reader(app.clone(), workspace_id.clone(), stderr);
        spawn_exit_waiter(app, workspace_id, transport.clone());

        Ok(transport)
    }

    pub async fn request(&self, method: String, params: Option<Value>) -> CommandResult<Value> {
        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        let request = JsonRpcRequest { jsonrpc: "2.0".to_string(), id, method, params };
        let line = serde_json::to_string(&request).map_err(|error| CommandError::new("serialize_request_failed", error.to_string()))?;
        let (sender, receiver) = oneshot::channel();
        self.pending.lock().await.insert(id, sender);
        let write_result = async {
            let mut stdin = self.stdin.lock().await;
            stdin.write_all(line.as_bytes()).await?;
            stdin.write_all(b"\n").await?;
            stdin.flush().await
        }
        .await;
        if let Err(error) = write_result {
            self.pending.lock().await.remove(&id);
            return Err(CommandError::new("write_request_failed", error.to_string()));
        }
        receiver.await.map_err(|_| CommandError::new("response_channel_closed", "ACP response channel closed"))?
    }

    pub async fn respond(&self, id: u64, result: Value) -> CommandResult<()> {
        let response = serde_json::json!({ "jsonrpc": "2.0", "id": id, "result": result });
        let line = serde_json::to_string(&response).map_err(|error| CommandError::new("serialize_response_failed", error.to_string()))?;
        let mut stdin = self.stdin.lock().await;
        stdin.write_all(line.as_bytes()).await.map_err(|error| CommandError::new("write_response_failed", error.to_string()))?;
        stdin.write_all(b"\n").await.map_err(|error| CommandError::new("write_response_failed", error.to_string()))?;
        stdin.flush().await.map_err(|error| CommandError::new("write_response_failed", error.to_string()))
    }

    pub async fn kill(&self) -> CommandResult<()> {
        let mut child = self.child.lock().await;
        child.kill().await.map_err(|error| CommandError::new("kill_failed", error.to_string()))
    }
}

pub fn parse_frame_line(line: &str) -> CommandResult<JsonRpcFrame> {
    serde_json::from_str(line).map_err(|error| CommandError::new("parse_frame_failed", error.to_string()))
}

fn spawn_stdout_reader(app: AppHandle, workspace_id: String, stdout: tokio::process::ChildStdout, transport: Arc<AcpTransport>) {
    tauri::async_runtime::spawn(async move {
        let mut lines = BufReader::new(stdout).lines();
        while let Ok(Some(line)) = lines.next_line().await {
            match parse_frame_line(&line) {
                Ok(frame) => {
                    match &frame {
                        JsonRpcFrame::Response { id, result, .. } => {
                            if let Some(sender) = transport.pending.lock().await.remove(id) {
                                let _ = sender.send(Ok(result.clone()));
                            }
                        }
                        JsonRpcFrame::Error { id, error, .. } => {
                            if let Some(sender) = transport.pending.lock().await.remove(id) {
                                let _ = sender.send(Err(CommandError::new("acp_error", error.message.clone())));
                            }
                        }
                        JsonRpcFrame::Request { .. } | JsonRpcFrame::Notification { .. } => {}
                    }
                    let _ = app.emit("omp://backend-event", BackendEvent::AcpFrame { workspace_id: workspace_id.clone(), frame });
                }
                Err(error) => {
                    let _ = app.emit("omp://backend-event", BackendEvent::WorkspaceStatus {
                        workspace_id: workspace_id.clone(),
                        status: "crashed".to_string(),
                        message: Some(error.message),
                    });
                }
            }
        }
    });
}

fn spawn_stderr_reader(app: AppHandle, workspace_id: String, stderr: tokio::process::ChildStderr) {
    tauri::async_runtime::spawn(async move {
        let mut lines = BufReader::new(stderr).lines();
        while let Ok(Some(line)) = lines.next_line().await {
            let _ = app.emit("omp://backend-event", BackendEvent::ProcessStderr { workspace_id: workspace_id.clone(), line });
        }
    });
}

fn spawn_exit_waiter(app: AppHandle, workspace_id: String, transport: Arc<AcpTransport>) {
    tauri::async_runtime::spawn(async move {
        let status = transport.child.lock().await.wait().await;
        let code = status.ok().and_then(|status| status.code());
        let _ = app.emit("omp://backend-event", BackendEvent::ProcessExit { workspace_id, code, signal: None });
    });
}

#[cfg(test)]
mod tests {
    use super::parse_frame_line;
    use crate::acp::JsonRpcFrame;

    #[test]
    fn parses_response_frame() {
        let frame = parse_frame_line(r#"{"jsonrpc":"2.0","id":1,"result":{"ok":true}}"#).unwrap();
        match frame {
            JsonRpcFrame::Response { id, .. } => assert_eq!(id, 1),
            _ => panic!("expected response"),
        }
    }

    #[test]
    fn rejects_invalid_json_line() {
        let err = parse_frame_line("not json").unwrap_err();
        assert_eq!(err.code, "parse_frame_failed");
    }
}
```

- [ ] **Step 3: Replace process state with transport state**

Modify `src-tauri/src/state.rs`:

```rust
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Arc;

use tokio::sync::Mutex;

use crate::transport::AcpTransport;

#[derive(Debug)]
pub struct WorkspaceProcess {
    pub workspace_id: String,
    pub cwd: PathBuf,
    pub omp_path: PathBuf,
    pub transport: Option<Arc<AcpTransport>>,
}

#[derive(Default)]
pub struct AppState {
    pub workspaces: Mutex<HashMap<String, WorkspaceProcess>>,
}
```

- [ ] **Step 4: Add ACP command endpoint**

Modify `commands.rs` command list and implement:

```rust
use serde_json::Value;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AcpRequest {
    pub workspace_id: String,
    pub method: String,
    pub params: Option<Value>,
}

#[tauri::command]
pub async fn acp_request(state: State<'_, AppState>, request: AcpRequest) -> CommandResult<Value> {
    let workspaces = state.workspaces.lock().await;
    let workspace = workspaces.get(&request.workspace_id).ok_or_else(|| CommandError::new("unknown_workspace", &request.workspace_id))?;
    let transport = workspace.transport.as_ref().ok_or_else(|| CommandError::new("workspace_not_started", &request.workspace_id))?;
    transport.request(request.method, request.params).await
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AcpRespondRequest {
    pub workspace_id: String,
    pub id: u64,
    pub result: Value,
}

#[tauri::command]
pub async fn acp_respond(state: State<'_, AppState>, request: AcpRespondRequest) -> CommandResult<()> {
    let workspaces = state.workspaces.lock().await;
    let workspace = workspaces.get(&request.workspace_id).ok_or_else(|| CommandError::new("unknown_workspace", &request.workspace_id))?;
    let transport = workspace.transport.as_ref().ok_or_else(|| CommandError::new("workspace_not_started", &request.workspace_id))?;
    transport.respond(request.id, request.result).await
}
```

Update `start_workspace`, `stop_workspace`, and `restart_workspace` to be `async` and to spawn/kill `AcpTransport`. Add `commands::acp_request` and `commands::acp_respond` to `generate_handler!` in `lib.rs`.

- [ ] **Step 5: Run Rust tests and Tauri check**

Run:

```bash
cd src-tauri && cargo test
bun run tauri info
```

Expected:

- `transport::tests::parses_response_frame` passes.
- `transport::tests::rejects_invalid_json_line` passes.
- `tauri info` still loads config.

---

## Task 5: Implement Frontend IPC Wrapper and Backend Event Subscription

**Files:**

- Create: `src/tauri/types.ts`
- Create: `src/tauri/ipc.ts`
- Create: `test/ipc/command-state-mapping.test.ts`

- [ ] **Step 1: Add Tauri IPC types**

Use the `Backend event contract` from this plan for `types.ts`. Export `BackendEvent`, `LocateOmpResponse`, `WorkspaceStartRequest`, `WorkspaceStartResponse`, `AcpRequest`, and `AcpRequestResponse`.

- [ ] **Step 2: Implement injected IPC adapter**

Create `src/tauri/ipc.ts`:

```ts
import { invoke as tauriInvoke } from "@tauri-apps/api/core";
import { listen as tauriListen } from "@tauri-apps/api/event";
import type { AcpRequest, BackendEvent, LocateOmpResponse, WorkspaceStartRequest } from "./types";

type Invoke = <T>(command: string, args?: Record<string, unknown>) => Promise<T>;
type Listen = <T>(event: string, handler: (event: { payload: T }) => void) => Promise<() => void>;

export type IpcAdapter = {
  invoke: Invoke;
  listen: Listen;
};

export const tauriIpcAdapter: IpcAdapter = {
  invoke: tauriInvoke,
  listen: tauriListen,
};

export function createDesktopIpc(adapter: IpcAdapter = tauriIpcAdapter) {
  return {
    locateOmp: () => adapter.invoke<LocateOmpResponse>("locate_omp"),
    startWorkspace: (request: WorkspaceStartRequest) => adapter.invoke<void>("start_workspace", { request }),
    stopWorkspace: (workspaceId: string) => adapter.invoke<void>("stop_workspace", { workspaceId }),
    restartWorkspace: (workspaceId: string) => adapter.invoke<void>("restart_workspace", { workspaceId }),
    acpRequest: (request: AcpRequest) => adapter.invoke<unknown>("acp_request", { request }),
    acpRespond: (workspaceId: string, id: number, result: unknown) => adapter.invoke<void>("acp_respond", { request: { workspaceId, id, result } }),
    onBackendEvent: (handler: (event: BackendEvent) => void) =>
      adapter.listen<BackendEvent>("omp://backend-event", event => handler(event.payload)),
  };
}

export type DesktopIpc = ReturnType<typeof createDesktopIpc>;
```

- [ ] **Step 3: Test command mapping**

Create `test/ipc/command-state-mapping.test.ts`:

```ts
import { describe, expect, test } from "bun:test";
import { createDesktopIpc, type IpcAdapter } from "./ipc";

function createRecordingAdapter() {
  const calls: Array<{ command: string; args?: Record<string, unknown> }> = [];
  const adapter: IpcAdapter = {
    invoke: async (command, args) => {
      calls.push({ command, args });
      if (command === "locate_omp") return { found: true, path: "omp", version: "16.3.4" } as never;
      return undefined as never;
    },
    listen: async () => () => undefined,
  };
  return { adapter, calls };
}

describe("desktop IPC", () => {
  test("maps locateOmp to locate_omp", async () => {
    const { adapter, calls } = createRecordingAdapter();
    const ipc = createDesktopIpc(adapter);
    const response = await ipc.locateOmp();
    expect(response).toEqual({ found: true, path: "omp", version: "16.3.4" });
    expect(calls).toEqual([{ command: "locate_omp", args: undefined }]);
  });

  test("wraps ACP request payload", async () => {
    const { adapter, calls } = createRecordingAdapter();
    const ipc = createDesktopIpc(adapter);
    await ipc.acpRequest({ workspaceId: "w1", method: "initialize", params: { clientCapabilities: {} } });
    expect(calls[0]).toEqual({
      command: "acp_request",
      args: { request: { workspaceId: "w1", method: "initialize", params: { clientCapabilities: {} } } },
    });
  });
});
```

- [ ] **Step 4: Run tests**

Run:

```bash
bun test test/ipc/command-state-mapping.test.ts
```

Expected: both tests pass.

---

## Task 6: Implement GUI Types, Fixtures, and Reducer

**Files:**

- Create: `src/acp/types.ts`
- Create: `src/acp/methods.ts`
- Create: `src/acp/reducer.ts`
- Create: `test/fixtures/bootstrap.jsonl`
- Create: `test/fixtures/message-streaming.jsonl`
- Create: `test/fixtures/thinking-updates.jsonl`
- Create: `test/fixtures/tool-args-progress-result.jsonl`
- Create: `test/fixtures/permission-request.jsonl`
- Create: `test/fixtures/cancellation.jsonl`
- Create: `test/fixtures/config-option-update.jsonl`
- Create: `test/fixtures/duplicate-frames.jsonl`
- Create: `test/fixtures/late-update-after-cancel.jsonl`
- Create: `test/fixtures/child-restart.jsonl`
- Create: `test/reducer/idempotent-replay.test.ts`
- Create: `test/reducer/tool-call-lifecycle.test.ts`
- Create: `test/reducer/config-option-update.test.ts`
- Create: `test/reducer/cancellation-boundary.test.ts`
- Create: `test/reducer/process-lifecycle.test.ts`
- Create: `test/reducer/fixtures-harness.test.ts`
- Create: `test/reducer/message-streaming.test.ts`

- [ ] **Step 1: Create type and method files**

Use the `ACP method constants` and `GUI state contract` sections from this plan.

- [ ] **Step 2: Create reducer actions**

Create `src/acp/reducer.ts`:

```ts
import { initialGuiState, type AcpFrame, type ApprovalRequest, type GuiState, type GuiToolCall, type SessionId, type WorkspaceId } from "./types";

export type GuiAction =
  | { type: "workspace_registered"; workspaceId: WorkspaceId; cwd: string }
  | { type: "workspace_selected"; workspaceId: WorkspaceId }
  | { type: "workspace_status"; workspaceId: WorkspaceId; status: GuiState["workspaces"][string]["backendStatus"]; message?: string }
  | { type: "session_created"; workspaceId: WorkspaceId; sessionId: SessionId; cwd: string }
  | { type: "acp_frame"; workspaceId: WorkspaceId; frame: AcpFrame }
  | { type: "turn_cancelled"; sessionId: SessionId }
  | { type: "permission_answered"; requestId: string }
  | { type: "child_restarted"; workspaceId: WorkspaceId }
  | { type: "toggle_left_sidebar" }
  | { type: "toggle_right_sidebar" }
  | { type: "toggle_terminal" };

export function reduceGuiState(state: GuiState = initialGuiState, action: GuiAction): GuiState {
  switch (action.type) {
    case "workspace_registered":
      return {
        ...state,
        activeWorkspaceId: action.workspaceId,
        workspaces: {
          ...state.workspaces,
          [action.workspaceId]: { id: action.workspaceId, cwd: action.cwd, backendStatus: "stopped" },
        },
      };
    case "workspace_selected": {
      const workspace = state.workspaces[action.workspaceId];
      if (!workspace) return state;
      return { ...state, activeWorkspaceId: action.workspaceId };
    }
    case "workspace_status": {
      const workspace = state.workspaces[action.workspaceId];
      if (!workspace) return state;
      return {
        ...state,
        workspaces: {
          ...state.workspaces,
          [action.workspaceId]: { ...workspace, backendStatus: action.status, childMessage: action.message },
        },
      };
    }
    case "session_created": {
      const workspace = state.workspaces[action.workspaceId];
      if (!workspace) return state;
      return {
        ...state,
        workspaces: { ...state.workspaces, [action.workspaceId]: { ...workspace, activeSessionId: action.sessionId } },
        sessions: {
          ...state.sessions,
          [action.sessionId]: { id: action.sessionId, cwd: action.cwd, status: "idle", modes: [], configOptions: {}, messages: [], toolCalls: {} },
        },
      };
    }
    case "child_restarted":
      return markWorkspaceSessionsReadOnly(state, action.workspaceId);
    case "turn_cancelled":
      return markSessionCancelled(state, action.sessionId);
    case "permission_answered":
      return {
        ...state,
        pendingApprovals: {
          ...state.pendingApprovals,
          [action.requestId]: { ...state.pendingApprovals[action.requestId], stale: true },
        },
      };
    case "toggle_left_sidebar":
      return { ...state, leftSidebarOpen: !state.leftSidebarOpen };
    case "toggle_right_sidebar":
      return { ...state, rightSidebarOpen: !state.rightSidebarOpen };
    case "toggle_terminal":
      return { ...state, terminalOpen: !state.terminalOpen };
    case "acp_frame":
      return reduceAcpFrame(state, action.workspaceId, action.frame);
    default:
      return state;
  }
}

function reduceAcpFrame(state: GuiState, workspaceId: WorkspaceId, frame: AcpFrame): GuiState {
  const rawFrames = [...state.rawFrames, { workspaceId, frame }].slice(-200);
  if (!("method" in frame)) return { ...state, rawFrames };
  if (frame.method === "session/update") {
    return reduceSessionUpdate({ ...state, rawFrames }, workspaceId, frame.params);
  }
  if (frame.method === "session/request_permission") {
    return reducePermissionRequest({ ...state, rawFrames }, workspaceId, frame);
  }
  return { ...state, rawFrames };
}

function reduceSessionUpdate(state: GuiState, workspaceId: WorkspaceId, params: unknown): GuiState {
  if (!isRecord(params) || typeof params.sessionId !== "string" || !isRecord(params.update)) return state;
  const session = state.sessions[params.sessionId];
  if (!session) return state;
  const update = params.update;

  // --- B1 fix: assistant message streaming (string deltas) ---
  if (update.sessionUpdate === "string" || update.sessionUpdate === "reasoning") {
    return reduceMessageUpdate(state, session.id, update);
  }

  // --- config option updates ---
  if (update.sessionUpdate === "config_option_update" && Array.isArray(update.configOptions)) {
    return {
      ...state,
      sessions: {
        ...state.sessions,
        [session.id]: {
          ...session,
          configOptions: Object.fromEntries(update.configOptions.filter(isConfigOption).map(option => [option.id, option])),
        },
      },
    };
  }

  // --- tool call lifecycle ---
  if (update.sessionUpdate === "tool_call" && typeof update.toolCallId === "string") {
    return upsertTool(state, session.id, {
      id: update.toolCallId,
      title: typeof update.title === "string" ? update.title : update.toolCallId,
      kind: typeof update.kind === "string" ? update.kind : undefined,
      status: update.status === "completed" ? "completed" : "pending",
      rawInput: update.rawInput,
      content: [],
      locations: [],
    });
  }
  if (update.sessionUpdate === "tool_call_update" && typeof update.toolCallId === "string") {
    const existing = session.toolCalls[update.toolCallId];
    if (!existing) return state;
    return upsertTool(state, session.id, {
      ...existing,
      status: toToolStatus(update.status, existing.status),
      rawOutput: update.rawOutput,
    });
  }

  // --- agent session status update ---
  if (update.sessionUpdate === "agent" && typeof update.status === "string") {
    const newStatus = update.status === "busy" ? "streaming" : update.status === "idle" ? "idle" : session.status;
    return { ...state, sessions: { ...state.sessions, [session.id]: { ...session, status: newStatus } } };
  }

  return state;
}

// --- B1 fix: message delta concatenation ---
function reduceMessageUpdate(state: GuiState, sessionId: SessionId, update: Record<string, unknown>): GuiState {
  const session = state.sessions[sessionId];
  if (!session) return state;

  const isReasoning = update.sessionUpdate === "reasoning";
  const messageId = typeof update.messageId === "string" ? update.messageId : `msg-${sessionId}-current`;
  const delta = typeof update.text === "string" ? update.text : "";
  const isComplete = update.status === "complete" || update.done === true;

  // Find the last streaming message of matching role
  const messages = [...session.messages];
  const lastIndex = messages.length - 1;
  const last = messages[lastIndex];
  const role = isReasoning ? "assistant" : "assistant";
  const streaming = !isComplete;

  if (last && last.role === role && last.streaming) {
    // Append delta to existing streaming message
    if (isReasoning) {
      messages[lastIndex] = { ...last, thought: (last.thought ?? "") + delta, streaming };
    } else {
      messages[lastIndex] = { ...last, text: last.text + delta, streaming };
    }
  } else {
    // Start a new message
    messages.push({
      id: messageId,
      role,
      text: isReasoning ? "" : delta,
      thought: isReasoning ? delta : undefined,
      streaming,
    });
  }

  return { ...state, sessions: { ...state.sessions, [sessionId]: { ...session, messages, status: streaming ? "streaming" : session.status } } };
}

// --- B2 fix: populate all required ApprovalRequest fields ---
function reducePermissionRequest(state: GuiState, workspaceId: WorkspaceId, frame: Extract<AcpFrame, { method: string }>): GuiState {
  const params = frame.params;
  if (!isRecord(params) || typeof params.sessionId !== "string" || !isRecord(params.toolCall) || !Array.isArray(params.options)) return state;
  const toolCallId = typeof params.toolCall.toolCallId === "string" ? params.toolCall.toolCallId : "unknown";
  if (!("id" in frame) || typeof frame.id !== "number") return state;
  const frameId = frame.id;
  const requestId = `${params.sessionId}:${toolCallId}:${String(frameId)}`;
  const request: ApprovalRequest = {
    id: requestId,
    frameId,
    workspaceId,
    sessionId: params.sessionId,
    toolCallId,
    title: typeof params.toolCall.title === "string" ? params.toolCall.title : toolCallId,
    intent: typeof params.intent === "string" ? params.intent : (typeof params.toolCall.title === "string" ? params.toolCall.title : toolCallId),
    arguments: params.toolCall.arguments ?? params.toolCall.rawInput,
    affectedFiles: Array.isArray(params.affectedFiles) ? params.affectedFiles.filter(isAffectedFile) : [],
    risk: typeof params.risk === "string" ? params.risk : "unknown",
    options: params.options.filter(isPermissionOption),
    stale: false,
  };
  return { ...state, pendingApprovals: { ...state.pendingApprovals, [requestId]: request } };
}

function upsertTool(state: GuiState, sessionId: SessionId, tool: GuiToolCall): GuiState {
  const session = state.sessions[sessionId];
  if (!session) return state;
  return {
    ...state,
    sessions: {
      ...state.sessions,
      [sessionId]: { ...session, toolCalls: { ...session.toolCalls, [tool.id]: tool } },
    },
  };
}

function markWorkspaceSessionsReadOnly(state: GuiState, workspaceId: WorkspaceId): GuiState {
  const workspace = state.workspaces[workspaceId];
  if (!workspace) return state;
  const sessions = { ...state.sessions };
  for (const session of Object.values(sessions)) {
    if (session.cwd === workspace.cwd) sessions[session.id] = { ...session, status: "error" };
  }
  const pendingApprovals = Object.fromEntries(
    Object.entries(state.pendingApprovals).map(([id, request]) => [id, request.workspaceId === workspaceId ? { ...request, stale: true } : request]),
  );
  return { ...state, sessions, pendingApprovals };
}

function markSessionCancelled(state: GuiState, sessionId: SessionId): GuiState {
  const session = state.sessions[sessionId];
  if (!session) return state;
  const pendingApprovals = Object.fromEntries(
    Object.entries(state.pendingApprovals).map(([id, request]) => [id, request.sessionId === sessionId ? { ...request, stale: true } : request]),
  );
  return { ...state, sessions: { ...state.sessions, [sessionId]: { ...session, status: "cancelling" } }, pendingApprovals };
}

function toToolStatus(status: unknown, fallback: GuiToolCall["status"]): GuiToolCall["status"] {
  if (status === "in_progress" || status === "completed" || status === "failed") return status;
  return fallback;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isConfigOption(value: unknown): value is GuiState["sessions"][string]["configOptions"][string] {
  return isRecord(value) && typeof value.id === "string" && typeof value.name === "string" && typeof value.type === "string" && Array.isArray(value.options);
}

function isPermissionOption(value: unknown): value is ApprovalRequest["options"][number] {
  return isRecord(value) && typeof value.optionId === "string" && typeof value.name === "string";
}

function isAffectedFile(value: unknown): value is ApprovalRequest["affectedFiles"][number] {
  return isRecord(value) && typeof value.path === "string";
}
```

- [ ] **Step 3: Add reducer tests**

Create the reducer test files named in the Testing Contract. Start with `test/reducer/tool-call-lifecycle.test.ts`:

```ts
import { describe, expect, test } from "bun:test";
import { initialGuiState } from "../../src/acp/types";
import { reduceGuiState } from "../../src/acp/reducer";

const session = {
  id: "s1",
  cwd: "/tmp/project",
  status: "idle" as const,
  modes: [],
  configOptions: {},
  messages: [],
  toolCalls: {},
};

describe("ACP reducer", () => {
  test("merges tool start and update by toolCallId", () => {
    const startState = { ...initialGuiState, sessions: { s1: session } };
    const afterStart = reduceGuiState(startState, {
      type: "acp_frame",
      workspaceId: "w1",
      frame: {
        jsonrpc: "2.0",
        method: "session/update",
        params: { sessionId: "s1", update: { sessionUpdate: "tool_call", toolCallId: "t1", title: "Read file", status: "pending", rawInput: { path: "README.md" } } },
      },
    });
    const afterUpdate = reduceGuiState(afterStart, {
      type: "acp_frame",
      workspaceId: "w1",
      frame: {
        jsonrpc: "2.0",
        method: "session/update",
        params: { sessionId: "s1", update: { sessionUpdate: "tool_call_update", toolCallId: "t1", status: "completed", rawOutput: "ok" } },
      },
    });
    expect(Object.keys(afterUpdate.sessions.s1.toolCalls)).toEqual(["t1"]);
    expect(afterUpdate.sessions.s1.toolCalls.t1.status).toBe("completed");
    expect(afterUpdate.sessions.s1.toolCalls.t1.rawOutput).toBe("ok");
  });

  test("ignores unknown-session updates", () => {
    const after = reduceGuiState(initialGuiState, {
      type: "acp_frame",
      workspaceId: "w1",
      frame: {
        jsonrpc: "2.0",
        method: "session/update",
        params: { sessionId: "missing", update: { sessionUpdate: "tool_call", toolCallId: "t1" } },
      },
    });
    expect(after.sessions).toEqual({});
    expect(after.rawFrames).toHaveLength(1);
  });

  test("marks permission request stale after cancellation", () => {
    const withPermission = reduceGuiState(initialGuiState, {
      type: "acp_frame",
      workspaceId: "w1",
      frame: {
        jsonrpc: "2.0",
        id: 7,
        method: "session/request_permission",
        params: {
          sessionId: "s1",
          toolCall: { toolCallId: "t1", title: "Run command" },
          options: [{ optionId: "allow", name: "Allow" }],
        },
      },
    });
    const afterCancel = reduceGuiState(withPermission, { type: "turn_cancelled", sessionId: "s1" });
    expect(afterCancel.pendingApprovals["s1:t1:7"].stale).toBe(true);
  });
});
```

- [ ] **Step 4: Run reducer tests**

Run:

```bash
bun test test/reducer
```

Expected: all reducer tests pass.

---

## Task 7: Implement Safe Rendering Utilities

**Files:**

- Create: `src/security/escape.ts`
- Create: `src/security/markdown.ts`
- Create: `src/security/ansi.ts`
- Create: `test/security/escape-untrusted.test.ts`

- [ ] **Step 1: Implement escaping helpers**

Create `src/security/escape.ts`:

```ts
const HTML_ESCAPE_MAP: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, char => HTML_ESCAPE_MAP[char] ?? char);
}

export function escapeAttribute(text: string): string {
  return escapeHtml(text).replace(/`/g, "&#96;");
}
```

- [ ] **Step 2: Implement Markdown sanitizer**

Create `src/security/markdown.ts`:

```ts
import DOMPurify from "dompurify";
import { marked } from "marked";

const ALLOWED_TAGS = ["a", "blockquote", "br", "code", "em", "li", "ol", "p", "pre", "strong", "ul"];
const ALLOWED_ATTR = ["href", "title"];

export function renderSafeMarkdown(markdown: string): string {
  const raw = marked.parse(markdown, { async: false, gfm: true, breaks: true });
  return DOMPurify.sanitize(raw, {
    ALLOWED_TAGS,
    ALLOWED_ATTR,
    ALLOW_DATA_ATTR: false,
    FORBID_TAGS: ["script", "style", "iframe", "object", "embed", "form", "input", "button"],
    FORBID_ATTR: ["onclick", "onerror", "onload", "style"],
  });
}
```

- [ ] **Step 3: Implement ANSI sanitizer**

Create `src/security/ansi.ts`:

```ts
import { escapeHtml } from "./escape";

const ANSI_PATTERN = /\x1B\[[0-?]*[ -/]*[@-~]/g;

export function renderSafeAnsiText(text: string): string {
  return escapeHtml(text.replace(ANSI_PATTERN, ""));
}
```

- [ ] **Step 4: Test security contracts**

Create `test/security/escape-untrusted.test.ts`:

```ts
import { describe, expect, test } from "bun:test";
import { renderSafeAnsiText } from "../../src/security/ansi";
import { escapeHtml } from "../../src/security/escape";
import { renderSafeMarkdown } from "../../src/security/markdown";

describe("safe rendering", () => {
  test("escapes raw HTML text", () => {
    expect(escapeHtml(`<img src=x onerror="window.__pwned=1">`)).toBe("&lt;img src=x onerror=&quot;window.__pwned=1&quot;&gt;");
  });

  test("removes executable Markdown HTML", () => {
    const html = renderSafeMarkdown(`hello <img src=x onerror="window.__pwned=1"><script>window.__pwned=1</script>`);
    expect(html).toContain("hello");
    expect(html).not.toContain("script");
    expect(html).not.toContain("onerror");
    expect(html).not.toContain("img");
  });

  test("removes ANSI escape sequences before HTML rendering", () => {
    expect(renderSafeAnsiText("\u001b[31m<red>\u001b[0m")).toBe("&lt;red&gt;");
  });
});
```

- [ ] **Step 5: Run security tests**

Run:

```bash
bun test test/security/escape-untrusted.test.ts
```

Expected: all security tests pass.

---

## Task 8: Implement Frontend Store and ACP Session Flow

**Files:**

- Create: `src/store/gui-store.tsx`
- Create: `src/store/backend-effects.ts`
- Modify: `src/app.tsx`

- [ ] **Step 1: Create store provider**

Create `src/store/gui-store.tsx`:

```tsx
import { createContext, useContext, useMemo, useReducer, type ReactNode } from "react";
import { reduceGuiState, type GuiAction } from "../acp/reducer";
import { initialGuiState, type GuiState } from "../acp/types";
import { createDesktopIpc, type DesktopIpc } from "../tauri/ipc";

type GuiStore = {
  state: GuiState;
  dispatch: React.Dispatch<GuiAction>;
  ipc: DesktopIpc;
};

const GuiStoreContext = createContext<GuiStore | null>(null);

export function GuiStoreProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(reduceGuiState, initialGuiState);
  const ipc = useMemo(() => createDesktopIpc(), []);
  const value = useMemo(() => ({ state, dispatch, ipc }), [state, ipc]);
  return <GuiStoreContext.Provider value={value}>{children}</GuiStoreContext.Provider>;
}

export function useGuiStore(): GuiStore {
  const value = useContext(GuiStoreContext);
  if (!value) throw new Error("useGuiStore must be used inside GuiStoreProvider");
  return value;
}
```

- [ ] **Step 2: Create backend event subscription hook**

Create `src/store/backend-effects.ts`:

```ts
import { useEffect } from "react";
import { useGuiStore } from "./gui-store";

export function useBackendEvents() {
  const { dispatch, ipc } = useGuiStore();
  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;
    ipc.onBackendEvent(event => {
      if (disposed) return;
      if (event.type === "workspace_status") {
        dispatch({ type: "workspace_status", workspaceId: event.workspaceId, status: event.status, message: event.message });
      }
      if (event.type === "acp_frame") {
        dispatch({ type: "acp_frame", workspaceId: event.workspaceId, frame: event.frame });
      }
      if (event.type === "process_exit") {
        dispatch({ type: "workspace_status", workspaceId: event.workspaceId, status: "crashed", message: `Process exited with code ${event.code ?? "unknown"}` });
      }
    }).then(cleanup => {
      unlisten = cleanup;
      if (disposed) cleanup();
    });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [dispatch, ipc]);
}
```

- [ ] **Step 3: Wrap app**

Modify `src/app.tsx`:

```tsx
import { ShellLayout } from "./components/layout/ShellLayout";
import { GuiStoreProvider } from "./store/gui-store";
import { useBackendEvents } from "./store/backend-effects";

function AppContent() {
  useBackendEvents();
  return <ShellLayout />;
}

export function App() {
  return (
    <GuiStoreProvider>
      <AppContent />
    </GuiStoreProvider>
  );
}
```

- [ ] **Step 4: Run type check**

Run:

```bash
bun run check:types
```

Expected: type check passes.

---

## Task 9: Build Desktop Layout and Workspace Controls

**Files:**

- Create: `src/components/layout/ShellLayout.tsx`
- Create: `src/components/layout/TopToolbar.tsx`
- Create: `src/components/layout/WorkspaceTree.tsx`
- Create: `src/components/layout/RightSidebar.tsx`
- Create: `src/components/git/GitPanel.tsx`
- Create: `src/components/onboarding/FirstRunGate.tsx`
- Create: `src/components/onboarding/FirstRunScreen.tsx`
- Modify: `src/styles/app.css`

- [ ] **Step 1: Implement shell layout**

Create `src/components/layout/ShellLayout.tsx`:

```tsx
import { ChatPane } from "../chat/ChatPane";
import { FilePanel } from "../files/FilePanel";
import { PermissionDialog } from "../permissions/PermissionDialog";
import { TerminalPanel } from "../terminal/TerminalPanel";
import { FirstRunGate } from "../onboarding/FirstRunGate";
import { RightSidebar } from "./RightSidebar";
import { TopToolbar } from "./TopToolbar";
import { WorkspaceTree } from "./WorkspaceTree";

function DesktopShell() {
  return (
    <div className="desktop-shell">
      <TopToolbar />
      <WorkspaceTree />
      <main className="center-stack" aria-label="Agent workspace">
        <ChatPane />
        <FilePanel />
        <TerminalPanel />
      </main>
      <RightSidebar />
      <PermissionDialog />
    </div>
  );
}

export function ShellLayout() {
  return <FirstRunGate shell={<DesktopShell />} />;
}
```

- [ ] **Step 2: Implement first-run gate**

Create `src/components/onboarding/FirstRunGate.tsx`:

```tsx
import { open } from "@tauri-apps/plugin-dialog";
import { useEffect, useState } from "react";
import { useGuiStore } from "../../store/gui-store";
import { FirstRunScreen, type FirstRunState } from "./FirstRunScreen";

function createWorkspaceId(cwd: string): string {
  return `workspace:${cwd}`;
}

export function FirstRunGate({ shell }: { shell: React.ReactNode }) {
  const { state, dispatch, ipc } = useGuiStore();
  const [ompPath, setOmpPath] = useState<string | undefined>();
  const [firstRun, setFirstRun] = useState<FirstRunState>({ kind: "checking" });

  useEffect(() => {
    let cancelled = false;
    void ipc.locateOmp().then((result) => {
      if (cancelled) return;
      if (result.found) {
        setOmpPath(result.path);
        setFirstRun({ kind: "found", path: result.path, version: result.version, protocolVersion: 1 });
      } else {
        setFirstRun({ kind: "missing", searchedPaths: result.searchedPaths });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [ipc]);

  async function selectBinary() {
    const selected = await open({ directory: false, multiple: false });
    if (typeof selected !== "string") return;
    setOmpPath(selected);
    setFirstRun({ kind: "found", path: selected, version: "manual selection", protocolVersion: 1 });
  }

  async function openWorkspace() {
    const selected = await open({ directory: true, multiple: false });
    if (typeof selected !== "string") return;
    const workspaceId = createWorkspaceId(selected);
    dispatch({ type: "workspace_registered", workspaceId, cwd: selected });
    await ipc.startWorkspace({ workspaceId, cwd: selected, ompPath });
  }

  if (state.activeWorkspaceId) return <>{shell}</>;
  return <FirstRunScreen state={firstRun} onSelectBinary={() => void selectBinary()} onOpenWorkspace={() => void openWorkspace()} />;
}
```

Create `src/components/onboarding/FirstRunScreen.tsx`:

```tsx
export type FirstRunState =
  | { kind: "checking" }
  | { kind: "found"; path: string; version: string; protocolVersion: number }
  | { kind: "missing"; searchedPaths: string[] }
  | { kind: "incompatible"; path: string; version: string; supported: number; returned: number };

export function FirstRunScreen({
  state,
  onOpenWorkspace,
  onSelectBinary,
}: {
  state: FirstRunState;
  onOpenWorkspace: () => void;
  onSelectBinary: () => void;
}) {
  if (state.kind === "checking") {
    return <main className="first-run"><p>Locating omp…</p></main>;
  }

  if (state.kind === "missing") {
    return (
      <main className="first-run">
        <h1>Welcome to Oh My Pi Desktop</h1>
        <p>Could not find <code>omp</code> on your PATH.</p>
        <p>PATH searched: {state.searchedPaths.join(", ") || "system PATH"}</p>
        <div className="first-run-actions">
          <button type="button">Install instructions</button>
          <button type="button" className="primary" onClick={onSelectBinary}>Choose binary…</button>
        </div>
      </main>
    );
  }

  if (state.kind === "incompatible") {
    return (
      <main className="first-run">
        <h1>Incompatible ACP protocol</h1>
        <p>The handshake was stopped before authentication. No session was created.</p>
        <dl className="version-grid">
          <div><dt>GUI supports</dt><dd>ACP v{state.supported}</dd></div>
          <div><dt>Agent returned</dt><dd>ACP v{state.returned}</dd></div>
          <div><dt>Detected omp</dt><dd>{state.version}</dd></div>
        </dl>
        <p><code>{state.path}</code></p>
        <div className="first-run-actions">
          <button type="button">Read compatibility guide</button>
          <button type="button" className="primary" onClick={onSelectBinary}>Choose different binary…</button>
        </div>
      </main>
    );
  }

  return (
    <main className="first-run">
      <h1>Welcome to Oh My Pi Desktop</h1>
      <p>A desktop shell for observing and controlling Oh My Pi agent sessions, tool calls, and approvals.</p>
      <div className="omp-card found">
        <strong>omp {state.version}</strong>
        <span>{state.path} · ACP protocol v{state.protocolVersion}</span>
      </div>
      <button type="button" className="primary" onClick={onOpenWorkspace}>Open workspace</button>
    </main>
  );
}
```

- [ ] **Step 3: Implement top toolbar and workspace tree**

Create `src/components/layout/TopToolbar.tsx`:

```tsx
import { useGuiStore } from "../../store/gui-store";

export function TopToolbar() {
  const { state, dispatch } = useGuiStore();
  const workspace = state.activeWorkspaceId ? state.workspaces[state.activeWorkspaceId] : undefined;
  const session = workspace?.activeSessionId ? state.sessions[workspace.activeSessionId] : undefined;
  return (
    <header className="top-toolbar">
      <button type="button" className="toolbar-btn" onClick={() => dispatch({ type: "toggle_left_sidebar" })}>«</button>
      <div className="toolbar-title">
        <strong>{session?.title ?? "No active session"}</strong>
        <span>{workspace ? `${workspace.cwd} · ${workspace.backendStatus}` : "No workspace"}</span>
      </div>
      <div className="toolbar-status"><span className="dot" /> ACP v1</div>
      <div className="toolbar-spacer" />
      <button type="button" className="toolbar-btn context-ring" aria-label="Context usage">24%</button>
      <button type="button" className="toolbar-btn">Usage</button>
      <button type="button" className="toolbar-btn">MCP<span className="mcp-dot" /></button>
      <button type="button" className="toolbar-btn" onClick={() => dispatch({ type: "toggle_terminal" })}>Term</button>
      <button type="button" className="toolbar-btn" onClick={() => dispatch({ type: "toggle_right_sidebar" })}>»</button>
    </header>
  );
}
```

Create `src/components/layout/WorkspaceTree.tsx`:

```tsx
import { open } from "@tauri-apps/plugin-dialog";
import { useState } from "react";
import { useGuiStore } from "../../store/gui-store";

function createWorkspaceId(cwd: string): string {
  return `workspace:${cwd}`;
}

export function WorkspaceTree() {
  const { state, dispatch, ipc } = useGuiStore();
  const [menuFor, setMenuFor] = useState<string | null>(null);

  async function openWorkspace() {
    const selected = await open({ directory: true, multiple: false });
    if (typeof selected !== "string") return;
    const workspaceId = createWorkspaceId(selected);
    dispatch({ type: "workspace_registered", workspaceId, cwd: selected });
    await ipc.startWorkspace({ workspaceId, cwd: selected });
  }

  async function newSession(workspaceId: string, cwd: string) {
    dispatch({ type: "workspace_selected", workspaceId });
    // session creation happens via the ACP flow in Task 10
  }

  async function closeProject(workspaceId: string) {
    await ipc.stopWorkspace(workspaceId);
    setMenuFor(null);
    // Note: full workspace removal from state requires a workspace_closed action;
    // for prototype, stop the child and let the user reopen.
  }

  return (
    <aside className="workspace-tree" aria-label="Workspaces">
      <div className="sidebar-header">Oh My Pi</div>
      <button type="button" onClick={openWorkspace}>Open workspace</button>
      {Object.values(state.workspaces).map((workspace) => (
        <section className={`ws-node ${false ? "collapsed" : ""}`} key={workspace.id}>
          <div className="ws-row" onClick={() => dispatch({ type: "workspace_selected", workspaceId: workspace.id })}>
            <span className="ws-chevron">▼</span>
            <span className="ws-icon">📁</span>
            <span className="ws-name">{workspace.cwd}</span>
            <span className="ws-branch">{workspace.backendStatus}</span>
            {/* Hover toolbar: + New Session, ⋯ popup menu */}
            <span className="ws-actions">
              <button type="button" className="ws-act-btn" title="New Session"
                onClick={(e) => { e.stopPropagation(); void newSession(workspace.id, workspace.cwd); }}>+</button>
              <button type="button" className="ws-act-btn" title="More"
                onClick={(e) => { e.stopPropagation(); setMenuFor(menuFor === workspace.id ? null : workspace.id); }}>⋯</button>
            </span>
          </div>
          {menuFor === workspace.id && (
            <div className="popup-menu open">
              <button type="button" className="popup-item"><span className="popup-icon">✏️</span> Rename</button>
              <div className="popup-sep" />
              <button type="button" className="popup-item danger" onClick={() => void closeProject(workspace.id)}>
                <span className="popup-icon">✕</span> Close Project
              </button>
            </div>
          )}
          <div className="ws-sessions">
            {Object.values(state.sessions).filter((session) => session.cwd === workspace.cwd).map((session) => (
              <button type="button" className={`session-item ${session.id === workspace.activeSessionId ? "active" : ""}`} key={session.id}>
                <span className={`session-dot ${session.status}`} />
                <span className="session-title">{session.title ?? session.id}</span>
              </button>
            ))}
          </div>
        </section>
      ))}
      <footer className="workspace-footer">omp version appears after detection</footer>
    </aside>
  );
}
```

- [ ] **Step 4: Implement right sidebar and git panel**

Create `src/components/layout/RightSidebar.tsx`:

```tsx
import { useState } from "react";
import { FilePanel } from "../files/FilePanel";
import { GitPanel } from "../git/GitPanel";

export function RightSidebar() {
  const [tab, setTab] = useState<"git" | "files">("git");
  return (
    <aside className="right-sidebar" aria-label="Repository and files">
      <div className="right-tabs" role="tablist">
        <button type="button" className={tab === "git" ? "active" : ""} onClick={() => setTab("git")}>Git</button>
        <button type="button" className={tab === "files" ? "active" : ""} onClick={() => setTab("files")}>Files</button>
      </div>
      {tab === "git" ? <GitPanel /> : <FilePanel />}
    </aside>
  );
}
```

Create `src/components/git/GitPanel.tsx`:

```tsx
export function GitPanel() {
  return (
    <section className="git-panel">
      <div className="git-header-row">
        <button type="button" className="git-branch-btn">main ▼</button>
        <span className="git-upstream">origin/main ↑2</span>
        <button type="button" className="git-sync-btn">Sync</button>
      </div>
      <div className="git-group">
        <header>Staged <span>(2)</span><button type="button" aria-label="Unstage all">−</button></header>
        <button type="button" className="git-file-row"><span className="git-badge M">M</span><span>src/acp/workspace-init.ts</span><span>+12 −3</span></button>
      </div>
      <div className="git-group">
        <header>Changes <span>(3)</span><button type="button" aria-label="Stage all">+</button></header>
        <button type="button" className="git-file-row"><span className="git-badge M">M</span><span>src/acp/reducer.ts</span><span>+8 −1</span></button>
      </div>
      <div className="git-commit-area">
        <label htmlFor="commit-message">Commit</label>
        <textarea id="commit-message" className="git-commit-input" placeholder="Commit message…" />
        <div className="git-commit-actions">
          <button type="button">Generate</button>
          <button type="button">Commit</button>
          <button type="button" className="primary">Commit & Push</button>
        </div>
      </div>
    </section>
  );
}
```

> **Data source note:** The prototype GitPanel renders a static mockup. For the real implementation, git status data must come from a dedicated Rust Tauri command (e.g. `git_status`) that shells out to `git status --porcelain=v2` in the workspace cwd, or from an ACP tool result. The GUI must not run `git` directly from the frontend. Branch switching, staging, and committing require corresponding Tauri commands scoped to the workspace path. This is an open implementation detail to resolve before the git panel is functional.

- [ ] **Step 5: Add prototype-aligned layout CSS**

Append to `app.css`:

```css
.desktop-shell {
  width: 100%;
  height: 100%;
  display: grid;
  grid-template-rows: 44px minmax(0, 1fr);
  grid-template-columns: 280px minmax(520px, 1fr) 340px;
  background: #0d1117;
  color: #e6edf3;
}

.top-toolbar {
  grid-column: 1 / 4;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 0 10px;
  border-bottom: 1px solid #30363d;
  background: #161b22;
}

.toolbar-title {
  display: grid;
  min-width: 0;
}

.toolbar-title span,
.toolbar-status,
.workspace-footer {
  color: #8b949e;
  font-size: 12px;
}

.toolbar-spacer {
  flex: 1;
}

.toolbar-btn,
.right-tabs button,
.ws-row,
.session-item,
.git-file-row {
  border: 0;
  background: transparent;
  color: inherit;
}

.toolbar-btn {
  min-width: 30px;
  height: 30px;
  border-radius: 6px;
  border: 1px solid #30363d;
}

.workspace-tree,
.right-sidebar {
  min-width: 0;
  overflow: auto;
  background: #0d1117;
}

.workspace-tree {
  border-right: 1px solid #30363d;
  padding: 10px;
}

.right-sidebar {
  border-left: 1px solid #30363d;
}

.center-stack {
  min-width: 0;
  min-height: 0;
  display: grid;
  grid-template-rows: minmax(240px, 1fr) 220px 180px;
}

.ws-node {
  margin-top: 8px;
}

.ws-row,
.session-item,
.git-file-row {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 8px;
  border-radius: 6px;
  text-align: left;
}

.ws-row:hover,
.session-item:hover,
.git-file-row:hover {
  background: #161b22;
}

.ws-actions {
  margin-left: auto;
  opacity: 0;
}

.ws-row:hover .ws-actions {
  opacity: 1;
}

.session-item.active {
  background: color-mix(in oklab, #d29922 18%, transparent);
  border-left: 2px solid #d29922;
}

.right-tabs {
  display: grid;
  grid-template-columns: 1fr 1fr;
  border-bottom: 1px solid #30363d;
}

.right-tabs button {
  padding: 9px 10px;
  color: #8b949e;
}

.right-tabs button.active {
  color: #e6edf3;
  border-bottom: 2px solid #d29922;
}

.git-panel {
  display: grid;
  gap: 12px;
  padding: 12px;
}

.git-header-row,
.git-commit-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.git-group {
  border: 1px solid #30363d;
  border-radius: 8px;
  overflow: hidden;
}

.git-group header {
  display: flex;
  gap: 8px;
  padding: 8px;
  background: #161b22;
}

.git-badge {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  color: #d29922;
}

.git-commit-input {
  width: 100%;
  min-height: 72px;
  resize: vertical;
}

.primary {
  background: #d29922;
  color: #111;
}

.first-run {
  min-height: 100%;
  display: grid;
  place-content: center;
  gap: 16px;
  padding: 32px;
}
```

- [ ] **Step 6: Run build**

Run:

```bash
bun run build
```

Expected: Vite build passes.

---

## Task 10: Implement ACP Initialize, Authenticate, Session Creation, and Prompt Flow

**Files:**

- Create: `src/acp/session-client.ts`
- Create: `test/acp/protocol-version.test.ts`
- Modify: `src/components/chat/Composer.tsx`
- Modify: `src/components/chat/ChatPane.tsx`
- Modify: `src/components/chat/MessageList.tsx`
- Modify: `src/components/layout/WorkspaceTree.tsx`

- [ ] **Step 1: Create session client helpers**

Create `src/acp/session-client.ts`:

```ts
import { ACP_METHODS, SUPPORTED_ACP_PROTOCOL_VERSION, SUPPORTED_ACP_PROTOCOL_VERSIONS } from "./methods";
import type { SessionId, WorkspaceId } from "./types";
import type { DesktopIpc } from "../tauri/ipc";

export class AcpProtocolVersionError extends Error {
  constructor(
    readonly requestedVersion: number,
    readonly returnedVersion: number,
  ) {
    super(`Unsupported ACP protocol version ${returnedVersion}; this GUI supports ${requestedVersion}`);
  }
}

export async function initializeWorkspace(ipc: DesktopIpc, workspaceId: WorkspaceId) {
  const response = await ipc.acpRequest({
    workspaceId,
    method: ACP_METHODS.initialize,
    params: {
      protocolVersion: SUPPORTED_ACP_PROTOCOL_VERSION,
      clientCapabilities: {
        auth: { terminal: true },
        fs: {},
        terminal: false,
      },
    },
  });
  if (!isRecord(response) || typeof response.protocolVersion !== "number") {
    throw new Error("ACP initialize response did not include numeric protocolVersion");
  }
  if (!SUPPORTED_ACP_PROTOCOL_VERSIONS.has(response.protocolVersion)) {
    throw new AcpProtocolVersionError(SUPPORTED_ACP_PROTOCOL_VERSION, response.protocolVersion);
  }
  return response;
}

export async function authenticateWorkspace(ipc: DesktopIpc, workspaceId: WorkspaceId) {
  return ipc.acpRequest({ workspaceId, method: ACP_METHODS.authenticate, params: { methodId: "agent" } });
}

export async function createSession(ipc: DesktopIpc, workspaceId: WorkspaceId, cwd: string): Promise<SessionId> {
  const response = await ipc.acpRequest({ workspaceId, method: ACP_METHODS.newSession, params: { cwd } });
  if (!isRecord(response) || typeof response.sessionId !== "string") {
    throw new Error("ACP session/new response did not include sessionId");
  }
  return response.sessionId;
}

export async function sendPrompt(ipc: DesktopIpc, workspaceId: WorkspaceId, sessionId: SessionId, text: string) {
  return ipc.acpRequest({
    workspaceId,
    method: ACP_METHODS.prompt,
    params: { sessionId, prompt: [{ type: "text", text }] },
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
```

- [ ] **Step 2: Call initialize/auth/new session after workspace start**

Extend the shared workspace-open helper used by `WorkspaceTree.tsx` and `FirstRunScreen.tsx` after `startWorkspace`:

```ts
try {
  await initializeWorkspace(ipc, workspaceId);
  await authenticateWorkspace(ipc, workspaceId);
  const sessionId = await createSession(ipc, workspaceId, selected);
  dispatch({ type: "session_created", workspaceId, sessionId, cwd: selected });
} catch (error) {
  await ipc.stopWorkspace(workspaceId);
  const message = error instanceof Error ? error.message : "ACP initialize failed";
  dispatch({ type: "workspace_status", workspaceId, status: "incompatible_protocol", message });
  return;
}
```

- [ ] **Step 3: Add ACP protocol negotiation tests**

Create `test/acp/protocol-version.test.ts` using the cases listed in the Testing Contract. The tests must prove that `initializeWorkspace` sends `protocolVersion`, accepts matching version `1`, rejects missing or unsupported versions, and prevents `authenticate`/`session/new` from running after an incompatible response.

Run:

```bash
bun test test/acp/protocol-version.test.ts
```

Expected: all protocol negotiation tests pass.

- [ ] **Step 4: Add session-created reducer branch**

Add `session_created` action to reducer:

```ts
| { type: "session_created"; workspaceId: WorkspaceId; sessionId: SessionId; cwd: string }
```

Reducer branch:

```ts
case "session_created": {
  const workspace = state.workspaces[action.workspaceId];
  if (!workspace) return state;
  return {
    ...state,
    workspaces: { ...state.workspaces, [action.workspaceId]: { ...workspace, activeSessionId: action.sessionId } },
    sessions: {
      ...state.sessions,
      [action.sessionId]: {
        id: action.sessionId,
        cwd: action.cwd,
        status: "idle",
        modes: [],
        configOptions: {},
        messages: [],
        toolCalls: {},
      },
    },
  };
}
```

Import helpers in the shared workspace-open helper used by `WorkspaceTree.tsx` and `FirstRunScreen.tsx`.

- [ ] **Step 5: Implement composer**

Create `src/components/chat/Composer.tsx`:

```tsx
import { useState } from "react";
import { ACP_METHODS } from "../../acp/methods";
import { sendPrompt } from "../../acp/session-client";
import { useGuiStore } from "../../store/gui-store";

export function Composer() {
  const { state, ipc } = useGuiStore();
  const [text, setText] = useState("");
  const workspace = state.activeWorkspaceId ? state.workspaces[state.activeWorkspaceId] : undefined;
  const sessionId = workspace?.activeSessionId;
  const session = sessionId ? state.sessions[sessionId] : undefined;
  const isStreaming = session?.status === "streaming";

  async function submit() {
    const prompt = text.trim();
    if (!workspace || !sessionId || !prompt || isStreaming) return;
    setText("");
    await sendPrompt(ipc, workspace.id, sessionId, prompt);
  }

  async function cancelTurn() {
    if (!workspace || !sessionId) return;
    await ipc.acpRequest({ workspaceId: workspace.id, method: ACP_METHODS.cancel, params: { sessionId } });
  }

  return (
    <form className="composer" onSubmit={event => { event.preventDefault(); void submit(); }}>
      <textarea
        aria-label="Prompt"
        value={text}
        onChange={event => setText(event.currentTarget.value)}
        disabled={isStreaming}
        onKeyDown={event => {
          if (event.key === "Enter" && !event.shiftKey && !isStreaming) {
            event.preventDefault();
            void submit();
          }
        }}
      />
      <div className="composer-bar">
        {/* Dynamic config selects driven by ACP configOptions */}
        {Object.values(session?.configOptions ?? {}).map(option => (
          <span key={option.id} className="config-select">
            <span className="config-label">{option.id}</span> {option.currentValue ?? "—"}
          </span>
        ))}
        <div className="composer-spacer" />
        <span className="composer-hint">
          <kbd>⏎</kbd> send · <kbd>⇧⏎</kbd> newline
        </span>
        {/* Dual Send/Stop button: Send when idle (primary gold ↑), Stop when streaming (danger red ■) */}
        {isStreaming ? (
          <button type="button" className="send-btn stop" onClick={() => void cancelTurn()} title="Stop">
            <span className="stop-icon">■</span>
          </button>
        ) : (
          <button type="submit" className="send-btn" disabled={!sessionId || text.trim().length === 0} title="Send">
            <span className="send-icon">↑</span>
          </button>
        )}
      </div>
    </form>
  );
}
```

- [ ] **Step 6: Implement chat pane**

Create `src/components/chat/ChatPane.tsx`:

```tsx
import { Composer } from "./Composer";
import { MessageList } from "./MessageList";

export function ChatPane() {
  return (
    <section className="chat-pane" aria-label="Agent chat">
      <MessageList />
      <Composer />
    </section>
  );
}
```

Create `src/components/chat/MessageList.tsx`:

```tsx
import { renderSafeMarkdown } from "../../security/markdown";
import { useGuiStore } from "../../store/gui-store";
import { ToolCard } from "../tools/ToolCard";

export function MessageList() {
  const { state } = useGuiStore();
  const workspace = state.activeWorkspaceId ? state.workspaces[state.activeWorkspaceId] : undefined;
  const session = workspace?.activeSessionId ? state.sessions[workspace.activeSessionId] : undefined;
  if (!session) return <div className="message-list empty">Open a workspace to start.</div>;
  return (
    <div className="message-list">
      {session.messages.map(message => (
        <article className={`message ${message.role}`} key={message.id}>
          <div dangerouslySetInnerHTML={{ __html: renderSafeMarkdown(message.text) }} />
        </article>
      ))}
      {Object.values(session.toolCalls).map(tool => <ToolCard key={tool.id} tool={tool} />)}
    </div>
  );
}
```

- [ ] **Step 7: Run checks**

Run:

```bash
bun run check
```

Expected: frontend checks pass.

---

## Task 11: Render Tool Cards, Diffs, Permissions, Raw Frames, Files, and Terminal Output

**Files:**

- Create: `src/components/tools/ToolCard.tsx`
- Create: `src/components/tools/DiffView.tsx`
- Create: `src/components/permissions/PermissionDialog.tsx`
- Create: `src/components/dev/RawFramePanel.tsx`
- Create: `src/components/files/FilePanel.tsx`
- Create: `src/components/terminal/TerminalPanel.tsx`
- Modify: `src/styles/app.css`

- [ ] **Step 1: Implement tool card**

Create `src/components/tools/ToolCard.tsx`:

```tsx
import type { GuiToolCall } from "../../acp/types";
import { renderSafeAnsiText } from "../../security/ansi";

export function ToolCard({ tool }: { tool: GuiToolCall }) {
  return (
    <article className={`tool-card ${tool.status}`}>
      <header>
        <strong>{tool.title}</strong>
        <span>{tool.status}</span>
      </header>
      {tool.rawInput !== undefined ? <pre>{JSON.stringify(tool.rawInput, null, 2)}</pre> : null}
      {typeof tool.rawOutput === "string" ? <pre dangerouslySetInnerHTML={{ __html: renderSafeAnsiText(tool.rawOutput) }} /> : null}
      {tool.rawOutput !== undefined && typeof tool.rawOutput !== "string" ? <pre>{JSON.stringify(tool.rawOutput, null, 2)}</pre> : null}
    </article>
  );
}
```

- [ ] **Step 2: Implement diff view**

Create `src/components/tools/DiffView.tsx`:

```tsx
import { escapeHtml } from "../../security/escape";

export function DiffView({ oldText, newText }: { oldText: string; newText: string }) {
  return (
    <div className="diff-view">
      <pre className="diff-old" dangerouslySetInnerHTML={{ __html: escapeHtml(oldText) }} />
      <pre className="diff-new" dangerouslySetInnerHTML={{ __html: escapeHtml(newText) }} />
    </div>
  );
}
```

> **Open decision — diff computation:** The prototype DiffView shows old/new text side-by-side without computing a real line-level diff. Before the diff panel is fully functional, decide whether to compute diffs client-side (e.g. `diff` npm package) or receive structured diffs from the ACP `edit` tool result. Add the chosen diff library to `dependencies` when resolved.

- [ ] **Step 3: Implement permission dialog**

Create `src/components/permissions/PermissionDialog.tsx`:

```tsx
import { useGuiStore } from "../../store/gui-store";

const riskLabel = {
  low: "Low risk",
  medium: "Medium risk",
  high: "High risk",
  unknown: "Risk unknown",
} as const;

export function PermissionDialog() {
  const { state, dispatch, ipc } = useGuiStore();
  const request = Object.values(state.pendingApprovals).find((item) => !item.stale)
    ?? Object.values(state.pendingApprovals).find((item) => item.stale);
  if (!request) return null;

  async function choose(optionId: string) {
    if (request.stale) return;
    await ipc.acpRespond(request.workspaceId, request.frameId, { outcome: { outcome: "selected", optionId } });
    dispatch({ type: "permission_answered", requestId: request.id });
  }

  return (
    <div className="permission-backdrop" role="presentation">
      <section className={`permission-dialog ${request.stale ? "stale" : ""}`} role="dialog" aria-modal="true" aria-labelledby="permission-title">
        {request.stale ? <div className="stale-banner">{request.staleReason ?? "Stale — turn was cancelled, controls disabled"}</div> : null}
        <header className="permission-header">
          <div>
            <h2 id="permission-title">{request.title}</h2>
            <p>{request.subtitle ?? `Tool request · ${request.sessionId} · ${request.toolCallId}`}</p>
          </div>
          <span className={`permission-risk ${request.risk}`}>{riskLabel[request.risk]}</span>
        </header>
        <section>
          <h3>Intent</h3>
          <p>{request.intent}</p>
        </section>
        {request.arguments !== undefined ? (
          <section>
            <h3>Arguments</h3>
            <pre>{JSON.stringify(request.arguments, null, 2)}</pre>
          </section>
        ) : null}
        <section>
          <h3>Affected files</h3>
          {request.affectedFiles.length === 0 ? <p>No file paths supplied.</p> : null}
          {request.affectedFiles.map((file) => (
            <div className="permission-file" key={`${file.access}:${file.path}`}>
              <span>{file.path}</span>
              <span className="access-badge">{file.access.toUpperCase()}</span>
            </div>
          ))}
        </section>
        <p className="permission-session">
          sessionId: {request.sessionId} · toolCallId: {request.toolCallId} · frame #{request.frameId}
        </p>
        <div className="permission-actions">
          {request.options.map((option) => (
            <button key={option.optionId} type="button" disabled={request.stale} onClick={() => void choose(option.optionId)}>
              {option.name}
              <span>optionId: {option.optionId}</span>
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}
```

ACP permission requests are server-initiated JSON-RPC requests. The GUI must answer the original request id through `acp_respond`; do not invent a separate `permission/respond` method.

- [ ] **Step 4: Implement raw frame panel**

Create `src/components/dev/RawFramePanel.tsx`:

```tsx
import { useGuiStore } from "../../store/gui-store";

export function RawFramePanel() {
  const { state } = useGuiStore();
  return (
    <section>
      <h2>Raw ACP</h2>
      <pre className="raw-frame-panel">{JSON.stringify(state.rawFrames.slice(-20), null, 2)}</pre>
    </section>
  );
}
```

- [ ] **Step 5: Implement file and terminal panels**

Create `src/components/files/FilePanel.tsx`:

```tsx
export function FilePanel() {
  return (
    <section className="file-panel" aria-label="Files">
      <h2>Files</h2>
      <p>Open-file editing is scoped to saved files in the selected workspace.</p>
    </section>
  );
}
```

Create `src/components/terminal/TerminalPanel.tsx`:

```tsx
export function TerminalPanel() {
  return (
    <section className="terminal-panel" aria-label="Terminal output">
      <h2>Terminal output</h2>
      <p>Prototype renders command output from tool cards. Interactive terminal tabs are a pending architecture decision.</p>
    </section>
  );
}
```

- [ ] **Step 6: Add panel CSS**

Append CSS for `.chat-pane`, `.message-list`, `.composer`, `.tool-card`, `.permission-dialog`, `.file-panel`, and `.terminal-panel`. Keep text rendering escaped or sanitized by component code; do not introduce global HTML injection helpers.

- [ ] **Step 7: Run checks**

Run:

```bash
bun run check
bun run build
```

Expected: checks and build pass.

---

## Task 12: Add Build, Version, and Sidecar Smoke Hooks

**Files:**

- Create: `scripts/build.sh`
- Create: `scripts/version.ts`
- Modify: `package.json`

- [ ] **Step 1: Create version sync script**

Create `scripts/version.ts`:

```ts
const version = Bun.argv[2];
if (!version || !/^\d+\.\d+\.\d+/.test(version)) {
  console.error("Usage: bun scripts/version.ts <semver>");
  process.exit(1);
}

const packageJsonPath = "package.json";
const tauriConfigPath = "src-tauri/tauri.conf.json";
const cargoTomlPath = "src-tauri/Cargo.toml";

const packageJson = await Bun.file(packageJsonPath).json();
packageJson.version = version;
await Bun.write(packageJsonPath, `${JSON.stringify(packageJson, null, 2)}\n`);

const tauriConfig = await Bun.file(tauriConfigPath).json();
tauriConfig.version = version;
await Bun.write(tauriConfigPath, `${JSON.stringify(tauriConfig, null, 2)}\n`);

const cargoToml = await Bun.file(cargoTomlPath).text();
await Bun.write(cargoTomlPath, cargoToml.replace(/^version = ".*"$/m, `version = "${version}"`));
```

- [ ] **Step 2: Create build script**

Create `scripts/build.sh`:

```bash
#!/bin/bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(dirname "$SCRIPT_DIR")"
TARGET="${1:-current}"

cd "$PROJECT_ROOT"

bun scripts/check-rust.ts
bun run check
bun run build

case "$TARGET" in
  current)
    tauri build
    ;;
  mac-arm)
    tauri build --target aarch64-apple-darwin
    ;;
  mac-intel)
    tauri build --target x86_64-apple-darwin
    ;;
  linux)
    tauri build --target x86_64-unknown-linux-gnu
    ;;
  windows)
    CARGO_TARGET_X86_64_PC_WINDOWS_GNU_LINKER="${CARGO_TARGET_X86_64_PC_WINDOWS_GNU_LINKER:-x86_64-w64-mingw32-gcc}" tauri build --target x86_64-pc-windows-gnu --no-bundle
    ;;
  *)
    echo "Unknown target: $TARGET" >&2
    exit 1
    ;;
esac
```

- [ ] **Step 3: Make script executable**

Run:

```bash
chmod +x scripts/build.sh
```

- [ ] **Step 4: Add sidecar smoke note to build path**

Do not bundle `omp` in the prototype build. Add a comment near the future sidecar branch in `build.sh`:

```bash
# Product sidecar build must run the bundled binary with:
#   <path-to-bundled-omp> --smoke-test
# after Tauri copies and signs sidecar resources.
```

- [ ] **Step 5: Run build script in current mode**

Run:

```bash
bun run build:app
```

Expected:

- TypeScript and frontend build pass.
- Tauri build runs for the current platform.
- The app still uses an external selected `omp`, not a bundled sidecar.

---

## Task 13: Add Prototype Smoke Scenario

**Files:**

- Create: `scripts/smoke-acp.ts`
- Modify: `package.json`

- [ ] **Step 1: Create ACP smoke script**

Create `scripts/smoke-acp.ts`:

```ts
import { spawn } from "bun";

const ompPath = process.env.OMP_PATH ?? "omp";
const child = spawn([ompPath, "acp"], {
  stdin: "pipe",
  stdout: "pipe",
  stderr: "pipe",
});

const writer = child.stdin.getWriter();
const reader = child.stdout.pipeThrough(new TextDecoderStream()).getReader();

await writer.write(new TextEncoder().encode(`${JSON.stringify({
  jsonrpc: "2.0",
  id: 1,
  params: { protocolVersion: 1, clientCapabilities: { auth: { terminal: true }, fs: {}, terminal: false } },
})}\n`));

const { value } = await reader.read();
child.kill();

if (!value?.includes("oh-my-pi")) {
  console.error(`Expected initialize response to include oh-my-pi, got: ${value ?? "<empty>"}`);
  process.exit(1);
}

console.log("ACP initialize smoke passed");
```

- [ ] **Step 2: Add script**

Modify `package.json` scripts:

```json
{
  "smoke:acp": "bun scripts/smoke-acp.ts"
}
```

- [ ] **Step 3: Run smoke script**

Run:

```bash
bun run smoke:acp
```

Expected: `ACP initialize smoke passed`.

---

## Task 14: Final Verification

**Files:**

- All created files at the repo root.
- Root `package.json`.

- [ ] **Step 1: Run package-local tests**

Run:

```bash
bun run test
```

Expected:

- Reducer tests pass.
- IPC wrapper tests pass.
- Security rendering tests pass.

- [ ] **Step 2: Run package-local checks**

Run:

```bash
bun run check
```

Expected: `biome check` and `tsgo` pass.

- [ ] **Step 3: Run Rust unit tests**

Run:

```bash
cd src-tauri && cargo test
```

Expected:

- Path-scope tests pass.
- ACP frame parse tests pass.

- [ ] **Step 4: Run ACP smoke**

Run:

```bash
bun run smoke:acp
```

Expected: `ACP initialize smoke passed`.

- [ ] **Step 5: Run desktop app manually**

Run:

```bash
bun run dev:app
```

Manual verification:

1. App opens.
2. Choose a workspace directory.
3. Backend starts external `omp acp`.
4. Initialize returns supported ACP protocol version.
5. Authentication and session creation succeed after version compatibility is confirmed.
6. Prompt can be sent.
7. Assistant transcript streams.
8. At least one tool card renders start/progress/result when a deterministic prompt or fixture triggers a tool.
9. Permission request renders server-supplied options when a controlled scenario triggers one.
10. Cancel button sends `session/cancel` and disables stale permission controls.
11. Restart workspace marks visible session state read-only until reloaded.
12. Injected strings like `<img src=x onerror=alert(1)>` render inertly in transcript/tool/raw-frame views.

---

## Self-Review Checklist

### Spec coverage

- Tauri GUI shell: Tasks 1, 2, 9.
- `omp acp` child lifecycle: Tasks 3, 4, 12, 13.
- Workspace selection: Tasks 3, 9, 10.
- ACP initialize/auth/session/prompt: Tasks 4, 5, 10, 13.
- ACP protocol version negotiation: Task 10 and `test/acp/protocol-version.test.ts`.
- Transcript rendering: Tasks 8, 10, 11.
- Tool lifecycle rendering: Tasks 6, 11.
- Permission requests and stale approval controls: Tasks 6, 11.
- Basic edit diffs: Task 11.
- Basic command/terminal output: Tasks 7, 11.
- Cancel turn: Tasks 9, 10, 11. Cancel is triggered via the dual Send/Stop button in the composer (Stop state when streaming), not a separate toolbar button.
- Close/restart child: Tasks 3, 4, 14.
- Dynamic `configOptions`: Task 6. Config selects (mode/model/thinking) are in the composer bar, not the header.
- Top toolbar observability: context ring, usage, MCP, terminal toggle, sidebar toggles. See `prototype/chat.html` and spec Top Toolbar section.
- Left sidebar workspace tree: collapsible workspace → sessions tree with hover toolbar (New Session + popup Rename/Close Project). See `prototype/chat.html` and spec Left Sidebar section.
- Git panel: right sidebar git tab with staged/unstaged groups, commit area, branch/sync. See `prototype/chat.html` and spec Git Tab section. Previously excluded; now in scope for the prototype.
- Right sidebar: two tabs (git + files) only; context tab excluded.
- Dual Send/Stop button: single composer action button, Send when idle, Stop when streaming.
- Application icon: `prototype/pi-white.icns` (π logo). See Task 2 icon conversion.
- OpenChamber reuse boundary: Task 9 uses layout inspiration only, no OpenChamber store copying. HTML prototypes are the visual ground truth.
- File ownership: Tasks 3, 11.
- Security model: Tasks 2, 3, 7, 11, 14.
- Packaging lessons and smoke hook: Task 12.
- Stats dashboard: excluded from prototype; plan does not implement stats panel.
- Full task/subagent dashboard: excluded; sidebar only activity summary.

### Red-flag scan

This plan avoids banned planning markers, generic “add tests” instructions, and source-grep tests. It includes explicit files, commands, and expected outcomes. If implementation discovers ACP method-name drift, update the centralized method constants and the real ACP smoke test together.

### Type consistency

- Frontend `WorkspaceId`, `SessionId`, and `ToolCallId` come from `src/acp/types.ts`.
- IPC boundary types live in `src/tauri/types.ts`.
- Reducer actions use `workspaceId`, `sessionId`, and `toolCallId` consistently.
- Rust command arguments use camelCase serde to match frontend payloads.

---

## Execution Handoff

Plan complete and saved to `docs/superpowers/plans/2026-07-03-desktop-gui.md`.

Two execution options:

1. **Subagent-Driven (recommended)** - Dispatch a fresh subagent per task, review between tasks, and keep frontend/Rust/test work parallel where file ownership allows it.
2. **Inline Execution** - Execute tasks in this session using executing-plans, with checkpoints after backend transport, reducer/security tests, and UI wiring.
