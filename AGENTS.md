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

When starting work, read in this order:

1. **This file**: scope, architecture boundaries, hard rules, and workflow.
1b. **Architecture codemap**: `ARCHITECTURE.md` — where things live, boundaries, invariants.
2. **Primary design spec**: `docs/superpowers/specs/2026-07-03-desktop-gui-design.md`.
2b. **Editor and terminal addendum**: `docs/superpowers/specs/2026-07-04-editor-and-terminal.md`.
3. **Implementation plan**: `docs/superpowers/plans/2026-07-03-desktop-gui.md`.
4. **Browser addendum, when touching browser/WebView work**: `docs/superpowers/specs/2026-07-03-in-app-browser-tauri-multiwebview.md`.
5. **HTML prototypes, when implementing UI**:
   - `prototype/chat.html`
   - `prototype/permission.html`
   - `prototype/first-run.html`
   - `prototype/index.html`
   - `prototype/assets/`
6. **Reference repos, only for patterns**:
   - `../openchamber` for layout and desktop UI patterns.
   - `../palangent-feature-timesheet` for Tauri packaging patterns.
7. **Lessons learned**: `docs/lessons-learned-2026-07-04.md` — root cause analysis of bugs found in code review. Read before starting implementation to avoid repeating mistakes.
8. **Whitebox testing rules**: `docs/superpowers/specs/whitebox-testing-rules.md` — systematic whitebox testing methodology. Follow when reviewing or verifying implementations.

Read only what the task needs. Do not front-load every document.

---

## Project Snapshot

Oh My Pi Desktop is a Tauri desktop GUI prototype for observing and controlling Oh My Pi agent sessions through ACP.

### Product Boundary

ACP is the prototype's product boundary.

The desktop app:

- Launches `omp acp` as a child process.
- Initializes and authenticates through ACP.
- Creates, loads, resumes, prompts, cancels, and closes ACP sessions.
- Renders transcript messages, tool calls, diffs, permission requests, tool command output, local terminal panels, and raw diagnostic frames.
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

Paths such as `packages/coding-agent/...`, `packages/tui`, `acp-agent.ts`, `acp-client-bridge.ts`, `acp-event-mapper.ts`, `acp-mode.ts`, `MCPManager`, and `@oh-my-pi/omp-stats` refer to the **external oh-my-pi agent repository**, not this `omp-desktop` repo.

Known backend facts from the design spec (for the full list of files, inspect `src-tauri/src/` directly):

- `packages/coding-agent/src/commands/acp.ts` exposes `omp acp`.
- `acp-mode.ts` runs ACP over NDJSON stdio.
- `acp-agent.ts` owns ACP lifecycle methods and dynamic session configuration.
- `acp-client-bridge.ts` maps client file, terminal, and permission capabilities.
- `acp-event-mapper.ts` maps internal tool/session events into ACP updates.
- The Rust backend in `src-tauri/src/` has 9 modules: `main`, `lib`, `state`, `commands`, `transport`, `acp`, `security`, `workspace`, `errors`. See `ARCHITECTURE.md` for what each owns.

Editor and terminal architecture is defined in `docs/superpowers/specs/2026-07-04-editor-and-terminal.md`. It adds a future Rust `terminal.rs` module and `TerminalRegistry` for local PTY sessions; those are pending implementation and are not part of the current module count above.

Do not duplicate MCP, plugin, model, skill, slash-command, or agent-session logic in this repo. The agent backend owns those concerns.

---

## Architecture At A Glance

### Tech Stack

- Runtime/package manager: Bun.
- Frontend: React 19, Vite, TypeScript, `lucide-react`, `marked`, `dompurify`.
- Desktop: Tauri 2, Rust 2024.
- Protocol: ACP JSON-RPC over stdio.
- Tauri plugins: `@tauri-apps/api`, `@tauri-apps/plugin-dialog`, `@tauri-apps/plugin-opener`.
- Tests: Bun tests for frontend logic; Rust unit tests for transport, path-scope logic, and terminal lifecycle as implemented.

### Runtime Layers

1. **React frontend**
   - Owns presentation, normalized GUI state, reducers, safe rendering, layout, transcript, tool cards, diffs, permission UI, file/browser panels, and user actions.
   - Does not own agent behavior.

2. **Rust Tauri backend**
   - Owns native and process concerns: locating/launching `omp acp`, child lifecycle, NDJSON framing, request/response correlation, write serialization, stdout/stderr separation, diagnostics, native dialogs, notifications, scoped Tauri commands, and local PTY terminal lifecycle when the editor-terminal addendum is in scope.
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

## Current Project Shape

This repo is intended to be standalone. It must not depend on a parent monorepo config.
Current root structure (run `bun run check && bun test --parallel` for real status):

```text
omp-desktop/
├── AGENTS.md
├── ARCHITECTURE.md           # codemap, boundaries, invariants
├── CHANGELOG.md
├── package.json              # standalone, name "omp-desktop"
├── tsconfig.json             # self-contained, ES2024 + React JSX
├── biome.json                # standalone Biome config
├── bunfig.toml               # bun test preload (jsdom)
├── index.html                # Vite entry
├── vite.config.ts
├── prototype/                # HTML prototypes + icon source
│   ├── assets/               # generated PNG icons (from pi-white.icns)
│   └── pi-white.icns         # application icon source (π logo)
├── docs/superpowers/         # specs + plans
├── src/
│   ├── acp/                  # types, methods, reducer, session-client
│   ├── components/           # layout, chat, tools, permissions, git, onboarding, files, terminal, dev
│   ├── security/             # escape, markdown, ansi, SafeHtml
│   ├── store/                # gui-store, backend-effects, workspace-flow
│   ├── tauri/                # types, ipc (typed wrapper)
│   ├── styles/app.css
│   ├── app.tsx               # App composition
│   └── main.tsx              # React bootstrap
├── src-tauri/
│   ├── Cargo.toml            # standalone Tauri 2 crate
│   ├── tauri.conf.json
│   ├── capabilities/default.json
│   ├── entitlements.plist
│   ├── icons/                # generated from prototype/pi-white.icns
│   └── src/                  # main, lib, state, commands, transport, acp, security, workspace, errors
├── scripts/                  # check-rust, build.sh, version, smoke-acp
└── test/                     # acp, ipc, reducer, security + fixtures
```

See `ARCHITECTURE.md` for what each area owns, which boundaries matter, and the **Known Uncertainties / Pending Work** section for unfinished items (git panel data source, diff computation, and editor/terminal implementation).

---

## Execution Workflow

Use these phases unless the task is truly trivial:

1. **Scope and requirements**
   - Read `ARCHITECTURE.md` to find where things live.
   - Use required skills before acting.
   - Clarify with Dr. Lin only when repo context cannot answer.

2. **Plan or follow the plan**
   - For new multi-step work, write or update a plan before editing.
   - For the existing desktop implementation plan, use `subagent-driven-development` or `executing-plans` as required by `docs/superpowers/plans/2026-07-03-desktop-gui.md`.

3. **Implement from boundaries inward**
   - Transport and reducer contracts before broad UI wiring.
   - Security rendering before rendering untrusted content broadly.
   - UI components against prototypes, not imagination.

4. **Verify**
   - Run the narrow tests that cover the changed behavior.
   - For non-trivial changes, do not yield without evidence.
   - If a verification failure is pre-existing, document the exact command and failure.

5. **Review and cleanup**
   - Remove dead code, placeholders, and unused abstractions.
   - Update `ARCHITECTURE.md` when module boundaries or invariants change.
   - Pre-commit hook runs `lint-staged` (biome check --write on TS/TSX, rustfmt on .rs). Ensure staged files pass.

### Worktree Rule

Before implementation work from the desktop GUI plan, create a dedicated git worktree. Do not use routine git commands as validation. Do not commit unless Dr. Lin asks.

---

## Build, Test, and Run Quick Reference

Use the commands defined by this repo's `package.json` once the project is scaffolded.

Expected scripts from the implementation plan:

```bash
bun install
bun run dev
bun run dev:app
bun run build
bun run check
bun run check:types
bun run lint
bun run fmt
bun test --parallel
```

Rust/Tauri build commands must go through the repo scripts when present:

```bash
bun scripts/check-rust.ts
bun run tauri dev
./scripts/build.sh current
```

All commands are scaffolded. Run `bun run check` to verify toolchain health.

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

- Lessons learned: `docs/lessons-learned-2026-07-04.md` — root cause analysis of bugs found during code review.
- Whitebox testing rules: `docs/superpowers/specs/whitebox-testing-rules.md` — systematic testing methodology for spec traceability and side-effect verification.

### UI Prototypes

- `prototype/chat.html` — main 3-pane layout, toolbar, workspace tree, chat transcript, tool cards, composer, right git panel.
- `prototype/permission.html` — permission dialog and stale-disable state.
- `prototype/first-run.html` — `omp` detection, workspace selection, incompatible-protocol errors.
- `prototype/index.html` — prototype navigation page.
- `prototype/assets/` — generated icon assets.
- `prototype/pi-white.icns` — application icon source (π logo). Tauri icon set is generated from this; see plan Task 2 for conversion commands.

### External References

- `../openchamber` — layout and desktop UI patterns only.
- `../palangent-feature-timesheet` — Tauri packaging patterns only.

Never copy external app-specific state stores, runtime APIs, permissions, or product logic wholesale.

---

## UI Implementation Rules

### Layout

Use the OpenChamber desktop layout as a visual baseline, adapted to ACP-derived Oh My Pi state.

Target shell:

- Top toolbar with workspace/session context, ACP status, context usage, usage/MCP popovers, editor toggle, terminal toggle, and sidebar toggles.
- Left sidebar as a workspace → sessions collapsible tree with hover toolbar actions (New Session, popup menu). Active session highlighted. Footer shows detected `omp` version. Align with `prototype/chat.html` for exact behavior.
- Center workbench: chat pane (always visible) + optional editor panel (CodeMirror 6, multi-tab) + optional bottom terminal dock (xterm.js + Rust PTY). The editor and terminal panels are defined in `docs/superpowers/specs/2026-07-04-editor-and-terminal.md` — that spec is the source of truth, not the HTML prototype.
- Right sidebar with `git` and `files` tabs in the prototype.

The design spec originally discusses context/browser patterns; the current prototype right sidebar excludes a context tab. Browser work must follow the browser addendum when it becomes active scope. Editor and terminal panels follow the editor-terminal addendum.

### Composer

The composer is the single prompt lifecycle surface:

- Prompt textarea.
- Dynamic config selects from ACP `configOptions`; never hard-code mode/model/thinking as a fixed tuple.
- Keyboard hints.
- Dual Send/Stop button. This is the sole action button — there is no separate Stop button in the toolbar.
  - **Idle state (Send)**: primary gold (`--primary`), shows `↑` icon. Clicking or pressing Enter submits the prompt and transitions to Stop state.
  - **Streaming state (Stop)**: danger red (`--status-error`), shows `■` icon. Clicking cancels the active turn via `session/cancel`. The prompt textarea is disabled while streaming. When the turn completes or is cancelled, the button returns to Send state.

### Permissions

Permission requests are first-class GUI events.

Rules:

- Render server-supplied options; do not assume a fixed four-button set.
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

## State And Reducer Rules

Build deterministic state before broad UI polish.

Reducer requirements:

- Route ACP responses and session updates by `sessionId`.
- Send unknown-session updates to diagnostics, not the active session.
- Merge tool updates by `toolCallId`; never duplicate tool cards for one tool call.
- Make replay deterministic and idempotent for recorded fixtures.
- Treat child process lifecycle events as reducer input.
- Define restart boundaries. After restart, old transcript state stays read-only until reload/resume.
- Define cancellation boundaries. Late updates after cancellation must be ignored, attached as late output, or marked explicitly; they must not silently reopen cancelled work.

Configuration UI must be driven by ACP `configOptions` from session creation/load/resume/fork responses and later `config_option_update` events.

---

## Security Rules

The GUI renders hostile content. Treat rendering and native access as separate trust domains.

### Rendering

- Escape transcript, tool, terminal, diff, and raw-frame text by default.
- Sanitize Markdown through an allowlist renderer.
- Disable arbitrary HTML unless a later decision adds a sandboxed renderer.
- Sanitize ANSI-to-HTML terminal output.
- Local PTY output is rendered by xterm.js and routed outside the reducer; do not convert high-volume PTY chunks into generic `SafeHtml` or persisted GUI state. Escape/sanitize applies when terminal text is copied into logs, previews, or developer details.
- Show raw protocol data only in an escaped developer details pane.
- Open external links in the system browser by default unless the user explicitly opens them in an isolated browser panel.

### WebView and IPC

- The main app WebView must not load arbitrary external URLs.
- Browser preview, HTML preview, and embedded stats must run in an isolated WebView or origin without Tauri IPC access to privileged commands.
- Tauri commands must use explicit allowlists and validate workspace, session, and path ownership.
- File commands must be scoped to the selected workspace or to paths the user explicitly picked.
- Rendered content must never call Tauri commands, mutate approval state, or influence the selected `omp` binary path.

### Browser/WebView Addendum

For in-app browser work:

- Use Tauri `multiwebview` behind the `unstable` feature only after a pinned-minor PoC.
- Child browser webviews are attached to the main window and positioned from React host rects.
- Rust owns child webview registry and lifecycle.
- Browser webviews receive no privileged command ACL and no remote API grant.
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
- Closing a workspace tab cancels active turns, closes ACP sessions when possible, then kills the child after a timeout.
- If the child crashes, keep visible transcript state read-only, mark backend error, and let the user restart and reload or resume sessions.
- Opening the same cwd in multiple containers is allowed only if duplication is visible.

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

Test behavior, contracts, and boundaries.

Required test themes from the plan:

- ACP protocol version negotiation.
- Reducer idempotence and deterministic replay.
- Tool-call lifecycle merging by `toolCallId`.
- Dynamic config option updates.
- Cancellation boundaries and late updates.
- Process lifecycle restart/crash/stopped behavior.
- Permission freshness and exact option identity.
- IPC command/state mapping.
- Path-scope validation.
- Untrusted rendering safety.
- Fixture coverage.
- Rust NDJSON framing, write serialization, stdout/stderr separation, and child lifecycle.
- Editor open/select/close state, dirty buffers, and revision-aware save conflicts.
- Terminal tab lifecycle, output routing outside the reducer, resize/input handling, and no orphan PTYs.
- Rust PTY spawn/input/resize/close and workspace/app-exit cleanup.
- Tauri command ACL coverage for terminal commands.

Prefer behavior assertions over render-only assertions. For UI work, compare against the HTML prototypes.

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
8. Implement panels: git panel (see spec Git Tab section + `prototype/chat.html`), then editor and terminal panels per `docs/superpowers/specs/2026-07-04-editor-and-terminal.md` (CodeMirror editor, xterm.js terminal, Rust PTY backend).
9. Add browser/WebView only under the browser addendum's PoC gates.
10. Package only after protocol and UI contracts work.

Do not start with broad visual polish before transport, reducer, and security contracts are stable.

---

## Common Mistakes To Avoid

- Copying OpenChamber stores that are coupled to opencode transport.
- Mirroring Oh My Pi MCP/plugin stores in the GUI.
- Hard-coding mode/model/thinking controls.
- Treating permission buttons as fixed labels instead of server-supplied options.
- Letting stale approvals submit after restart, cancel, close, or option replacement.
- Rendering Markdown, terminal, diff, or raw frame data as trusted HTML.
- Replacing ACP tool diffs with unrelated local GUI diffs.
- Using RPC as the default protocol because it feels easier.
- Discarding objects needed for later operations (e.g., `pair.master` used for writer/reader then thrown away — resize capability silently lost).
- Shipping placeholder threads that do nothing (`let _ = (...)`) with comments explaining the gap.
- Deleting code to fix lint warnings without checking spec requirements (e.g., `clampOpenPaths` removed for unused-variable lint, losing tab cap enforcement).
- Passing stale closure values into async handlers after `await` (e.g., `buffer.content` captured at render time, not re-read after save).
- Treating "all tests pass" as "the feature works" when tests only cover state mutations, not side effects.
- Copying Palangent's broad Tauri permissions.
- Claiming browser Inspect screenshot parity before the child-WebView capture PoC passes.

---

**Last Updated**: 2026-07-04  
**Maintainers**: Dr. Lin & Mr. Spock
