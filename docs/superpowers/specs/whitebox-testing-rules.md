# Whitebox Testing Rules

**Date**: 2026-07-04
**Status**: Active — applies to all agents working on this repo
**Purpose**: Systematic rules for whitebox review and testing of `omp-desktop` implementations. Future agents must use these rules when reviewing, verifying, or claiming completion.

---

## 1. What Whitebox Review Means Here

Whitebox review verifies that the **internal implementation** fulfills the **spec's behavioral contracts** end to end. It complements unit tests by checking side effects, runtime wiring, object lifecycles, security boundaries, framework hooks, resource cleanup, and forbidden paths.

The review target is not "does a narrowed test pass?" The target is:

```text
spec contract
  -> reachable command/event path
  -> registered state and authorized capability
  -> observable side effect
  -> forbidden path absent
  -> lifecycle cleanup complete
  -> named tests and acceptance criteria covered
```

---

## 2. Mandatory Review Categories

For any feature implementation, the reviewer must check every category below. If any category has no evidence, it is a finding.

### 2.1 Spec → Code Traceability

For every behavioral contract sentence in the spec, trace it to a concrete code path:

| Spec says | Verify |
|-----------|--------|
| "terminal_resize updates PTY size" | `master.resize(PtySize)` call exists in `resize()` |
| "terminal_exit event emitted on exit" | Reader thread or child watcher emits the event |
| "closing a dirty tab prompts" | Prompt path runs before `editor_tab_closed` removes the tab |
| "completion finalizes all streaming messages" | `prompt_completed` maps over all messages, not just last |
| "messages merge by messageId" | `upsertMessageChunk` finds by id, not by array tail |

**Rule**: If a spec sentence describes behavior, there must be executable code that implements it. A plan's pseudocode, a comment, or a helper that is never called is a gap, not an implementation.

### 2.2 Contract Word Scan

Before reading code, scan the spec for high-risk contract words and convert them into checks:

| Word | Review implication |
|------|--------------------|
| `all`, `every` | Test multiple instances, not one |
| `only` | Verify exclusivity and rejected alternatives |
| `never`, `must not` | Search for forbidden paths |
| `before`, `after` | Verify ordering |
| `stale` | Test old objects/events cannot act |
| `bounded` | Verify explicit timeout, cap, or retry limit |
| `no orphan` | Verify OS/runtime resource absence |
| `bypasses` | Verify data does not enter the forbidden layer |
| `source of truth` | Verify there is not a second writer/store |

**Rule**: High-risk contract words create mandatory review checks, even when the spec does not name a test.

### 2.3 Side-Effect Verification

State field tests are necessary but not sufficient for side-effectful code. Prefer real observable effects over mocked call counts when the effect is cheap and deterministic.

| Code | Strong evidence | Weak evidence |
|------|-----------------|---------------|
| PTY resize | `master.get_size()` reports new size | Mock `resize()` call count |
| Event routing | Consumer receives event and forbidden state excludes bulk payload | Producer `emit()` called |
| IPC dispatch | Adapter receives exact command name and args | Wrapper function exists |
| File write | File bytes and revision change on disk | Write function called |
| Child kill | OS pid/process tree no longer exists after bounded wait | `child.kill()` called |

**Rule**: If the function performs I/O, process control, eventing, or native access, add evidence that the external effect occurred. Mock call assertions are acceptable only when the real effect is too expensive, flaky, or unsafe to observe.

### 2.4 Runtime Command Reachability

For every frontend IPC method or Tauri command introduced by a feature, verify the full runtime command path:

| Link | Verify |
|------|--------|
| Frontend wrapper | `src/tauri/ipc.ts` invokes the exact snake_case command name |
| Rust handler | `src-tauri/src/lib.rs` includes the command in `generate_handler![]` |
| Managed state | Every `State<'_, T>` parameter has `.manage(T::default())` or equivalent in `Builder` setup |
| Capability ACL | `src-tauri/capabilities/default.json` grants the command only to intended windows/webviews |
| Runtime smoke | At least one test or manual check exercises the real invoke path when feasible |

**Rule**: IPC tests that mock `invoke()` are necessary but not sufficient. A command is incomplete until it is registered, authorized, and supplied with managed state.

### 2.5 Framework Lifecycle Hook Traceability

For lifecycle requirements implemented through framework callbacks, trace into the framework entry point, not only into helper functions.

| Requirement | Verify |
|-------------|--------|
| App exit cleanup | `Builder::build(context)?.run(|app_handle, event| ...)` observes `RunEvent::Exit` |
| Window close cleanup | Correct `WindowEvent` hook, not confused with `RunEvent` |
| Mobile entrypoint | `#[cfg_attr(mobile, tauri::mobile_entry_point)]` remains attached to `run()` |
| Cleanup helper | Hook calls a side-effectful helper that is separately testable |

**Rule**: A cleanup helper that is never wired into the framework lifecycle is dead code. A framework lifecycle requirement is not satisfied until the actual callback path reaches the helper.

### 2.6 Event Pipeline Contract

For every event-based feature, verify the full producer-to-consumer path:

| Link | Verify |
|------|--------|
| Producer | Emits the exact event channel/name and payload shape |
| Type boundary | Rust and TypeScript casing match, for example `workspaceId`, not `workspace_id` |
| Bridge | Runtime stream events bypass the reducer when required |
| Consumer | Component/runtime subscribes to the same event name |
| Cleanup | Subscriptions are removed on unmount/dispose |

**Rule**: Testing only the producer or only the consumer is insufficient. Event features require evidence across the bridge boundary.

### 2.7 Object Lifecycle Completeness

Verify that objects needed for later operations are retained:

| Pattern | Check |
|---------|-------|
| `pair.master` used for writer/reader | Is `master` stored for later `resize()` calls? |
| `child` handle | Is it stored for later `kill()`/`wait()` calls? |
| PTY reader | Is it moved to a thread/task that actually reads? |
| `EditorView` | Is it destroyed on tab close? |
| xterm `Terminal` | Is it disposed on tab close? |
| Runtime subscription | Is it unsubscribed on unmount? |

**Rule**: Any object created during initialization that the spec requires for later operations must be stored in the session/context, not discarded after initial use.

### 2.8 Process Tree Cleanup

When a feature spawns shells, PTYs, process supervisors, or commands that may spawn descendants, verify cleanup at the process-tree level.

| Requirement | Verify |
|-------------|--------|
| Close tab | Direct PTY shell process exits and is reaped |
| Close workspace | Every workspace PTY session is drained and reaped |
| App exit | All workspaces are drained through the exit hook |
| Descendant cleanup | A shell-spawned descendant, for example `sleep`, is killed after close/exit |
| Best-effort shutdown | One child cleanup failure does not prevent cleanup of later children |

**Rule**: `child.kill()` + `child.wait()` only proves direct child cleanup. Shell/PTY features must prove descendant cleanup, usually through process-group signaling on Unix.

### 2.9 Best-Effort Shutdown Semantics

Shutdown cleanup paths must be bounded, exhaustive, and non-panicking:

| Requirement | Verify |
|-------------|--------|
| Bounded wait | Retry/timeout has an upper bound |
| Exhaustive cleanup | Loops continue after per-child cleanup errors |
| No panic on exit | Errors are logged or ignored intentionally |
| Lock contention | `try_lock()` failure has bounded retry and diagnostic |
| Registry drain | Sessions are removed before reaping when possible |

**Rule**: Shutdown cleanup must prefer "clean up as much as possible" over "fail fast." One bad child must not orphan all later children.

### 2.10 Dead Code and Placeholder Detection

Flag immediately:

- `std::thread::spawn` bodies that only contain `let _ = (...)`
- `useEffect` with empty cleanup or no effect body
- Functions exported but never called by production code
- Helpers written for lifecycle cleanup but not wired into framework callbacks
- Comments that explain why code does nothing
- `// TODO` or `// FIXME` in shipped code

**Rule**: Placeholder code with explanatory comments is worse than missing code — it creates the illusion of implemented behavior. Either implement it or remove it and document the gap in the spec.

Comments that claim a concurrency, lifecycle, or security property must be verified against executable control flow. Treat incorrect safety comments as findings, not explanations.

### 2.11 React Closure Freshness

For async event handlers in React components:

| Anti-pattern | Fix |
|--------------|-----|
| `const content = buffer.content; await save(); markSaved(content)` | Read `runtime.getBuffer()?.content` after `await` |
| `onChange` callback captures `selectedPath` from closure | Use ref or read from store at call time |
| `useCallback` factory returns new function each render | Use ref pattern, as in `XtermView` |

**Rule**: After any `await` in an event handler, re-read mutable values from their source of truth — runtime context, store, or ref — not from the render-time closure.

### 2.12 State Derivation Correctness

Derived state must match lifecycle semantics:

| State | Rule |
|-------|------|
| `readOnly` | `false` for `source: "new"` sessions, regardless of `backendStatus`. Only `true` after crash/restart or for load/resume of crashed backend. |
| `streaming` | Set to `true` on first chunk, `false` on `prompt_completed`. Never auto-finalize from chunk metadata. |
| `dirty` | `content !== savedContent`, not a separate flag that can drift. |
| `activeSessionId` after close | Falls back to next loaded session, never to a merely listed session. |

**Rule**: Derived state rules must distinguish transient lifecycle states such as initialization/bootstrap from permanent degradation such as crash/restart.

### 2.13 Concurrency and Lock Safety

For Rust code with mutexes:

| Check | Rule |
|-------|------|
| Registry lock across blocking I/O | Never hold `TerminalRegistry` mutex during `child.wait()`, `child.kill()`, `openpty`, `spawn_command`, or PTY writes. Use the split pattern: remove/extract handle under a short lock, then perform blocking work after dropping the guard. |
| `spawn_blocking` for PTY operations | Blocking syscalls such as `spawn_command`, `kill`, and `wait` must run on `spawn_blocking`, not on a tokio executor thread. |
| Lock ordering | Validate → spawn → insert for create; remove → reap for close; never spawn or reap under registry lock. |
| Awaiting methods on locked guards | Treat `guard.method(...).await` as holding the outer lock across the helper's entire async body. Clone/extract the minimal handle under lock, drop the guard, then await. |
| Duplicate close safety | `remove_session()` of an already-removed tab returns `None`; `close()` returns `Ok(())`. |

**Rule**: Trace the lock acquisition → release path, including helper bodies. If any `await` or blocking call happens while a lock guard is alive, it is a deadlock or latency risk unless explicitly justified by the spec.

### 2.14 Capability ACL and WebView Isolation

For every Tauri command added or changed, verify the capability file grants exactly the intended window/webview access:

| Command class | Verify |
|---------------|--------|
| Main app command | Granted to `main` only |
| File command | Scoped to selected workspace or user-picked path |
| Terminal command | Not granted to browser/preview/remote WebViews |
| Browser/preview WebView | No terminal or file command ACL |

**Rule**: Handler registration is not authorization. Capability files are part of the implementation and must be reviewed with command changes.

### 2.15 Negative Evidence

When the spec says `never`, `only`, `bypass`, or `must not`, review must include a search for forbidden paths:

| Contract | Search for |
|----------|------------|
| `terminal_output` bypasses reducer | Reducer action variants or state fields storing output chunks |
| `SafeHtml` is the only `dangerouslySetInnerHTML` site | `dangerouslySetInnerHTML` outside `SafeHtml` |
| Browser WebViews lack terminal ACL | Terminal permissions outside main capability |
| No PTY output in persisted state | Terminal output fields in `GuiState` or fixtures |
| Dynamic ACP config | Hard-coded fixed mode/model/thinking tuples |

**Rule**: A forbidden path is not disproven by finding the correct path. Search for the wrong path explicitly.

### 2.16 Direct OS Observability in Native Tests

Native whitebox tests should observe OS/process effects with direct APIs when available:

| Check | Prefer |
|-------|--------|
| pid exists | `libc::kill(pid, 0)` on Unix |
| file content | `std::fs::read_to_string` |
| permissions | `std::fs::metadata` |
| process tree | platform process APIs or direct signal checks |

**Rule**: Do not shell out from Rust tests to verify an OS primitive when the same primitive is available in-process.

### 2.17 Named Spec Test Manifest

When a spec names tests or acceptance checks, create a manifest mapping each named requirement to concrete test names, manual checks, or an explicit documented gap.

| Spec item | Evidence |
|-----------|----------|
| `terminal_spawn_emits_initial_output` | concrete Rust test name |
| `terminal_input_roundtrip` | concrete Rust test name |
| "manual app close leaves no orphan PTY" | process-tree cleanup test plus manual app quit check |

**Rule**: A green test suite is not proof of coverage. The reviewer must check that every named spec test and acceptance criterion has matching evidence.

---

## 3. Edge Case Checklists

Use these as project-specific starting points. They are not exhaustive; the spec remains the source of truth.

### 3.1 Editor tabs

- [ ] Open existing tab: no reorder, just selects
- [ ] Close selected tab: falls back to next
- [ ] Close last tab: `selectedPath = null`, `openPaths = []`
- [ ] Close non-selected tab: selection unchanged
- [ ] Close dirty tab: markers cleared only for that path
- [ ] Panel toggle: preserves tabs and selection
- [ ] Tab cap: evicts least-recently-used clean tab, never silently drops dirty tabs
- [ ] Save conflict: unsaved buffer remains intact

### 3.2 Terminal frontend state

- [ ] Add tab: opens panel, sets active
- [ ] Add duplicate tabId: idempotent, just selects
- [ ] Close active tab: falls back to next
- [ ] Exit status: tab remains visible with exit code
- [ ] Panel toggle: preserves tabs and runtime session
- [ ] Close panel: closes/kills tabs only when spec says close, not hide
- [ ] Runtime output: goes to xterm/runtime queue, not `GuiState`
- [ ] xterm instance: disposes subscriptions, resize observer, input disposable, and terminal on unmount

### 3.3 Terminal backend validation

- [ ] `terminal_create` rejects unknown workspace
- [ ] `terminal_create` rejects duplicate `tabId`
- [ ] `terminal_create` rejects `cwd` outside workspace
- [ ] `terminal_create` rejects missing/non-file shell
- [ ] `terminal_create` enforces 8-tab workspace cap
- [ ] `terminal_create` rejects cols/rows outside bounds
- [ ] `terminal_input` rejects unknown/closed tab
- [ ] `terminal_input` rejects payloads above 64 KiB
- [ ] `terminal_resize` rejects unknown/closed tab
- [ ] `terminal_resize` applies PTY side effect, not only stored cols/rows
- [ ] Environment hardening removes `BASH_ENV`, `ENV`, and `BASH_XTRACEFD`

### 3.4 Terminal process lifecycle

- [ ] Close tab kills and reaps direct PTY child
- [ ] Close tab kills shell-spawned descendants, not only shell pid
- [ ] Close workspace kills PTYs across all tabs in that workspace
- [ ] App exit kills PTYs across all workspaces
- [ ] One failed child cleanup does not abort cleanup of remaining sessions
- [ ] Cleanup is bounded and cannot hang app exit indefinitely
- [ ] Missing workspace/tab close requests are idempotent

### 3.5 Tauri command reachability

- [ ] Frontend IPC wrapper invokes exact command name
- [ ] Rust command is in `generate_handler![]`
- [ ] Required `State<'_, T>` is registered with `.manage(...)`
- [ ] Capability ACL grants the command to intended window/webview only
- [ ] IPC mock test covers argument shape
- [ ] Runtime smoke/manual check covers real Tauri invocation when feasible

### 3.6 Event pipeline

- [ ] Producer emits exact event channel/name
- [ ] Payload casing matches TypeScript boundary types
- [ ] Bridge routes high-volume streams outside reducer when required
- [ ] Lifecycle/status events enter reducer when required
- [ ] Runtime consumer subscribes to same event name
- [ ] Listener/subscription cleanup runs on unmount

### 3.7 Messages

- [ ] Chunk merge by `messageId`, not array position
- [ ] Thought + text merge into same message
- [ ] `user_message_chunk` creates replayed non-streaming message
- [ ] `prompt_completed` finalizes all streaming messages
- [ ] Cancelled prompt keeps cancellation boundary

### 3.8 Session lifecycle

- [ ] `session_registered` with `source: "new"`: `readOnly = false`
- [ ] `session_registered` with `source: "load"`: preserves accumulated replay
- [ ] `session_closed`: removes session, stales approvals, clears active pointer
- [ ] `sessions_listed`: stores by workspace
- [ ] Restart/crash leaves old transcript read-only until reload/resume

### 3.9 Security rendering and forbidden paths

- [ ] `dangerouslySetInnerHTML` appears only in `SafeHtml`
- [ ] Markdown is sanitized through the allowlist renderer
- [ ] ANSI/terminal/diff/raw-frame text is escaped before HTML display
- [ ] External links open through the intended safe path
- [ ] Browser/preview WebViews receive no privileged terminal/file ACL
- [ ] Tauri file commands validate workspace/path scope

---

## 4. Evidence Matrix Template

For non-trivial work, reviewers should build a compact matrix before approving:

| Spec contract | Code path | Positive evidence | Negative evidence | Remaining gap |
|---------------|-----------|-------------------|-------------------|---------------|
| Behavior sentence or acceptance criterion | Function/component/event path | Test/manual check proving correct path | Search/test proving forbidden path absent | `none` or explicit finding |

**Rule**: Do not claim completion from memory. Each spec contract must have observed evidence or a named gap.

---

## 5. How to Use These Rules

1. Extract behavioral contract sentences and high-risk contract words from the spec.
2. Build the evidence matrix for the feature under review.
3. Verify runtime command and event reachability before judging local implementation.
4. Verify side effects with observable outcomes, not only state mutations or call counts.
5. Verify lifecycle cleanup, object retention, locks, and shutdown behavior.
6. Search for forbidden paths for every `never`, `only`, `bypass`, or `must not`.
7. Match named spec tests and acceptance criteria to concrete tests/manual checks.
8. Only then mark the implementation complete.

These rules are additive. Update this file when a new failure pattern appears in code review or verification.
