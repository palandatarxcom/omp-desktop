# Rust PTY Integration Tests + RunEvent::Exit Hook

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close the Rust PTY lifecycle gaps: add whitebox PTY integration tests, register `AppState`, and force-kill all local terminal PTY children when the Tauri app exits.

**Scope boundary:** This plan covers Rust-only work: PTY cleanup behavior, PTY tests, `AppState` registration, and `RunEvent::Exit` cleanup. Session capability gating belongs to `docs/superpowers/plans/2026-07-04-session-list-chat-whitebox-fixes.md`.

**Architecture:** `TerminalRegistry` remains the sole owner of terminal session cleanup. `lib.rs` only registers managed state and calls a small exit helper. Cleanup follows the OpenChamber pattern: best-effort process-group kill first on Unix, direct PTY child kill second, `wait()` to reap the direct child, continue cleaning remaining sessions even when one cleanup path fails, then remove registry entries.

**Tech Stack:** Rust 2024, Tauri 2.11.5, `portable-pty = "0.8"`, `tokio::sync::Mutex`, direct Unix process-group signaling through `libc = "0.2"`.

**Repository rule:** Do not commit unless Dr. Lin explicitly asks.

---

## Source contracts verified during planning

- `src-tauri/src/terminal.rs` owns `TerminalRegistry`, `TerminalSession`, `spawn_pty`, `input`, `resize`, `close`, and `close_workspace`.
- `TerminalSession.child` is `Arc<std::sync::Mutex<Box<dyn portable_pty::Child + Send>>>`.
- `portable_pty::Child` exposes `process_id`, `kill`, `wait`, and `try_wait`.
- `src-tauri/src/state.rs` defines `AppState { workspaces: Mutex<...>, terminals: Mutex<TerminalRegistry> }`.
- `src-tauri/src/lib.rs` currently has `#[cfg_attr(mobile, tauri::mobile_entry_point)]` directly above `pub fn run()`. Any edit that inserts a helper before `run` must keep this attribute attached to `run`, not to the helper.
- `src-tauri/src/lib.rs` imports `state::AppState` but never calls `.manage(...)`; Tauri commands that require `State<'_, AppState>` fail when the state is absent.
- Tauri `Builder::run(context)` uses an empty `RunEvent` callback. To observe `RunEvent::Exit`, build the app first and call `app.run(|app_handle, event| ...)`.
- OpenChamber's terminal runtime first kills Unix process groups, then kills the PTY process itself, ignores per-session cleanup errors, deletes session entries, and continues shutdown.

---

## File structure

### Modify

```text
src-tauri/Cargo.toml          # add libc runtime dependency
src-tauri/src/terminal.rs     # add cleanup helpers, close_all, and PTY tests
src-tauri/src/lib.rs          # register AppState and handle RunEvent::Exit
```

### No new files

All tests remain in existing Rust modules.

---

## Task 1: Add Unix process-group cleanup and registry-wide close

**Files:**

- Modify: `src-tauri/Cargo.toml`
- Modify: `src-tauri/src/terminal.rs`

### Rationale

Current cleanup calls `child.kill()` and `child.wait()` on the direct PTY child only. That is insufficient for real terminal sessions because the shell may spawn long-lived descendants such as dev servers. Cleanup must first target the Unix process group and then fall back to the PTY child handle.

### Steps

- [ ] **Step 1: Add `libc` dependency**

Edit `src-tauri/Cargo.toml`. In `[dependencies]`, add:

```toml
libc = "0.2"
```

Do not add `tempfile`; tests use `std::env::temp_dir()` and direct Unix process checks.

- [ ] **Step 2: Add terminal kill mode and process-group helper**

Edit `src-tauri/src/terminal.rs`. Near the terminal constants, add:

```rust
#[derive(Debug, Clone, Copy)]
enum TerminalKillMode {
	Term,
	Kill,
}

impl TerminalKillMode {
	#[cfg(unix)]
	fn unix_signal(self) -> libc::c_int {
		match self {
			Self::Term => libc::SIGTERM,
			Self::Kill => libc::SIGKILL,
		}
	}
}

#[cfg(unix)]
fn kill_process_group_best_effort(pid: u32, mode: TerminalKillMode) {
	if pid == 0 {
		return;
	}

	let group = -(pid as libc::pid_t);
	unsafe {
		let _ = libc::kill(group, mode.unix_signal());
	}
}

#[cfg(not(unix))]
fn kill_process_group_best_effort(_pid: u32, _mode: TerminalKillMode) {}
```

This is best-effort. Some PTY backends may not make the child PID a process-group leader. Direct child kill remains the fallback.

- [ ] **Step 3: Add shared child cleanup helper**

Add below `kill_process_group_best_effort`:

```rust
fn kill_terminal_child_best_effort(
	child: &Arc<std::sync::Mutex<Box<dyn portable_pty::Child + Send>>>,
	mode: TerminalKillMode,
) {
	let Ok(mut guard) = child.lock() else {
		return;
	};

	if let Some(pid) = guard.process_id() {
		kill_process_group_best_effort(pid, mode);
	}

	let _ = guard.kill();
	let _ = guard.wait();
}
```

The helper ignores kill and wait errors because shutdown must continue cleaning other sessions.

- [ ] **Step 4: Reuse the helper in `TerminalRegistry::close`**

Replace the direct `child.lock()`, `guard.kill()`, and `guard.wait()` block in `close` with:

```rust
kill_terminal_child_best_effort(&session.child, TerminalKillMode::Term);
```

Keep the existing removal behavior.

- [ ] **Step 5: Reuse the helper in `TerminalRegistry::close_workspace`**

Replace the direct kill loop in `close_workspace` with:

```rust
for (_, session) in tabs {
	kill_terminal_child_best_effort(&session.child, TerminalKillMode::Term);
}
```

- [ ] **Step 6: Add `snapshot_workspace_ids` and `close_all`**

Inside `impl TerminalRegistry`, after `close_workspace`, add:

```rust
/// Return a snapshot of all workspace IDs that currently have terminal sessions.
pub fn snapshot_workspace_ids(&self) -> Vec<String> {
	self.map.keys().cloned().collect()
}

/// Close every registered terminal session in every workspace.
/// Used by the RunEvent::Exit callback. Each workspace is closed independently;
/// a cleanup failure in one child does not prevent attempts for the rest.
pub fn close_all(&mut self) {
	let workspaces = self.snapshot_workspace_ids();
	for workspace_id in workspaces {
		let Some(tabs) = self.map.remove(&workspace_id) else {
			continue;
		};
		for (_, session) in tabs {
			kill_terminal_child_best_effort(&session.child, TerminalKillMode::Kill);
		}
	}
}
```

`close_all` force-kills because app exit is terminal shutdown, not a user-requested graceful tab close.

- [ ] **Step 7: Verify Task 1 compile surface**

Run:

```bash
cd src-tauri && cargo test terminal::tests::validate_size_rejects_pathological_dimensions
```

Expected: the test passes and `libc` resolves.

Checkpoint note:

```text
Checkpoint Task 1: close, close_workspace, and close_all share process-group/direct-child best-effort cleanup; close_all force-kills all registered sessions.
```

---

## Task 2: Replace terminal tests with PTY lifecycle coverage

**Files:**

- Modify: `src-tauri/src/terminal.rs`

### Rationale

Spec §8.3 requires PTY spawn, input, resize, output, and close lifecycle coverage. Whitebox rules also require testing the exit hook's cleanup side effect through `TerminalRegistry::close_all`. Tests must not hang: blocking PTY reads run in a reader thread while the test thread enforces a timeout.

### Steps

- [ ] **Step 1: Replace the existing test module**

Replace the entire `#[cfg(test)] mod tests { ... }` block in `src-tauri/src/terminal.rs` with:

```rust
#[cfg(test)]
mod tests {
	use super::*;
	use std::sync::mpsc;
	use std::time::{Duration, Instant};

	#[test]
	fn validate_size_rejects_pathological_dimensions() {
		assert!(validate_size(1, 24).is_err());
		assert!(validate_size(80, 1).is_err());
		assert!(validate_size(501, 24).is_err());
		assert!(validate_size(80, 201).is_err());
		assert!(validate_size(80, 24).is_ok());
	}

	#[cfg(unix)]
	#[test]
	fn resolve_shell_finds_unix_shell() {
		assert!(resolve_shell(Some("/bin/sh")).unwrap().is_file());
	}

	#[cfg(unix)]
	fn spawn_test_session(
		workspace_id: &str,
		tab_id: &str,
		argv: &[&str],
	) -> (TerminalSession, Box<dyn std::io::Read + Send>) {
		let pty_system = native_pty_system();
		let pair = pty_system
			.openpty(PtySize { rows: 24, cols: 80, pixel_width: 0, pixel_height: 0 })
			.expect("openpty");
		let mut command = CommandBuilder::new(argv[0]);
		command.args(&argv[1..]);
		command.cwd(std::env::temp_dir());
		build_env(&mut command);
		let child = pair.slave.spawn_command(command).expect("spawn");
		let writer = pair.master.take_writer().expect("take_writer");
		let reader = pair.master.try_clone_reader().expect("try_clone_reader");
		let session = TerminalSession {
			workspace_id: workspace_id.to_string(),
			tab_id: tab_id.to_string(),
			master: Arc::new(std::sync::Mutex::new(pair.master)),
			writer: Arc::new(Mutex::new(writer)),
			child: Arc::new(std::sync::Mutex::new(child)),
			cols: 80,
			rows: 24,
			cwd: std::env::temp_dir(),
		};
		(session, reader)
	}

	#[cfg(unix)]
	fn read_until_contains(
		reader: Box<dyn std::io::Read + Send>,
		needle: &str,
		deadline_ms: u64,
	) -> String {
		let (tx, rx) = mpsc::channel::<String>();
		let needle_thread = needle.to_string();
		let needle_main = needle_thread.clone();
		std::thread::spawn(move || {
			let mut reader = reader;
			let mut buf = vec![0u8; 4096];
			let mut out = String::new();
			loop {
				match reader.read(&mut buf) {
					Ok(0) => break,
					Ok(n) => {
						out.push_str(&String::from_utf8_lossy(&buf[..n]));
						if tx.send(out.clone()).is_err() {
							break;
						}
						if out.contains(&needle_thread) {
							break;
						}
					}
					Err(_) => break,
				}
			}
		});

		let deadline = Duration::from_millis(deadline_ms);
		let start = Instant::now();
		let mut latest = String::new();
		while start.elapsed() < deadline {
			let remaining = deadline.saturating_sub(start.elapsed());
			match rx.recv_timeout(remaining.min(Duration::from_millis(50))) {
				Ok(value) => {
					latest = value;
					if latest.contains(&needle_main) {
						return latest;
					}
				}
				Err(mpsc::RecvTimeoutError::Timeout) => continue,
				Err(mpsc::RecvTimeoutError::Disconnected) => break,
			}
		}
		latest
	}

	#[cfg(unix)]
	fn process_exists(pid: u32) -> bool {
		unsafe { libc::kill(pid as libc::pid_t, 0) == 0 }
	}

	#[cfg(unix)]
	fn wait_until_process_exits(pid: u32, deadline_ms: u64) -> bool {
		let deadline = Duration::from_millis(deadline_ms);
		let start = Instant::now();
		while start.elapsed() < deadline {
			if !process_exists(pid) {
				return true;
			}
			std::thread::sleep(Duration::from_millis(50));
		}
		!process_exists(pid)
	}

	#[cfg(unix)]
	fn parse_child_pid(output: &str) -> u32 {
		let marker = "child:";
		let start = output.find(marker).expect("child pid marker") + marker.len();
		let tail = &output[start..];
		let digits: String = tail.chars().take_while(|ch| ch.is_ascii_digit()).collect();
		digits.parse::<u32>().expect("child pid")
	}

	#[cfg(unix)]
	#[test]
	fn spawn_emits_initial_output() {
		let (session, reader) = spawn_test_session("w1", "spawn", &["/bin/sh", "-c", "echo hello && exit"]);
		let output = read_until_contains(reader, "hello", 2000);
		let _ = session.child.lock().unwrap().wait();
		assert!(output.contains("hello"), "expected output to contain 'hello', got: {output}");
	}

	#[cfg(unix)]
	#[tokio::test]
	async fn input_roundtrip() {
		let (session, reader) = spawn_test_session("w2", "input", &["/bin/cat"]);
		let mut registry = TerminalRegistry::default();
		registry.insert(session);
		registry.input("w2", "input", "roundtrip-marker\n").await.expect("input");
		let output = read_until_contains(reader, "roundtrip-marker", 2000);
		registry.close("w2", "input").expect("close");
		assert!(output.contains("roundtrip-marker"), "expected echoed input, got: {output}");
	}

	#[cfg(unix)]
	#[test]
	fn resize_updates_pty_size() {
		let (session, _reader) = spawn_test_session("w3", "resize", &["/bin/cat"]);
		let mut registry = TerminalRegistry::default();
		registry.insert(session);
		registry.resize("w3", "resize", 120, 40).expect("resize");
		let session = registry.map.get("w3").and_then(|tabs| tabs.get("resize")).expect("session");
		let master = session.master.lock().unwrap();
		let size = master.get_size().expect("get_size");
		assert_eq!(size.cols, 120);
		assert_eq!(size.rows, 40);
		drop(master);
		registry.close("w3", "resize").expect("close");
	}

	#[cfg(unix)]
	#[test]
	fn close_terminates_child_process() {
		let (session, _reader) = spawn_test_session("w4", "close", &["/bin/sleep", "60"]);
		let pid = session.child.lock().unwrap().process_id().expect("pid");
		let mut registry = TerminalRegistry::default();
		registry.insert(session);
		registry.close("w4", "close").expect("close");
		assert!(wait_until_process_exits(pid, 3000), "child pid {pid} still exists after close()");
		assert!(registry.map.get("w4").map_or(true, |tabs| !tabs.contains_key("close")));
	}

	#[cfg(unix)]
	#[test]
	fn close_workspace_is_idempotent() {
		let (s1, _r1) = spawn_test_session("w5", "t1", &["/bin/sh", "-c", "exit 0"]);
		let (s2, _r2) = spawn_test_session("w5", "t2", &["/bin/sh", "-c", "exit 0"]);
		let mut registry = TerminalRegistry::default();
		registry.insert(s1);
		registry.insert(s2);
		registry.close_workspace("w5").expect("first close_workspace");
		registry.close_workspace("w5").expect("second close_workspace");
		registry.close("w5", "t1").expect("absent close returns Ok");
		assert!(registry.map.get("w5").is_none());
	}

	#[cfg(unix)]
	#[test]
	fn close_workspace_terminates_running_children() {
		let (s1, _r1) = spawn_test_session("w6", "t1", &["/bin/sleep", "60"]);
		let (s2, _r2) = spawn_test_session("w6", "t2", &["/bin/sleep", "60"]);
		let pid1 = s1.child.lock().unwrap().process_id().expect("pid1");
		let pid2 = s2.child.lock().unwrap().process_id().expect("pid2");
		let mut registry = TerminalRegistry::default();
		registry.insert(s1);
		registry.insert(s2);
		registry.close_workspace("w6").expect("close_workspace");
		assert!(wait_until_process_exits(pid1, 3000), "child pid {pid1} still exists after close_workspace()");
		assert!(wait_until_process_exits(pid2, 3000), "child pid {pid2} still exists after close_workspace()");
		assert!(registry.map.get("w6").is_none());
	}

	#[cfg(unix)]
	#[test]
	fn close_all_drains_every_workspace() {
		let (s1, _r1) = spawn_test_session("w7", "t1", &["/bin/sleep", "60"]);
		let (s2, _r2) = spawn_test_session("w8", "t1", &["/bin/sleep", "60"]);
		let pid1 = s1.child.lock().unwrap().process_id().expect("pid1");
		let pid2 = s2.child.lock().unwrap().process_id().expect("pid2");
		let mut registry = TerminalRegistry::default();
		registry.insert(s1);
		registry.insert(s2);
		registry.close_all();
		assert!(wait_until_process_exits(pid1, 3000), "child pid {pid1} still exists after close_all()");
		assert!(wait_until_process_exits(pid2, 3000), "child pid {pid2} still exists after close_all()");
		assert!(registry.snapshot_workspace_ids().is_empty());
	}

	#[cfg(unix)]
	#[test]
	fn close_all_kills_shell_spawned_descendant() {
		let (session, reader) = spawn_test_session(
			"w9",
			"descendant",
			&["/bin/sh", "-c", "sleep 60 & echo child:$!; wait"],
		);
		let shell_pid = session.child.lock().unwrap().process_id().expect("shell pid");
		let output = read_until_contains(reader, "child:", 2000);
		let descendant_pid = parse_child_pid(&output);
		let mut registry = TerminalRegistry::default();
		registry.insert(session);
		registry.close_all();
		assert!(wait_until_process_exits(shell_pid, 3000), "shell pid {shell_pid} still exists after close_all()");
		assert!(wait_until_process_exits(descendant_pid, 3000), "descendant pid {descendant_pid} still exists after close_all()");
	}
}
```

### Design notes

- `read_until_contains` declares `let mut reader = reader;` inside the thread before calling `reader.read(...)`; without this, the snippet does not compile.
- Dropping the receiver does not interrupt a blocking `read()`. The reader thread exits after PTY data, EOF, or read error. Each test closes or waits for its child before returning.
- `process_exists` uses `libc::kill(pid, 0)` because `libc` is already a production dependency for process-group cleanup.
- `close_all_kills_shell_spawned_descendant` verifies the OpenChamber-derived requirement: killing only the direct shell process is not enough.

- [ ] **Step 2: Verify terminal tests**

Run:

```bash
cd src-tauri && cargo test terminal::tests
```

Expected on Darwin/Linux: 10 terminal tests pass.

Checkpoint note:

```text
Checkpoint Task 2: terminal tests cover spawn output, input, resize, close, close_workspace, close_all, and shell-spawned descendant cleanup without blocking read loops.
```

---

## Task 3: Register AppState and hook RunEvent::Exit

**Files:**

- Modify: `src-tauri/src/lib.rs`

### Rationale

Tauri commands use `State<'_, AppState>`, but `AppState` is not registered. The app also uses `Builder::run(context)`, which cannot receive `RunEvent::Exit`. Register state and switch to `build(context)?.run(callback)`.

### Steps

- [ ] **Step 1: Replace `src-tauri/src/lib.rs` run block without moving the mobile attribute**

Replace the current block beginning at:

```rust
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
```

through the closing brace of `run()` with:

```rust
fn cleanup_terminals_on_exit(app_state: &state::AppState) -> bool {
	for _ in 0..20 {
		if let Ok(mut registry) = app_state.terminals.try_lock() {
			registry.close_all();
			return true;
		}
		std::thread::sleep(std::time::Duration::from_millis(25));
	}
	eprintln!(
		"omp-desktop: failed to acquire terminal registry lock on exit; PTY children may be orphaned"
	);
	false
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
	let app = tauri::Builder::default()
		.manage(state::AppState::default())
		.invoke_handler(tauri::generate_handler![
			commands::locate_omp,
			commands::start_workspace,
			commands::stop_workspace,
			commands::restart_workspace,
			commands::list_workspace_files,
			commands::read_workspace_file,
			commands::write_workspace_file,
			commands::terminal_create,
			commands::terminal_input,
			commands::terminal_resize,
			commands::terminal_close,
			commands::acp_request,
			commands::acp_respond,
		])
		.build(tauri::generate_context!())
		.expect("error while building Oh My Pi Desktop");

	app.run(|app_handle, event| {
		if let tauri::RunEvent::Exit = event {
			if let Some(app_state) = app_handle.try_state::<state::AppState>() {
				cleanup_terminals_on_exit(&app_state);
			}
		}
	});
}
```

The `#[cfg_attr(mobile, tauri::mobile_entry_point)]` attribute must remain attached to `run`, not to `cleanup_terminals_on_exit`.

- [ ] **Step 2: Replace the unused import**

At the top of `src-tauri/src/lib.rs`, replace:

```rust
use state::AppState;
```

with:

```rust
use tauri::Manager;
```

`Manager` provides `try_state` on `AppHandle`.

- [ ] **Step 3: Add a helper-level unit test**

Append to `src-tauri/src/lib.rs`:

```rust
#[cfg(test)]
mod tests {
	#[test]
	fn cleanup_terminals_on_exit_returns_true_when_registry_lock_is_available() {
		let state = crate::state::AppState::default();
		assert!(super::cleanup_terminals_on_exit(&state));
	}
}
```

The actual child-kill side effects are covered by `terminal::tests::close_all_drains_every_workspace` and `terminal::tests::close_all_kills_shell_spawned_descendant`.

- [ ] **Step 4: Verify Task 3**

Run:

```bash
cd src-tauri && cargo test lib::tests terminal::tests::close_all_drains_every_workspace terminal::tests::close_all_kills_shell_spawned_descendant
cd src-tauri && cargo build
```

Expected: all named tests pass and build has 0 errors.

Checkpoint note:

```text
Checkpoint Task 3: AppState is managed, RunEvent::Exit calls cleanup_terminals_on_exit, the mobile entrypoint attribute still decorates run, and close_all side effects are covered by PTY tests.
```

---

## Task 4: Final verification

- [ ] **Step 1: Run terminal tests**

```bash
cd src-tauri && cargo test terminal::tests
```

Expected on Darwin/Linux: 10 terminal tests pass.

- [ ] **Step 2: Run full Rust suite**

```bash
cd src-tauri && cargo test
```

Expected: all Rust tests pass.

- [ ] **Step 3: Build the Tauri crate**

```bash
cd src-tauri && cargo build
```

Expected: 0 errors.

- [ ] **Step 4: Confirm source invariants**

Read the changed files and confirm:

```text
src-tauri/Cargo.toml          contains libc = "0.2" in [dependencies]
src-tauri/src/terminal.rs     contains TerminalKillMode
src-tauri/src/terminal.rs     contains kill_process_group_best_effort
src-tauri/src/terminal.rs     contains kill_terminal_child_best_effort
src-tauri/src/terminal.rs     close, close_workspace, and close_all use kill_terminal_child_best_effort
src-tauri/src/lib.rs          contains .manage(state::AppState::default())
src-tauri/src/lib.rs          cleanup_terminals_on_exit exists before run
src-tauri/src/lib.rs          #[cfg_attr(mobile, tauri::mobile_entry_point)] decorates pub fn run
```

Checkpoint note:

```text
Final checkpoint: terminal PTY lifecycle tests pass, full Rust suite passes, Tauri crate builds, process-group cleanup helpers are present, AppState is managed, and RunEvent::Exit calls tested close_all cleanup.
```

---

## Out of scope

- Frontend terminal UI work.
- Session capability gating.
- Git panel implementation.
- Broad Rust warning cleanup outside files touched by this plan.

---

## Self-review checklist

- Blocking read loop risk: addressed with reader thread and bounded receiver timeout.
- Compile risk in `reader.read`: addressed with `let mut reader = reader`.
- Zombie risk: every test either waits for self-exiting children or calls registry cleanup.
- Shell descendant risk: addressed with process-group best-effort kill and descendant cleanup test.
- Exit hook side-effect risk: addressed through `TerminalRegistry::close_all` tests.
- `try_lock` skip risk: reduced with bounded retry and stderr warning.
- Mobile entrypoint risk: attribute explicitly remains on `run`.
- Dependency hygiene: `libc` is used by production code and tests; `tempfile` is not added.
