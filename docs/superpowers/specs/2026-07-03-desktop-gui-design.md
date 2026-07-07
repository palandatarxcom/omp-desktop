# Oh My Pi Desktop GUI Design

Date: 2026-07-03

## Decision

Build a Tauri desktop GUI as a better session and tool-visualization shell for Oh My Pi. ACP is the prototype's product boundary. It does not replace or port the terminal TUI. It runs the existing agent backend through `omp acp` and renders sessions, messages, tool calls, approvals, diffs, and terminal output in a desktop interface.

RPC remains a possible private supplement for Oh My Pi-specific panels. It is not the prototype's main protocol.

## Current Architecture Facts
The following paths and symbols refer to the **oh-my-pi agent repository** — the external backend this GUI talks to over ACP; they are NOT in this omp-desktop repo: the prefix `packages/coding-agent/...`, `packages/tui`, bare filenames `acp-agent.ts`, `acp-client-bridge.ts`, `acp-event-mapper.ts`, `acp-mode.ts`, and the symbol `MCPManager` all belong to that repository. The scoped package `@oh-my-pi/omp-stats` belongs to it as well. The reference projects `../openchamber` and `../palangent-feature-timesheet` are independent external repos used only for layout and packaging reference.

- `packages/coding-agent/src/commands/acp.ts` exposes `omp acp` as an ACP server over stdio.
- `packages/coding-agent/src/modes/acp/acp-mode.ts` creates an `AgentSideConnection` with `ndJsonStream` over stdin/stdout.
- `packages/coding-agent/src/modes/acp/acp-agent.ts` implements ACP lifecycle methods: initialize, authenticate, new session, load session, list sessions, resume, fork, close, configure, prompt, and cancel behavior.
- `packages/coding-agent/src/modes/acp/acp-client-bridge.ts` lets an ACP client provide file, terminal, and permission capabilities to agent tools.
- `packages/coding-agent/src/modes/acp/acp-event-mapper.ts` maps internal `AgentSessionEvent` values into ACP session updates.
- The existing TUI does not use RPC. `packages/coding-agent/src/main.ts` creates an `AgentSession` and enters `InteractiveMode` for normal interactive use. RPC and ACP are separate protocol modes.

## Product Scope

The GUI is a desktop shell for observing and controlling agent work. Its first useful version should make sessions and tool execution easier to inspect than the terminal TUI.

### Prototype Includes

- Start and stop an `omp acp` child process.
- Select a workspace directory.
- Initialize and authenticate through ACP.
- Create a session for the selected workspace.
- Send prompts and receive streaming assistant updates.
- Render session transcript.
- Render tool-call lifecycle updates.
- Show permission requests as native GUI decisions.
- Show basic edit diffs.
- Show command/tool output in tool cards.
- Provide a local multi-tab terminal panel per `docs/superpowers/specs/2026-07-04-editor-and-terminal.md`.
- Cancel an active turn.
- Close or restart the ACP child cleanly.

### Prototype Excludes

- Full TUI parity.
- Rewriting the agent in Rust.
- Embedding `AgentSession` directly in Tauri.
- Reusing `packages/tui` rendering components.
- Full plugin management.
- Full stats dashboard.
- Full subagent dashboard.
- TTS/STT controls.
- A promise to support non-Oh-My-Pi ACP agents.
- Branch/fork management beyond loading or resuming existing sessions.
- Git integration beyond the right-sidebar panel (no separate git CLI, no merge conflict resolution, no PR management).
- Left-sidebar task dashboard beyond an activity summary.

## Protocol Strategy

ACP is the product boundary for the prototype.

Reasons:

1. ACP already models external clients.
2. ACP already supports session lifecycle, prompt flow, config options, MCP ownership, permission requests, and client terminal/file capabilities.
3. ACP keeps the GUI decoupled from Oh My Pi's internal `AgentSession` implementation.
4. ACP gives the GUI a stable direction if other clients or editors integrate with Oh My Pi later.

RPC is not the main protocol because it exposes Oh My Pi-specific internal commands and state. It is useful for diagnostics or future private GUI panels, but using it as the primary GUI contract would couple the desktop app to internal command shapes.

If ACP lacks a needed product feature, prefer this order:

1. Add an ACP capability when the feature belongs in the general client/server contract.
2. Add a `_omp/*` ACP `extMethod`/`extNotification` vendor namespace when the feature is Oh My Pi-specific but product-facing. (Agent already uses this namespace in `acp-agent.ts:911-988`; do not introduce a competing `x-oh-my-pi/*` alias.)
3. Use RPC only for internal diagnostics or temporary development panels.

### ACP Protocol Version Negotiation

The GUI must perform standard ACP version negotiation during `initialize`.

The client sends the latest ACP major version it supports in `initialize.params.protocolVersion`. The agent responds with `result.protocolVersion`. If the returned version is not in the GUI's supported version set, the GUI must stop the handshake before `authenticate`, close or kill the `omp acp` child, mark the workspace backend as incompatible, and show a user-facing error that includes:

- GUI-supported ACP version range.
- Agent-returned ACP version.
- Detected `omp` version and binary path when available.
- Suggested remediation: update Oh My Pi Desktop or select a compatible `omp` binary.

The prototype supports ACP protocol version `1` only unless the implementation adds explicit adapters for another major version. Do not attempt best-effort parsing across unsupported major versions.

### RPC-UI Position

`rpc-ui` is RPC mode with a host-provided UI context. It still uses the private RPC JSONL protocol, but it passes a GUI-capable `ExtensionUIContext` into the session so an external host can render select, confirm, input, notify, status, widget, and editor requests.

`rpc-ui` is useful for an Oh My Pi-specific control surface or internal dashboard. It is not the existing terminal TUI, and it is not the prototype's default protocol.

Use `rpc-ui` only when the GUI needs private Oh My Pi controls that ACP does not expose and an ACP vendor extension would be the wrong fit.

## Runtime Architecture

```mermaid
flowchart LR
    UI[Tauri Web Frontend]
    Store[GUI State Store]
    Commands[Tauri Commands]
    Backend[Rust Backend]
    Child[omp acp subprocess]
    Agent[Oh My Pi Agent]
    Tools[Tools / MCP / LSP / Bash]
    OS[OS Dialogs / Notifications / Keychain]
    PTY[Local PTY Shells]

    UI <--> Store
    UI <--> Commands
    Commands <--> Backend
    Backend <--> OS
    Backend <--> |ACP over stdio| Child
    Backend <--> |local PTY| PTY
    Child <--> Agent
    Agent <--> Tools
    PTY <--> OS
```

### Frontend

The frontend owns presentation: transcript, composer, session sidebar, tool cards, diffs, approvals, terminal panes, and settings views. It should not own agent behavior.

### Rust Backend

The Rust backend owns native and process concerns:

- Locate or launch `omp acp`.
- Manage child process lifecycle.
- Read and write the ACP stdio stream.
- Own transport correctness: NDJSON framing, request/response correlation, write serialization, parse-error reporting, stdout/stderr separation, child lifecycle state, and backpressure.
- Deliver ACP frames and process events to the frontend through the chosen streaming mechanism.
- Surface process diagnostics without owning the domain reducer.
- Handle restart and crash reporting.
- Provide native dialogs, notifications, and OS integration through explicit Tauri command allowlists.
- Own local GUI terminal PTYs when the editor-terminal addendum is in scope: spawn, resize, input, output eventing, bounded buffering, and cleanup on workspace close or app exit.
- Avoid advertising ACP terminal/file capabilities for GUI affordances unless buffer reconciliation and permission semantics are explicitly designed.

**Tauri plugin registration.** Workspace selection (`Open workspace` in the first-run screen and re-open from the left sidebar), and the manual `omp` binary picker in first-run, are native OS dialogs and require the `tauri-plugin-dialog` plugin. External URL opens (e.g. opening agent-suggested links in the system browser) use `tauri-plugin-opener`. Both are registered with `.plugin(...)` calls on `tauri::Builder` in `src-tauri/src/lib.rs` **before** `manage` and `invoke_handler`, so that their permission ACL entries (`dialog:default`, `opener:default`) in `src-tauri/capabilities/default.json` are honored when the frontend invokes them. Without plugin registration, calls like `import { open } from "@tauri-apps/plugin-dialog"` succeed in TypeScript but the native picker window never opens — the runtime emits a "plugin not found" error. First-run gates must assume dialog plumbing is wired before they attempt `openWorkspace()` or `selectBinary()`.

### Agent Backend

The existing Bun/TypeScript agent owns model calls, sessions, tools, MCP, LSP, skills, slash commands, extension runtime, plan mode, and persistence. The GUI must not duplicate these behaviors.

## GUI State Model

The GUI needs a reducer between raw ACP frames and components.

```text
ACP frames -> normalized GUI events -> GUI store -> components
```

Suggested core domain state:

```ts
type GuiState = {
  workspaces: Record<string, WorkspaceState>;
  activeWorkspaceId?: string;
  sessions: Record<string, GuiSession>;
  pendingApprovals: Record<string, ApprovalRequest>;
  rawFrames: Array<{ workspaceId: string; frame: AcpFrame }>;
  leftSidebarOpen: boolean;
  rightSidebarOpen: boolean;
  // Feature addenda extend this shape with panel-specific serializable state.
  // Editor/terminal state lives under `files`, `editor`, and `terminal`;
  // see docs/superpowers/specs/2026-07-04-editor-and-terminal.md.
};

type WorkspaceState = {
  id: string;
  cwd: string;
  backendStatus: BackendStatus;
  activeSessionId?: string;
  childMessage?: string;
};

type GuiSession = {
  id: string;
  cwd: string;
  title?: string;
  status: "idle" | "streaming" | "cancelling" | "closed" | "error";
  modes: unknown[];
  configOptions: Record<string, GuiConfigOption>;
  messages: GuiMessage[];
  toolCalls: Record<string, GuiToolCall>;
  plan?: GuiPlanState;
};

type GuiMessage = {
  id: string;
  role: "user" | "assistant" | "system";
  text: string;
  streaming: boolean;
  thought?: string;
};

type GuiConfigOption = {
  id: string;
  name: string;
  category?: string;
  type: "select" | string;
  currentValue?: string;
  options: Array<{ value: string; name: string; description?: string }>
};
```

The GUI must not hard-code mode, model, or thinking as a fixed tuple. `acp-agent.ts` builds session configuration dynamically in `#buildConfigOptions`: mode is always present, model exists only when `session.getAvailableModels()` returns values, and thinking options are derived per session. A real client must drive configuration panels from `configOptions: SessionConfigOption[]` in session creation/load/resume/fork responses and later `config_option_update` session updates.

Reducer rules:

- Route all ACP responses and session updates by `sessionId`; unknown-session updates go to diagnostics instead of the active session. The agent delays the first `available_commands_update` and `session_info_update` notifications by `ACP_BOOTSTRAP_RACE_GUARD_MS = 50` ms (`modes/acp/acp-agent.ts:111, 1707-1742`) to avoid the agent-side race where Zed logs "Received session notification for unknown session". The GUI must apply the symmetric guard: when a `session_created` action dispatches, drop `session_update` frames carrying that `sessionId` for the first 50 ms. The cleanest place is to record a per-session `readyAt` timestamp on `session_created` and reject `session_update` notifications with a smaller timestamp.
- Merge tool updates by `toolCallId`; never append duplicate cards for the same tool call.
- Make reducer replay deterministic and idempotent for recorded fixtures.
- Treat process lifecycle events as reducer input: child starting, ready, crashed, restarting, stopped.
- Define restart boundaries. After a child restart, visible transcript state remains read-only until the GUI reloads or resumes sessions from the new ACP server. The reducer's `child_restarted` action must key by `workspaceId`, **not by `cwd`**, so that workspaces sharing a cwd don't poison each other's sessions (`reducer.ts:268-281` currently keys by cwd and is wrong on multi-container workspaces — see AGENTS.md line 383).
- Define cancellation boundaries. `session/cancel` triggers a bounded cleanup with `ACP_CANCEL_CLEANUP_TIMEOUT_MS = 5_000` ms (`modes/acp/acp-agent.ts:112, 893-909`). Late message or tool updates arriving during that window or after must be ignored (drop to diagnostics), attached as late output, or marked explicitly with a "late" indicator; they must not silently reopen a cancelled turn. The current `ToolCard`/`MessageList` reducer path leaves the stream open and will produce a half-streaming zombie message after a cancel (`src/acp/reducer.ts:185-214`).

These shapes are boundaries, not implementation commitments.

## UI Structure

Use OpenChamber's desktop layout as the visual baseline, but adapt the data layer to Oh My Pi ACP state instead of copying OpenChamber's opencode-specific stores. React is the default frontend choice because the reusable OpenChamber references are React components and stores; alternatives must accept losing most direct reuse.

Reference source in `../openchamber`:

- `packages/ui/src/components/layout/MainLayout.tsx`: desktop shell, left sidebar, central content region, right sidebar, bottom terminal dock.
- `packages/ui/src/components/layout/Sidebar.tsx`: resizable left sidebar.
- `packages/ui/src/components/session/SessionSidebar.tsx`: workspace/session navigation pattern.
- `packages/ui/src/components/layout/RightSidebar.tsx`: resizable right sidebar.
- `packages/ui/src/components/layout/RightSidebarTabs.tsx`: right tabs for `git`, `files`, and `context` (OpenChamber has 3 tabs; the Oh My Pi prototype excludes `context`, keeping only `git` and `files`).
- `packages/ui/src/components/layout/SidebarFilesTree.tsx`: right-sidebar file tree.
- `packages/ui/src/components/layout/ContextPanel.tsx`: tabbed file/browser/preview/chat context panel.
- `packages/ui/src/components/views/ChatView.tsx` and `packages/ui/src/components/chat/ChatContainer.tsx`: chat pane pattern.
- `packages/ui/src/components/views/FilesView.tsx`: file editor, preview, and file tabs.
- `packages/ui/src/components/views/TerminalView.tsx`, `packages/ui/src/components/terminal/TerminalViewport.tsx`, and `packages/ui/src/stores/useTerminalStore.ts`: multi-tab terminal pattern.
- `packages/ui/src/stores/useUIStore.ts`: layout state, main tabs, right-sidebar tabs, context-panel tabs, and bottom-terminal state.
- `packages/ui/src/stores/useFilesViewTabsStore.ts`: per-workspace file-tab state.

Transport-coupled OpenChamber stores must be replaced, not copied. Session stores such as `useSessionDisplayStore` and global session state are coupled to OpenChamber's opencode transport and sync model. Layout stores such as `useUIStore` and file-tab stores such as `useFilesViewTabsStore` are closer to transport-neutral and can be ported with fewer changes after removing OpenChamber runtime assumptions.

Target desktop shape:

```text
┌──────────────────────────────────────────────────────────────────────────────┐
│ Top Toolbar:  [«] session/ws  ·  ACP status    Context Ring  Usage  MCP  Term  [»] │
├────────┬──────────────────────────────────────────────┬─────────────────────┤
│ Left   │ Center pane stack                            │ Right               │
│ sidebar│                                              │ tabs                │
│ (resize│                                              │ (resize             │
│ 200–   │                                              │ 240–                │
│ 500px) │ Pane 1: Agent chat                            │ 500px)              │
│ ┌──┐   │   ┌─────────────────────────────────┐         │                     │
│ │📂│   │   │ Transcript (messages, tools)    │         │ Git                 │
│ └──┘   │   │                                 │         │  branch/sync        │
│ ▼ omp  │   ├─────────────────────────────────┤         │  staged             │
│  ⏱ 15h│   │ mode│model│think    hints  [↑/■]│         │  changes            │
│  Sessi…│   └─────────────────────────────────┘         │  commit area        │
│  Show  │   Terminal panel (dock)                       │                     │
│  3 mor…│                                              │                     │
│ omp v… │                                              │                     │
└────────┴──────────────────────────────────────────────┴─────────────────────┘
             ▲ 4px resize handle (hover: accent blue) ▲
```

Inside the left sidebar, the very first row is a **toolbar** of icon buttons left-aligned in a flex row (`gap: 6px`). The first button is **Open workspace** — a folder glyph (Lucide-style folder-open path rendered as inline SVG, 14×14) wrapped in a 28×28 px icon button with `title` and `aria-label="Open workspace"`. Future workspace actions (e.g. Refresh all, Manage workspaces) sit beside it in the same row; the layout reserves space without stretching.

### Top Toolbar

The top toolbar follows OpenChamber's Header pattern: a window-drag region holding session/workspace context on the left and status/observability clusters on the right. It does not hold mode/model/thinking controls — those moved to the composer.

Left segment: left-sidebar toggle button, active session title, workspace/branch subtitle, ACP connection status pill.

Right cluster (observability + panel toggles):

- **Context usage ring**: SVG circular progress showing current-context tokens / model context limit, color-coded by fill ratio (green/amber/red). Clicking opens the context overview. Pattern: OpenChamber `ContextUsageDisplay`.
- **Usage**: current model name + rate-limit/quota popover. Pattern: OpenChamber `DesktopServicesMenu` usage tab.
- **Terminal panel toggle**: opens/closes the bottom terminal dock. Pattern: OpenChamber `terminal-box` button + `toggleBottomTerminal`.
- **Right-sidebar toggle button**: opens/closes the right sidebar.
### Left Sidebar

Use the OpenChamber `Sidebar` and `SessionSidebar` layout pattern as workspace-first navigation. Each workspace is a collapsible tree node; its sessions nest underneath with indentation. Forked or child sessions indent one level deeper.

**Workspace name display.** Each workspace row's `cwd` is rendered as its **basename only** (last `/`-separated component, with an empty-basename guard that falls back to the full path). The full cwd remains the canonical key in `WorkspaceState.cwd` and is available on hover/tooltip. This keeps long-workspace paths short in the tree without losing identity.

**Resize and hide sidebars.** The left and right sidebars are resizable columns of the desktop-shell grid:

- A **4 px resize handle** sits between the left sidebar and the center workbench, and another between the center workbench and the right sidebar. Drag is implemented with `setPointerCapture` + `pointermove`. During drag the handle fills with the accent blue `#388bfd`; at rest the handle is transparent.
- Widths are persisted to `GuiState`: `editor.leftSidebarWidth` (default 280 px, clamp 200–500 px) and `editor.rightSidebarWidth` (default 340 px, clamp 240–500 px). Reducer actions: `left_sidebar_resized { width: number }`, `right_sidebar_resized { width: number }`.
**Session list pagination and relative timestamps.** When a workspace has more than 5 listed sessions, only the 5 most recently updated rows render by default. A `Show N more sessions` link beneath the list expands the full set; the label flips to `Show fewer sessions` when expanded. The expanded/collapsed state is per-workspace, local to `WorkspaceTree.tsx` (not persisted in `GuiState`), and resets when the workspace is closed.

Each session row renders a small right-aligned **last-active** timestamp (`<span class="session-updated-at">`) inside the session button. The formatter is `formatRelativeTime` (`src/lib/relative-time.ts`) and matches the openchamber `AgentManagerSidebar` rule with an explicit `ago` suffix so it reads as a past time rather than a future schedule:

- `< 1 minute` → `just now`
- `< 60 minutes` → `Xm ago`
- `18h ago`
- `≥ 24 hours` → `2d ago`

Missing or unparseable timestamps render no span (the column simply does not appear for that row).

**Per-row remove action.** The `×` button is rendered only on the **active** session (`row.sessionId === workspace.activeSessionId && row.loaded`). When the user selects a different session, the previously-active session's `×` button is hidden automatically. The action title and `aria-label` are `Remove ${row.title} from list`. The wire call is `session/close` followed by a `refreshSessionsForWorkspace`; the closed session drops out of the next `sessions_listed` snapshot because the reducer's `closeSessionState` (`src/acp/reducer.ts`) filters `availableSessions` by session id and `refreshSessionsForWorkspace` dispatches a fresh list (`src/store/workspace-flow.ts:closeSessionInWorkspace`). Listed-but-not-loaded historical sessions never show the `×` button — `session/close` requires the session to be in reducer state (`row.loaded === true`).

**No fork affordance.** The prototype does not surface the ACP `unstable/forkSession` method anywhere in the GUI. The popup menu under `⋯` lists only `Refresh sessions` and `Close Project`; session rows render only the active-session `×` and no `⎇`. `forkSession` remains exported by `src/acp/session-client.ts` for future use, but the workspace-flow layer deliberately does not call it.
The top toolbar's `«` and `»` buttons toggle `leftSidebarOpen` and `rightSidebarOpen`. The desktop shell applies `left-closed` and `right-closed` modifier classes that collapse the hidden column to 0 px and `display: none` its child panel plus the corresponding resize handle. Transition is the same 150 ms column resize. Both toggle buttons are real `<button type="button">` elements reachable by keyboard focus order and styled with `:focus-visible`.
Clicking a workspace row toggles its sessions subtree (chevron rotation animation). The active session is highlighted with a left-border accent and primary-tinted background.

Each workspace row shows a **hover toolbar** (opacity-fade-in) with:

- `+` (New Session): calls `createSessionInWorkspace` and registers the returned session id as the workspace's active session.
- `⋯` (More): opens a popup menu with **Refresh sessions** (calls `refreshSessionsForWorkspace`) and **Close Project** items. **Rename** is not exposed in v1.

A `Tasks` entry, if present, is an activity summary only, not a subagent dashboard. The footer shows the detected `omp` version and binary path.

### Right Sidebar

Use the OpenChamber `RightSidebar` and `RightSidebarTabs` pattern with **two tabs** (context tab excluded from the prototype):

- `git`: repository status, branch selector, upstream sync pill, staged/unstaged file groups, and commit area.
- `files`: directory tree for the active workspace.

#### Git Tab

The git tab follows OpenChamber's `GitView` pattern:

- **Header row**: branch selector (dropdown, searchable), upstream status pill (`origin/branch ↑N ↓N` with tabular-nums), and Sync button (pull + push).
- **Staged group**: sticky header with title + count + unstage-all (`−`) button. Each file row shows status badge (M/A/D/? color-coded), path (directory muted + filename), `+N/−N` diff stats, and a hover stage/unstage button.
- **Changes group**: same layout with stage-all (`+`) button.
- **Commit area**: message textarea (auto-resize), Generate (AI commit message) button, Commit button, and Commit & Push (primary) button.

Both groups support collapse/expand via chevron toggle. File rows are clickable to view diffs and support keyboard shortcuts (Space=stage/unstage, Enter=view diff).

### Composer

The composer is the single action surface for prompt submission and turn cancellation. It contains:

- **Prompt textarea**: multi-line input with placeholder hint.
- **Dynamic config selects** (`mode`, `model`, `thinking`): driven by ACP `configOptions`, not hard-coded. Positioned left in the composer bar.
- **Keyboard hints**: `⏎ send · ⇧⏎ newline`, placed left of the action button.
- **Dual Send/Stop button**: the single action button at the right of the composer bar.
  - **Idle state (Send)**: primary gold (`--primary`), shows `↑` icon. Clicking or pressing Enter submits the prompt and transitions to Stop state.
  - **Streaming state (Stop)**: danger red (`--status-error`), shows `■` icon. Clicking cancels the active turn via `session/cancel`. The prompt textarea is disabled while streaming. When the turn completes or is cancelled, the button returns to Send state.

This dual-state pattern replaces a separate Stop button in the toolbar and makes the composer the sole entry point for prompt lifecycle control.

### Center Pane 1: Agent Chat

Use OpenChamber's chat-pane structure as a visual reference. Replace its opencode sync/session store with ACP-derived Oh My Pi session state.

### Center Pane 2: File Editor and Terminal Panels

The file editor and terminal panels are defined in a dedicated design spec: `docs/superpowers/specs/2026-07-04-editor-and-terminal.md`. That document is the source of truth for:

- **Editor panel**: CodeMirror 6 multi-tab editor with syntax highlighting, explicit save semantics, revision-aware conflict detection, and file-tree integration.
- **Terminal panel**: xterm.js multi-tab interactive terminal backed by per-workspace Rust PTY sessions (`portable-pty`).
- **Layout**: horizontal split (chat | editor) in the top region; optional `BottomTerminalDock` spanning chat + editor.
- **State ownership**: `GuiState` owns serializable shell state (open paths, dirty flags, tab lists); runtime React contexts own non-serializable `EditorView`, xterm instances, and PTY output queues.
- **IPC surface**: `terminal_create`, `terminal_input`, `terminal_resize`, `terminal_close`; revision-aware `read_workspace_file` / `write_workspace_file`.
- **Security**: Rust path validation is authoritative; terminal output bypasses the reducer and never enters `GuiState`.

#### File Ownership

The prototype should keep file ownership simple:

- The GUI editor reads and writes files inside the selected workspace or a user-picked file path.
- The agent process remains the source of truth for agent tool file access.
- Do not advertise ACP `fs.readTextFile` or `fs.writeTextFile` capability in the prototype unless the GUI also implements editor-buffer reconciliation.
- Unsaved GUI editor buffers are local UI state; the agent does not see them until the user saves them to disk.
- Tool diffs shown in transcript come from ACP tool updates. The GUI may enrich them, but it must not replace the agent-reported result with an unrelated local diff.
- If a later version lets ACP file tools read from GUI buffers, the permission and diff UI must bind the displayed file state to the actual content returned to the agent.

#### Browser / Preview Panels

In-app browser, HTML preview, and embedded stats follow the browser/WebView addendum (`docs/superpowers/specs/2026-07-03-in-app-browser-tauri-multiwebview.md`), not the editor spec. These are deferred from the prototype scope.

### Reuse Boundary

Do not copy OpenChamber wholesale. Extract the layout and component patterns first. Reuse source only after replacing OpenChamber-specific dependencies: opencode SDK, runtime APIs, transport-coupled project/session stores, i18n keys, Electron browser APIs, and mobile/Capacitor paths. MCP and plugin configuration are owned by the Oh My Pi agent process; the GUI must not mirror OpenChamber MCP/plugin stores or compete with `MCPManager`, plugin root/cache clearing, or extension loading in `acp-agent.ts`.

## ACP Wire Types

The agent emits the following `sessionUpdate` discriminators (`modes/acp/acp-agent.ts` + `acp-event-mapper.ts`):

| Discriminator | Purpose | Key payload fields |
| --- | --- | --- |
| `message` | Turn completion / status | `{ message: { role, content }, status }` |
| `tool_call` | Tool invocation start | `{ toolCallId, title, kind, status, rawInput?, content[]?, locations[]? }` |
| `tool_call_update` | Tool result / progress | `{ toolCallId, status, rawOutput?, content[]?, locations[]? }` |
| `plan` | Plan mode entries | `{ entries: [{ content, priority, status }] }` |
| `config_option_update` | Full config snapshot | `{ configOptions: SessionConfigOption[] }` |
| `current_mode_update` | Active mode change | `{ currentModeId: string }` |
| `available_commands_update` | Slash-command list | `{ availableCommands: AvailableCommand[] }` |
| `session_info_update` | Session metadata | `{ title: string, updatedAt: string }` |
| `usage_update` | Token / cost snapshot | `{ size, used, cost? }` |
| `agent_message_chunk` | Streaming delta (sub-message) | `{ content: TextDelta \| PromptContentBlock[]? }` |
| `agent_thought_chunk` | Thought delta | `{ content: TextDelta }` |
| `user_message_chunk` | User message chunk | `{ content }` |

`ToolCallUpdate` is the anchor type for `tool_call` and `tool_call_update` payloads:

```ts
ToolCallUpdate = {
  toolCallId: string,
  title: string,
  kind: ToolKind,           // "read"|"edit"|"delete"|"move"|"execute"|"search"|"fetch"|"think"|"other"
  status: "pending"|"in_progress"|"completed"|"failed",
  rawInput?: unknown,       // arbitrary JSON from the agent tool's input
  rawOutput?: unknown,      // arbitrary JSON from the agent tool's output
  content?: ToolCallContent[],   // structured content blocks
  locations?: ToolCallLocation[], // { path, line? }
}
```

`ToolKind` mapping: oh-my-pi tool name → ACP kind (`acp-event-mapper.ts:131-158`):

| oh-my-pi tool | ACP kind |
| --- | --- |
| `read` | `"read"` |
| `write` \| `edit` | `"edit"` |
| `delete` | `"delete"` |
| `move` | `"move"` |
| `bash` \| `shell` \| `exec` \| `eval` | `"execute"` |
| `grep` \| `glob` \| `ast_grep` | `"search"` |
| `web_search` | `"fetch"` |
| `todo` | `"think"` |
| anything else | `"other"` |

The authoritative source for wire shapes is `ACP.md` in the repo root. The tables above are the subset most relevant to reducer design; for initialize/authenticate/session-lifecycle shapes, vendor extensions (`_omp/*`), slash-command routing, and cancellation timing, refer to `ACP.md` directly.

## Permission and Tool UX

Permission requests should be first-class GUI events. The agent requests permission via `session/request_permission` and supplies the available choices through `RequestPermissionRequest.options[]` (`@agentclientprotocol/sdk`; wired in `modes/acp/acp-client-bridge.ts:114-154`). The GUI renders and labels the supplied options; it must not assume a fixed four-button set, and it must not rewrite a server-supplied `optionId`.

**Wire shape** — `RequestPermissionRequest = { sessionId, toolCall, options }` where `toolCall` is a `ToolCallUpdate` (see ACP Wire Types above for field shapes) and `options` is `Array<{ optionId, name, kind: "allow_once"|"allow_always"|"reject_once"|"reject_always" }>`. The response is `{ outcome: "cancelled" }` or `{ outcome: "selected", optionId, kind? }`. The wire does **not** carry `intent`, `risk`, or `affected_files` as separate fields — derive the user-facing intent label from `toolCall.title`, risk from GUI heuristics (default `"unknown"`), and locations from `toolCall.locations[]` plus any paths visible in `toolCall.rawInput`. The reducer's current `params.intent / params.risk / params.affectedFiles` reads (`src/acp/reducer.ts:241-252`) treat agent-local fields as if they came from the wire and must be removed.

A request should show:

- Tool name and kind from `toolCall.title` / `toolCall.kind`.
- User-facing intent — derived from `toolCall.title` (and `rawInput` if useful). It is a GUI label, not a wire field.
- Arguments summary — render `toolCall.rawInput` through the existing untrusted-content sanitizer.
- Affected files or locations — read from `toolCall.locations[]`; absence does not mean "no files affected".
- Risk label — GUI heuristic, default `"unknown"`. This is not a protocol guarantee.
- Server-supplied options — render each `options[i]` as a distinct button carrying its original `optionId`.

Tool cards should show structured summaries instead of raw JSON by default:

- `read`: path and preview.
- `edit`: diff and applied status.
- `bash`: command, output stream, exit code.
- `grep` and `glob`: query and result summary.
- `task`: subagent lifecycle.
- `web_search`: query and source list.

Raw protocol data belongs in a developer details pane.

Permission decisions must bind to the original `sessionId`, `toolCallId`, and server-supplied `optionId`. A restart, cancellation, closed session, or superseded request disables stale approval controls.

## Security Model

The GUI renders untrusted content. Assistant messages, tool output, terminal output, diffs, file previews, Markdown, HTML, browser content, stats pages, and raw ACP frames may contain hostile text. The desktop app must treat rendering and native access as separate trust domains.

Rendering rules:

- Render transcript, tool, terminal, diff, and raw-frame text as escaped text by default.
- Sanitize Markdown through an allowlist renderer. Disable arbitrary HTML unless a later decision adds a sandboxed renderer.
- Sanitize ANSI-to-HTML terminal output.
- Show raw protocol data only in an escaped developer details pane.
- Open external links in the system browser by default unless the user explicitly opens them in a sandboxed browser panel.

WebView and IPC rules:

- The main app WebView must not load arbitrary external URLs.
- Browser preview, HTML preview, and embedded stats must run in an isolated WebView or origin without Tauri IPC access to privileged commands.
- Tauri commands must use an explicit allowlist and validate workspace, session, and path ownership.
- File commands must be scoped to the selected workspace or to paths the user explicitly picked.
- Frontend code must not let rendered content call Tauri commands, mutate approval state, or influence the selected `omp` binary path.

Permission UI rules:

- The visible request and submitted decision must come from the same ACP permission request.
- A stale permission button must not submit after cancel, restart, session close, or option replacement.
- The GUI may add risk labels, but it must not hide or rewrite the server-supplied option identity.

## Process Model

Use one `omp acp` child per workspace container. In the prototype, a workspace container means one selected workspace tab inside one app window.

This keeps cwd-sensitive project settings, capabilities, MCP config, context files, and plugin discovery scoped. It also makes crash recovery simpler than a global child serving all workspaces.

Lifecycle rules:

- Do not use one child per session. ACP already supports multiple sessions inside one server, and per-session child processes add startup cost and complicate resume/fork flows.
- Do not share a child across app windows in the prototype.
- Inactive workspace containers keep their child running until the user closes the workspace tab or the app exits.
- Closing a workspace tab cancels active turns, closes local PTYs, closes ACP sessions when possible, then kills the child after a timeout.
- If the child crashes, keep visible transcript state read-only, mark the backend error, and let the user restart and reload or resume sessions.
- Opening the same cwd in multiple containers is allowed only if the UI makes the duplication visible. A later version may merge duplicate workspace containers.

## Packaging Strategy

Use `../palangent-feature-timesheet` as the Tauri packaging reference. Its useful patterns are `src-tauri/tauri.conf.json`, `src-tauri/src/lib.rs`, `src-tauri/capabilities/default.json`, `src-tauri/entitlements.plist`, `scripts/build.sh`, `scripts/version.sh`, and `BUILD.md`.

### Prototype

Require an existing `omp` on PATH or let the user choose an `omp` binary path. Show the detected version on startup. In debug builds, do not use a bundled Tauri sidecar; the Rust backend still launches the selected external `omp acp` child so acceptance criteria exercise the real protocol path.

### Product Build

Bundle the compiled `omp` binary as a Tauri sidecar. This avoids PATH issues and version mismatch, but it adds signing, notarization, update, and per-platform build work.

Adopt these Palangent packaging lessons:

- Use a single build script as the release source of truth, like `scripts/build.sh`.
- Keep version sync scripted across `package.json`, `src-tauri/tauri.conf.json`, and `src-tauri/Cargo.toml`, like `scripts/version.sh`.
- Add a Rust toolchain preflight check before Tauri dev/build. Require Rust from `rustup`, not Homebrew, because Windows cross-compilation target discovery can fail under Homebrew Rust.
- Store sidecar child handles in Rust state and kill them on app exit. Palangent stores a `CommandChild` in managed state and kills it during `RunEvent::Exit`.
- For Windows cross-compilation from macOS, use `x86_64-pc-windows-gnu`, require `mingw-w64`, set `CARGO_TARGET_X86_64_PC_WINDOWS_GNU_LINKER`, and expect exe-only output with `--no-bundle`. MSI/NSIS installers require building on Windows.
- Do not register Windows `.cmd` launchers as Tauri `externalBin`; Tauri expects real executables. If Oh My Pi ships helper scripts on Windows, distribute them as resources and invoke them through a real bundled executable.
- For macOS, sign nested binaries inside Resources after Tauri copies them, then re-sign the app bundle, notarize, staple, and recreate the DMG. Nested Node/Bun-style runtimes may need entitlements for JIT and unsigned executable memory.
- Keep bundled resources out of `Contents/MacOS` when they contain symlinks or package-manager artifacts; Resources is safer for signing.
- Run `omp --smoke-test` from inside the packaged app bundle after sidecar copy/signing to verify the compiled binary, worker-host entry contract, stats sync worker, and tiny-model subprocess still work.

## Stats Dashboard Integration

The existing `/stats` command is not implemented through `rpc-ui`. It is a builtin slash command that calls `@oh-my-pi/omp-stats`, syncs session files, starts a local Bun HTTP server, and opens `http://localhost:<port>`.

The desktop GUI should not use `rpc-ui` just to show stats. Prototype scope excludes a full stats dashboard. A later milestone can integrate stats in one of three ways:

1. Start the existing stats server and embed its local URL in a WebView panel.
2. Start the stats server and open it externally, matching current `/stats` behavior.
3. Reuse the stats package's data layer through a dedicated desktop API if the GUI needs a native stats page.

The first product integration should prefer option 1 because it reuses the existing dashboard without coupling the main agent protocol to RPC. Embedded stats must run in an isolated WebView without Tauri IPC access. The desktop backend owns the stats server lifecycle and stops it on app exit unless it intentionally attaches to an already running `/stats` server.

Do not embed Bun source directly in the desktop app for product distribution.

## Risks and Mitigations

### ACP Coverage Gaps

ACP may not expose every TUI or RPC feature. Keep the prototype scoped to ACP-covered features. Promote missing product features to ACP capabilities or Oh My Pi vendor extensions.

### State Reconstruction

ACP event reduction is the first implementation risk. Build the reducer before broad UI work, using recorded ACP fixtures that cover session bootstrap, message streaming, thinking updates, tool-call argument/progress/result phases, permission requests, cancellation, config-option updates, duplicate frames, late updates after cancellation, and child restart. Keep raw frame logging for debugging. UI components should consume normalized reducer output rather than raw ACP frames.

### Terminal Behavior

Interactive terminal behavior is a cross-platform risk scoped by `docs/superpowers/specs/2026-07-04-editor-and-terminal.md`. The prototype uses a local Tauri PTY backend (`portable-pty`) and xterm.js. Terminal output bypasses the GUI reducer; only terminal lifecycle/status enters `GuiState`. Workspace close and app exit must kill PTY children through Rust-owned cleanup.

### Sidecar Packaging

Tauri sidecar packaging and signing may be hard. Prototype with an existing `omp`; bundle only after the GUI contract is proven.

### Auth and First Run

ACP advertises existing local credentials and terminal auth. The prototype delegates provider setup to existing terminal auth; native provider setup can come later.

The first-run screen gates entry into the shell until the GUI has located a compatible `omp` binary or the user selects one manually. It has three states, matching `prototype/first-run.html`:

- **Found**: show the detected `omp` version, binary path, and ACP protocol version. The primary action opens a workspace. Each workspace starts its own `omp acp` child process.
- **Missing**: show the PATH locations searched, an Install instructions action, and a Choose binary action.
- **Incompatible protocol**: stop the handshake before authentication, create no session, show the GUI-supported ACP version, the agent-returned ACP version, the detected `omp` version/path, and a Choose different binary action.

Opening a workspace from first run and opening a workspace from the shell must use the same workspace-start helper. Protocol mismatch must put the workspace into `incompatible_protocol` and must not call authenticate or session creation.

## Implementation Sequence

Phase 1 is the ACP reducer and fixture harness, not the full UI shell.

1. Record representative ACP frame fixtures from real `omp acp` runs and controlled permission/tool scenarios.
2. Build a deterministic, idempotent reducer that converts ACP responses, session updates, local UI actions, and child process events into GUI state.
3. Cover protocol version negotiation, bootstrap ordering, config option updates, assistant streaming, thinking updates, tool-call arguments/progress/results, permission requests, stale approvals, cancellation, duplicate frames, unknown sessions, and child restart.
4. Only then bind the reducer output to visual components.

## Acceptance Criteria

The prototype succeeds when:

1. The app starts and locates `omp`.
2. The backend launches the selected external or bundled `omp acp`.
3. The GUI sends its supported ACP `protocolVersion` during initialize and proceeds only when the agent returns a supported version.
4. The GUI initializes and authenticates through ACP after version compatibility is confirmed.
5. **Opening a workspace does not auto-create a session.** After init + authenticate, `openWorkspaceFlow` only refreshes the historical session list via `refreshSessionsForWorkspace`. The user must explicitly click `+` (calls `createSessionInWorkspace`) or click a historical session row (calls `session/load` + `session/resume` via `resumeSessionInWorkspace`). This matches the TUI, which also does not auto-create on workspace entry.
6. The user sends a prompt.
7. Assistant output streams into the transcript.
8. A fixture-backed or deterministic tool card renders start arguments, an in-progress update when emitted, and a final completed or failed result.
9. A deterministic permission request renders server-supplied options, and selecting approve or reject sends the matching `optionId` for the original `sessionId` and `toolCallId`.
10. Stale permission controls are disabled after cancel, restart, session close, or option replacement.
11. The user can cancel an active turn.
12. The GUI can close or restart the ACP child without corrupting the visible session state.
13. Untrusted transcript, tool, terminal, diff, raw-frame, Markdown, HTML preview, browser preview, and stats content cannot call privileged Tauri commands.
14. The user can open, edit, save, and conflict-check a workspace file through the editor panel when the editor-terminal addendum is in scope.
15. The user can open a terminal tab, run a command, hide/show the dock without killing the PTY, and close the tab without orphan processes when the editor-terminal addendum is in scope.
16. `terminal_output` bypasses the reducer; terminal lifecycle/status remains test-covered.

## ACP Wire Reference Annex

The GUI treats ACP as the product boundary; the corresponding wire-level shapes (initialize handshake, every `session_update` discriminator with field set, config option rules, `session/request_permission` and its response, extMethod `_omp/*` surface, CLI flags) are enumerated in **`ACP.md` at the repo root**. `ACP.md` is the field-by-field source of truth; this spec only describes contract behavior.

For every sessionUpdate discriminator and its field set, see ACP Wire Types above (line 350). The current GUI reducer handles tool_call, tool_call_update, config_option_update, and the message/thought chunk variants. The remaining discriminators — plan, current_mode_update, available_commands_update, session_info_update, usage_update, message — are dropped to diagnostics today.


Config options are emitted by the agent as a **full snapshot** (not a delta), and the agent rejects boolean values (`ACP.md` §6). The composer must read the current session's `configOptions` snapshot on every `config_option_update` instead of trying to apply partial deltas.
Wire shapes referenced inline in this spec — `ToolCallUpdate`, `SessionUpdate`, `RequestPermissionRequest`, `SessionConfigOption`, `SessionModeState`, `InitializeResponse`, `AuthMethod`, `ClientCapabilities` — come from `@agentclientprotocol/sdk@0.25.0`. The agent's actual server implementation lives under `packages/coding-agent/src/modes/acp/`; if the SDK or that folder is updated, refresh `ACP.md` and update any in-spec shape sketches that copied an earlier field set.

## Open Decisions

- Frontend framework: React by default for OpenChamber reuse; another framework requires accepting lower reuse.
- First supported platform: macOS-only prototype or cross-platform from the start.
- Prototype agent discovery: PATH lookup, manual binary picker, or both.
- Exact ACP fixture test harness.
- ~~Terminal architecture~~: Resolved — see `docs/superpowers/specs/2026-07-04-editor-and-terminal.md` (Tauri local PTY backend).
- ACP frame delivery from Rust to frontend: Tauri events, command polling, or another streaming bridge.

## Locked Decisions

- Build a better session and tool visualization shell.
- Use ACP as the prototype product boundary.
- Keep RPC out of the prototype's primary path.
- Keep the agent backend in Bun/TypeScript.
- Use Tauri/Rust for process, transport, and native integration.
- Do not chase TUI parity in the first version.
- **Visual style**: IDE-like dark shell, following OpenChamber's warm OKLCH dark theme (golden sand primary). Resolved by HTML prototype.
- **Right sidebar tabs**: `git` and `files` only; `context` tab excluded from the prototype. Resolved by HTML prototype.
- **Mode/model/thinking placement**: in the composer bar, not the header toolbar. Resolved by HTML prototype.
- **Send/Stop button**: a single dual-state button in the composer (Send when idle, Stop when streaming), not a separate toolbar Stop button. Resolved by HTML prototype.
- **Left sidebar structure**: workspace → sessions collapsible tree with hover toolbar (New Session + popup Rename/Close Project). Resolved by HTML prototype.
- **Application icon**: `pi-white.icns` (π logo). Resolved by Dr. Lin.
- **Editor panel**: CodeMirror 6 multi-tab editor with explicit save and revision-aware conflict detection. See `docs/superpowers/specs/2026-07-04-editor-and-terminal.md`.
- **Terminal panel**: xterm.js multi-tab terminal backed by Rust PTY (`portable-pty`). Terminal output bypasses the GUI reducer. See `docs/superpowers/specs/2026-07-04-editor-and-terminal.md`.
