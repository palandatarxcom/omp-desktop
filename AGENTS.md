# AGENTS.md - Oh My Pi Desktop Agent Guide

> This is a root-level project contract document, not a README. It coexists with CLAUDE.md's "don't create docs unless asked" rule because it is authored by Dr. Lin and defines project-specific agent constraints.

<EXTREMELY_IMPORTANT>

CRITICAL: If a skill exists for your task, you MUST use it. Do not rely on memory or confidence. Missing a relevant skill is failed work.

Rule #1: If you need an exception to any rule in this file, STOP and get explicit permission from Dr. Lin.

Rule #2: Think deeply in English. Communicate with Dr. Lin in Chinese unless he asks for another language.

Rule #3: Do not commit unless Dr. Lin explicitly asks. If committing is requested, use the required commit-message skill or command for this environment.

Rule #4: This repo is a standalone Tauri desktop GUI prototype. The Oh My Pi agent backend is external. Do not import, rewrite, or vendor the agent backend into this repo.

</EXTREMELY_IMPORTANT>

---

## Quick Navigation

Read only what the task needs. Do not front-load every document.

When starting work, use this order:

1. **This file** — hard rules, product boundary, and workflow.
2. **Architecture codemap**: `ARCHITECTURE.md` — current modules, runtime boundaries, invariants, and hardening gaps.
3. **Primary design spec**: `docs/superpowers/specs/2026-07-03-desktop-gui-design.md`.
4. **Feature addenda when in scope**:
   - Editor and terminal panels: `docs/superpowers/specs/2026-07-04-editor-and-terminal.md`.
   - Session list and ACP wiring: `docs/superpowers/specs/2026-07-04-session-list-and-agent-chat-acp-wiring.md`.
   - Browser/WebView: `docs/superpowers/specs/2026-07-03-in-app-browser-tauri-multiwebview.md`.
5. **Implementation plans when executing planned work**:
   - `docs/superpowers/plans/2026-07-03-desktop-gui.md`.
   - Feature-specific plans under `docs/superpowers/plans/`.
6. **Quality references when reviewing or verifying**:
   - `docs/lessons-learned-2026-07-04.md`.
   - `docs/superpowers/specs/whitebox-testing-rules.md`.
7. **HTML prototypes when implementing covered UI**:
   - `prototype/chat.html`
   - `prototype/permission.html`
   - `prototype/first-run.html`
   - `prototype/index.html`
   - `prototype/assets/`
8. **Reference repos, only for patterns**:
   - `../openchamber` for layout and desktop UI patterns.
   - `../palangent-feature-timesheet` for Tauri packaging patterns.

`AGENTS.md` is policy, not an implementation inventory. For current files, module ownership, command surfaces, and hardening gaps, inspect `ARCHITECTURE.md` and the repository.

---

## Project Snapshot

Oh My Pi Desktop is a standalone Tauri desktop GUI prototype for observing and controlling Oh My Pi agent sessions through ACP.

### Product Boundary

ACP is the prototype's product boundary.

The desktop app:

- Launches `omp acp` as a child process.
- Initializes and authenticates through ACP.
- Creates, loads, resumes, prompts, cancels, and closes ACP sessions.
- Renders transcript messages, tool calls, diffs, permission requests, tool command output, local terminal panels, file/editor panels, and raw diagnostic frames.
- Lets the user choose workspaces and inspect session state through a desktop shell.

The desktop app does **not**:

- Replace or port the terminal TUI.
- Rewrite the agent in Rust.
- Embed `AgentSession` directly in Tauri.
- Reuse `packages/tui` rendering components.
- Promise support for non-Oh-My-Pi ACP agents in the prototype.
- Implement full TUI parity, full plugin management, full stats dashboard, or full subagent dashboard in v1.

---

## External Backend Facts

Paths such as `packages/coding-agent/...`, `packages/tui`, `acp-agent.ts`, `acp-client-bridge.ts`, `acp-event-mapper.ts`, `acp-mode.ts`, `MCPManager`, and `@oh-my-pi/omp-stats` refer to the **external Oh My Pi agent repository**, not this `omp-desktop` repo.

Known backend facts from the design spec:

- `packages/coding-agent/src/commands/acp.ts` exposes `omp acp`.
- `acp-mode.ts` runs ACP over NDJSON stdio.
- `acp-agent.ts` owns ACP lifecycle methods and dynamic session configuration.
- `acp-client-bridge.ts` maps client file, terminal, and permission capabilities.
- `acp-event-mapper.ts` maps internal tool/session events into ACP updates.

Do not duplicate MCP, plugin, model, skill, slash-command, extension runtime, stats, or agent-session logic in this repo. The external agent backend owns those concerns.

---

## Architecture At A Glance

### Tech Stack

- Runtime/package manager: Bun.
- Frontend: React 19, Vite, TypeScript, `lucide-react`, `marked`, `dompurify`, CodeMirror 6, xterm.js.
- Desktop: Tauri 2, Rust 2024.
- Protocol: ACP JSON-RPC over stdio.
- Tauri plugins: `@tauri-apps/api`, `@tauri-apps/plugin-dialog`, `@tauri-apps/plugin-opener`.
- Tests: Bun tests for frontend logic; Rust tests for transport, path scope, file operations, and terminal lifecycle.

### Runtime Layers

1. **React frontend**
   - Owns presentation, normalized GUI state, reducers, safe rendering, layout, transcript, tool cards, diffs, permission UI, file/editor/terminal/browser panels, and user actions.
   - Does not own agent behavior.

2. **Rust Tauri backend**
   - Owns native and process concerns: locating/launching `omp acp`, child lifecycle, NDJSON framing, request/response correlation, write serialization, stdout/stderr separation, diagnostics, native dialogs, scoped Tauri commands, scoped file commands, and local PTY terminal lifecycle.
   - Does not own the GUI domain reducer.

3. **External Oh My Pi agent backend**
   - Owns model calls, sessions, tools, MCP, LSP, skills, slash commands, extension runtime, plan mode, stats sync, and persistence.

### Protocol Direction

If ACP lacks a required feature, prefer this order:

1. Add a general ACP capability.
2. Add an `x-oh-my-pi` ACP vendor extension.
3. Use RPC only for diagnostics or private Oh-My-Pi panels.

Do not make RPC the prototype's main protocol.

---

## Repository Shape

This repo is standalone. It must not depend on a parent monorepo config.

Coarse structure:

```text
omp-desktop/
├── src/                  # React frontend: acp, tauri, store, security, components
├── src-tauri/            # Tauri Rust backend: transport, commands, workspace, terminal, security
├── test/                 # Bun tests by contract area
├── docs/superpowers/     # specs and plans
├── prototype/            # visual references
└── scripts/              # build, version, rust preflight, ACP smoke test
```

This tree is illustrative, not authoritative. Use the repository and `ARCHITECTURE.md` for current files.

---

## Execution Workflow

Use these phases unless the task is truly trivial:

1. **Scope and requirements**
   - Read `ARCHITECTURE.md` to find current owners, boundaries, invariants, and hardening gaps.
   - Use required skills before acting.
   - Clarify with Dr. Lin only when repo context cannot answer.

2. **Plan or follow the plan**
   - For new multi-step work, write or update a plan before editing.
   - For existing approved implementation plans, use `subagent-driven-development` or `executing-plans` when the plan requires it.

3. **Implement from boundaries inward**
   - Transport, reducer, runtime state, and command contracts before broad UI wiring.
   - Security rendering before rendering untrusted content broadly.
   - UI components against prototypes or approved addenda, not imagination.

4. **Verify**
   - Run the narrow tests that cover the changed behavior.
   - For non-trivial changes, do not yield without evidence.
   - If a verification failure is pre-existing, document the exact command and failure.

5. **Review and cleanup**
   - Remove dead code, placeholders, and unused abstractions.
   - Update `ARCHITECTURE.md` when module ownership, runtime boundaries, command surfaces, security invariants, process lifecycle, or test ownership changes.
   - Pre-commit hook (`.husky/pre-commit`) runs a staged-files pipeline modeled on the `lint:fix → format:fix → check` flow: `biome lint --staged --write --unsafe` → `biome format --staged --write` (plus `rustfmt --edition 2024` on staged `.rs`) → `biome check --staged`. Each write step re-stages its fixes. It operates only on staged files; whole-project type-checking stays in `bun run check` / CI. Ensure affected files pass before commit.

### Worktree Rule

Before implementation work from the desktop GUI plan, create a dedicated git worktree unless Dr. Lin explicitly directs otherwise. Do not use routine git commands as validation. Do not commit unless Dr. Lin asks.

---

## Build, Test, and Run Quick Reference

Use package scripts as the entry point:

```bash
bun install
bun run dev
bun run dev:app
bun run build
bun run build:app
bun run check
bun run check:types
bun run lint
bun run fmt
bun test --parallel
bun run smoke:acp
```

Rust/Tauri implementation checks:

```bash
bun scripts/check-rust.ts
cd src-tauri && cargo test
cd src-tauri && cargo test terminal::tests
./scripts/build.sh current
```

Run the narrow command that matches your change first. Run broader suites before claiming feature completion.

---

## Source Of Truth Documents

### Primary

- Architecture: `ARCHITECTURE.md`
- Design: `docs/superpowers/specs/2026-07-03-desktop-gui-design.md`
- Plan: `docs/superpowers/plans/2026-07-03-desktop-gui.md`

### Feature Addenda

- Browser/WebView: `docs/superpowers/specs/2026-07-03-in-app-browser-tauri-multiwebview.md`
- Editor and terminal panels: `docs/superpowers/specs/2026-07-04-editor-and-terminal.md`
- Session list and ACP wiring: `docs/superpowers/specs/2026-07-04-session-list-and-agent-chat-acp-wiring.md`

### Quality and Review

- Lessons learned: `docs/lessons-learned-2026-07-04.md`
- Whitebox testing rules: `docs/superpowers/specs/whitebox-testing-rules.md`

### UI Prototypes

- `prototype/chat.html` — main shell layout, toolbar, workspace tree, chat transcript, tool cards, composer, right git panel.
- `prototype/permission.html` — permission dialog and stale-disable state.
- `prototype/first-run.html` — `omp` detection, workspace selection, incompatible-protocol errors.
- `prototype/index.html` — prototype navigation.
- `prototype/assets/` — generated icon assets.
- `prototype/pi-white.icns` — application icon source.

### External References

- `../openchamber` — layout and desktop UI patterns only.
- `../palangent-feature-timesheet` — Tauri packaging patterns only.

Never copy external app-specific state stores, runtime APIs, permissions, product logic, or broad filesystem/shell permissions wholesale.

---

## UI Implementation Rules

### Layout

Use the OpenChamber desktop layout as a visual baseline, adapted to ACP-derived Oh My Pi state.

Target shell:

- Top toolbar with workspace/session context, ACP status, context usage, usage/MCP popovers, editor toggle, terminal toggle, and sidebar toggles.
- Left sidebar as a workspace → sessions collapsible tree with hover toolbar actions. Active session highlighted. Footer shows detected `omp` version. Align with `prototype/chat.html` where that prototype covers the behavior.
- Center workbench: chat pane always visible, optional CodeMirror editor panel, optional xterm.js terminal dock backed by Rust PTY.
- Right sidebar with `git` and `files` tabs in the prototype.

Approved feature addenda supersede prototypes where explicitly stated. Editor and terminal panels follow `docs/superpowers/specs/2026-07-04-editor-and-terminal.md`. Browser work follows the browser addendum when it becomes active scope.

### Composer

The composer is the single prompt lifecycle surface:

- Prompt textarea.
- Dynamic config selects from ACP `configOptions`; never hard-code mode/model/thinking as a fixed tuple.
- Keyboard hints.
- Dual Send/Stop button. This is the sole action button; there is no separate Stop button in the toolbar.
  - **Idle state (Send):** primary gold (`--primary`), `↑` icon. Clicking or pressing Enter submits the prompt and transitions to Stop state.
  - **Streaming state (Stop):** danger red (`--status-error`), `■` icon. Clicking cancels the active turn via `session/cancel`. The prompt textarea is disabled while streaming. When the turn completes or is cancelled, the button returns to Send state.

### Permissions

Permission requests are first-class GUI events.

Rules:

- Render server-supplied options; do not assume a fixed button set.
- Bind decisions to the original `sessionId`, `toolCallId`, and `optionId`.
- Disable stale controls after restart, cancellation, session close, or option replacement.
- Risk labels may be added by GUI heuristics, but must not hide or rewrite server-supplied option identity.

### Tool Cards

Show structured summaries by default:

- `read`: path and preview.
- `edit`: diff and applied status.
- `bash`: command, output stream, exit code.
- `grep` / `glob`: query and result summary.
- `task`: subagent lifecycle.
- `web_search`: query and source list.

Raw ACP frames and raw protocol data belong in an escaped developer details panel.

---

## State, Runtime, and Reducer Rules

Build deterministic state before broad UI polish.

Reducer requirements:

- Route ACP responses and session updates by `sessionId`.
- Send unknown-session updates to diagnostics, not the active session.
- Merge tool updates by `toolCallId`; never duplicate tool cards for one tool call.
- Make replay deterministic and idempotent for recorded fixtures.
- Treat child process lifecycle events as reducer input.
- Define restart boundaries. After restart, old transcript state stays read-only until reload/resume.
- Define cancellation boundaries. Late updates after cancellation must be ignored, attached as late output, or marked explicitly; they must not silently reopen cancelled work.

Runtime state requirements:

- High-volume PTY output stays in terminal runtime queues, not `GuiState`.
- Editor file contents, saved content, revisions, loading/saving state, and conflict metadata stay in editor runtime state, not broad reducer transcript state.
- `GuiState` may store shell metadata: open tabs, selected paths, dirty markers, changed-on-disk markers, panel visibility, size, and lifecycle/status.

Configuration UI must be driven by ACP `configOptions` from session creation/load/resume/fork responses and later `config_option_update` events.

---

## Security Rules

The GUI renders hostile content. Treat rendering and native access as separate trust domains.

### Rendering

- Escape transcript, tool, diff, raw-frame, diagnostic, and non-terminal preview text by default.
- Sanitize Markdown through an allowlist renderer.
- Disable arbitrary HTML unless a later decision adds a sandboxed renderer.
- Render local PTY output through xterm.js runtime, not through `SafeHtml` or persisted GUI state.
- Escape/sanitize terminal text when copied into logs, previews, diagnostics, developer details, or any HTML-rendered surface.
- Show raw protocol data only in an escaped developer details pane.
- Open external links in the system browser by default unless the user explicitly opens them in an isolated browser panel.

### WebView and IPC

- The main app WebView must not load arbitrary external URLs.
- Browser preview, HTML preview, and embedded stats must run in an isolated WebView or origin without access to privileged app commands.
- Tauri capability files gate plugin/core permissions. Do **not** assume they gate app-defined commands registered through `invoke_handler`.
- Browser/preview WebViews must prove they cannot call app-defined commands, either by running without Tauri IPC, without the app invoke handler, or behind a verified per-window/webview command gate.
- Tauri commands must validate workspace, session, and path ownership inside the command implementation.
- File commands must be scoped to the selected workspace or to paths the user explicitly picked.
- Rendered content must never call Tauri commands, mutate approval state, or influence the selected `omp` binary path.

### Browser/WebView Addendum

For in-app browser work:

- Use Tauri `multiwebview` behind the `unstable` feature only after a pinned-minor PoC.
- Child browser webviews are attached to the main window and positioned from React host rects.
- Rust owns child webview registry and lifecycle.
- Browser webviews receive no privileged command reachability and no remote API grant.
- DOM-side Inspect capture is provisional and must pass a PoC; otherwise ship metadata-only Inspect.
- Wayland falls back to system browser.
- Mobile shows a placeholder in v1.

---

## Process Model

Use one `omp acp` child per workspace container in the prototype.

Rules:

- Do not use one child process per session.
- Do not share a child across app windows in the prototype.
- Inactive workspace containers may keep their child running until the user closes the workspace tab or exits the app.
- Closing a workspace tab cancels active turns, closes ACP sessions when possible, closes local PTY tabs for that workspace, then kills the ACP child after a timeout.
- If the child crashes, keep visible transcript state read-only, mark backend error, and let the user restart and reload or resume sessions.
- Opening the same cwd in multiple containers is allowed only if duplication is visible.

Local PTY lifecycle rules:

- Terminal tabs are local GUI affordances, not ACP sessions.
- Rust owns PTY spawn, input, resize, close, workspace cleanup, and app-exit cleanup.
- PTY cleanup must prove no shell-spawned descendants survive. Direct child death alone is not enough.
- Terminal commands must not hold registry locks across PTY reads, child waits, event emits, or blocking I/O.

---

## File Ownership Rules

Keep file ownership simple in the prototype:

- GUI editor reads and writes files inside the selected workspace or a user-picked file path.
- Agent process remains the source of truth for agent tool file access.
- Do not advertise ACP `fs.readTextFile` or `fs.writeTextFile` unless GUI buffer reconciliation exists.
- Unsaved GUI buffers are local UI state; the agent does not see them until the user saves.
- Tool diffs come from ACP tool updates. The GUI may enrich them, but must not replace agent-reported results with unrelated local diffs.

---

## Packaging Rules

Use `../palangent-feature-timesheet` as a packaging reference, not a source of permissions or product behavior.

Adopt these lessons:

- Use a single build script as release source of truth.
- Keep versions synchronized across `package.json`, `src-tauri/tauri.conf.json`, and `src-tauri/Cargo.toml`.
- Add Rust toolchain preflight. Prefer Rust from `rustup`; reject Homebrew Rust for cross-target work when needed.
- Store sidecar child handles in Rust state and kill them on app exit.
- For prototype builds, launch an existing external `omp` binary so acceptance criteria exercise the real protocol path.
- Bundle `omp` as a Tauri sidecar only after the GUI contract is proven.
- Do not copy Palangent's broad filesystem or shell permissions.

---

## Testing Principles

Test behavior, contracts, boundaries, and required side effects.

Required test themes:

- ACP protocol version negotiation.
- Reducer idempotence and deterministic replay.
- Tool-call lifecycle merging by `toolCallId`.
- Dynamic config option updates.
- Cancellation boundaries and late updates.
- Process lifecycle restart/crash/stopped behavior.
- Permission freshness and exact option identity.
- IPC command/state mapping.
- Command reachability/isolation and in-command validation.
- Path-scope validation.
- Untrusted rendering safety.
- Fixture coverage.
- Rust NDJSON framing, write serialization, stdout/stderr separation, and child lifecycle.
- Editor open/select/close state, dirty buffers, revision-aware saves, load/save races, and disk-change conflicts.
- Terminal tab lifecycle, output routing outside the reducer, resize/input handling, natural exit, process-tree cleanup, and no orphan PTYs.
- Rust PTY spawn/input/resize/close and workspace/app-exit cleanup.

Prefer behavior assertions over render-only assertions. For lifecycle, process, IPC, security, editor, and terminal work, follow `docs/superpowers/specs/whitebox-testing-rules.md`: trace spec contract → code path → observable side effect → negative path.

---

## Implementation Priorities

Follow this order unless the approved plan says otherwise:

1. Scaffold standalone project and toolchain.
2. Build ACP transport and version negotiation.
3. Build reducer and fixture tests.
4. Build security rendering utilities and tests.
5. Wire Tauri IPC and process lifecycle.
6. Implement shell layout from prototypes.
7. Implement permission UX and stale controls.
8. Implement panels: git panel, then editor and terminal panels per `docs/superpowers/specs/2026-07-04-editor-and-terminal.md`.
9. Harden editor/terminal side effects: revision-aware saves, load/save races, terminal process-tree cleanup, natural exit, and app-exit cleanup.
10. Add browser/WebView only under the browser addendum's PoC gates.
11. Package only after protocol, security, process lifecycle, and UI contracts work.

Do not start with broad visual polish before transport, reducer, security, and process contracts are stable.

---

## Common Mistakes To Avoid

- Copying OpenChamber stores that are coupled to opencode transport.
- Mirroring Oh My Pi MCP/plugin stores in the GUI.
- Hard-coding mode/model/thinking controls.
- Treating permission buttons as fixed labels instead of server-supplied options.
- Letting stale approvals submit after restart, cancel, close, or option replacement.
- Rendering Markdown, terminal copies, diff, raw frame, or diagnostic data as trusted HTML.
- Routing high-volume PTY output through `GuiState` or `SafeHtml`.
- Replacing ACP tool diffs with unrelated local GUI diffs.
- Using RPC as the default protocol because it feels easier.
- Assuming Tauri capability files gate app-defined commands registered through `invoke_handler`.
- Discarding objects needed for later operations, e.g., `pair.master` needed for terminal resize.
- Shipping placeholder threads that do nothing (`let _ = (...)`) with comments explaining the gap.
- Deleting code to fix lint warnings without checking spec requirements.
- Passing stale closure values into async handlers after `await`.
- Treating "all tests pass" as "the feature works" when tests only cover state mutations, not side effects.
- Copying Palangent's broad Tauri permissions.
- Claiming browser Inspect screenshot parity before the child-WebView capture PoC passes.

---

## Staleness Policy

`AGENTS.md` is a stable contract, not a file inventory. If current implementation facts are needed, inspect `ARCHITECTURE.md` and the repository. If this file disagrees with code or approved specs, stop and update the stale rule or ask Dr. Lin before relying on it.

**Last Updated**: 2026-07-04  
**Maintainers**: Dr. Lin & Mr. Spock
