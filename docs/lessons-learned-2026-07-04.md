# Lessons Learned — 2026-07-04 Implementation Review

**Date**: 2026-07-04
**Context**: Code review of editor/terminal panels (Plan 1) and ACP session wiring (Plan 2), after executing both plans end-to-end.
**Status**: Active — these lessons apply to all future agent work on this repo.

---

## Summary

After executing two implementation plans (editor/terminal panels + ACP session wiring), a detailed code review against the design specs found two blocking bugs and several spec deviations. The root causes trace back to a few recurring failure patterns. This document captures the lessons so future agents avoid repeating them.

---

## Lesson 1: "It compiles / tests pass" is not "it works"

### What happened

- **B1 (PTY resize)**: `TerminalRegistry::resize()` updated `session.cols` and `session.rows` fields but never called `master.resize(PtySize)` on the actual PTY. All 83 frontend tests and 13 Rust tests passed. But the terminal was functionally broken — shell programs (vim, htop, less) would never learn the real window size.
- **B2 (terminal_exit)**: The exit watcher thread was a no-op (`let _ = (exit_app, ...)`). When a user types `exit` in the terminal, the child exits, the reader hits EOF, but no `terminal_exit` event was ever emitted. The tab stayed "running" forever.

### Root cause

The unit tests covered **state field updates** (`session.cols == cols`) but not **side effects** (`master.resize()` was actually called). Tests verified the reducer's bookkeeping, not the real-world behavior the spec demanded.

### Lesson

> Always verify the spec's behavioral contract, not just the data contract. A test asserting `state.cols === 80` proves the field was set; it does not prove the PTY received the resize signal. For side-effectful code (IPC calls, PTY operations, event emissions), test that the side effect occurs, not just that the state mutation succeeds.

---

## Lesson 2: Spec → Code traceability must be checked for every contract

### What happened

The design spec (`2026-07-04-editor-and-terminal.md` §5.7) explicitly states:

> Container resizes → FitAddon measures → terminal_resize updates PTY size.

The implementation only updated Rust struct fields. Nobody traced the spec sentence "updates PTY size" to verify the actual PTY `master.resize()` call existed.

### Root cause

Implementation followed the plan's pseudocode literally, but the plan's pseudocode itself was incomplete — it described the data flow but omitted the actual PTY API call. The plan was treated as the source of truth instead of the spec.

### Lesson

> The spec is the source of truth; the plan is a derivative. When the plan says "resize updates PTY size," verify that "PTY size" means the kernel-level PTY, not just a Rust struct field. Trace every spec contract sentence to a concrete API call. If the plan's pseudocode doesn't show the actual API call, that's a gap to fill, not a signal to skip.

---

## Lesson 3: Dead code and placeholder threads must be caught in review

### What happened

The exit watcher thread (lines 210-217 of `terminal.rs`) was a no-op with a multi-line comment explaining why it couldn't work. The comment was detailed and sounded reasonable. But the code did nothing. It shipped because:

1. It compiled.
2. No test exercised terminal exit.
3. The comment made it look intentional.

### Root cause

Comments explaining why code does nothing are worse than no code at all. They create the illusion of implemented behavior.

### Lesson

> A thread that does nothing is dead code. A comment that says "v1 emits terminal_output until EOF then stops" is a spec violation disguised as a design decision. In review, any `std::thread::spawn` body that only contains `let _ = (...)` must be flagged as unimplemented. Replace the placeholder with the real behavior or remove the thread entirely and document the gap in the spec.

---

## Lesson 4: Stale closures in async handlers

### What happened (R3)

`EditorPanel.handleSave` captured `buffer.content` from the render closure. If the user types during the async save, `markSaved` writes the stale pre-save content, potentially overwriting the user's latest edits.

### Root cause

React component closures capture values at render time. Async operations that read from the closure get stale data if state changes between render and await resolution.

### Lesson

> In async event handlers that mutate state, read the latest value from the source of truth (runtime context, ref, or store getter) at the point of mutation, not from the render closure. Never pass `buffer.content` (closure-captured) into `markSaved` after an `await` — read `runtime.getBuffer(workspaceId, path)?.content` instead.

---

## Lesson 5: Reducer `readOnly` logic must match session lifecycle semantics

### What happened

`registerSession` set `readOnly: true` when `workspace.backendStatus === "stopped"`. But `workspace_registered` initializes `backendStatus` to `"stopped"`, so every new session was read-only. Tests caught this only because old tests used `session_created` (which routed through `registerSession`).

### Root cause

The `readOnly` check conflated "workspace backend is stopped" (a transient state during bootstrap) with "session should be read-only" (a permanent degradation after crash/restart). New sessions should always start writable.

### Lesson

> State derivation rules must distinguish transient states from permanent degradation. `backendStatus === "stopped"` is the initial state of every workspace, not an error condition. Only apply `readOnly` for `source: "load"/"resume"` sessions when the backend is actually crashed, or after an explicit `child_restarted` action.

---

## Lesson 6: Review yourself with the same skepticism you'd apply to a stranger's PR

### What happened

During the initial implementation, I marked Task 8 (end-to-end verification) as complete after `bun test` and `cargo test` passed. I did not run the manual smoke test (Task 10, Step 5) because it required `bun run dev:app` and a real `omp` binary. The PTY resize bug and missing terminal_exit event would have been caught by the manual smoke test.

### Root cause

I treated "all automated tests pass" as "the feature works." The automated tests covered the reducer and IPC contract, but not the actual PTY behavior.

### Lesson

> Automated tests verify what they test. Manual smoke tests verify what the spec requires. When a plan includes manual verification steps, they are not optional even if automated tests pass. The gap between "tests green" and "feature works" is exactly where blocking bugs hide.

---

## Action Items for Future Agents

1. **Before marking a task complete**: trace every spec contract sentence to a concrete code path. "Updates PTY size" → `master.resize()` call exists.
2. **For side-effectful code**: test the side effect (PTY call, event emission), not just the state mutation.
3. **For async handlers in React**: read latest values from runtime/refs at mutation point, not from render closures.
4. **Dead code with explanatory comments**: treat as unimplemented. Flag in review. Remove or implement.
5. **Manual smoke tests in plans**: run them. Do not skip even if automated tests pass.
6. **`readOnly` and derived state**: distinguish transient lifecycle states from permanent degradation.
