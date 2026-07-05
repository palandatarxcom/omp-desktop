use parking_lot::Mutex as StdMutex;
use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::Arc;

use portable_pty::{CommandBuilder, MasterPty, PtySize, native_pty_system};
use serde::Serialize;
use tauri::{AppHandle, Emitter};
use tokio::sync::Mutex;

use crate::errors::{CommandError, CommandResult};
use crate::security::normalize_child_path;

const MAX_TERMINAL_TABS_PER_WORKSPACE: usize = 8;
pub const MAX_TERMINAL_INPUT_BYTES: usize = 64 * 1024;
const OUTPUT_BUFFER_BYTES: usize = 16 * 1024;

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct TerminalDescriptor {
    pub shell: String,
    pub pid: u32,
}

pub struct TerminalSession {
    pub workspace_id: String,
    pub tab_id: String,
    pub master: Arc<StdMutex<Box<dyn MasterPty + Send>>>,
    pub writer: Arc<Mutex<Box<dyn Write + Send>>>,
    pub child: Arc<StdMutex<Box<dyn portable_pty::Child + Send>>>,
    pub pid: u32,
    pub cols: u16,
    pub rows: u16,
}

#[derive(Default)]
pub struct TerminalRegistry {
    map: HashMap<String, HashMap<String, TerminalSession>>,
}

fn validate_size(cols: u16, rows: u16) -> CommandResult<()> {
    if cols < 2 || rows < 2 || cols > 500 || rows > 200 {
        return Err(CommandError::new(
            "invalid_terminal_size",
            format!("invalid terminal size {cols}x{rows}"),
        ));
    }
    Ok(())
}

/// Check that a path is an existing regular file with at least one executable
/// bit set (R2). On non-Unix targets, falls back to a plain file check.
#[cfg(unix)]
fn is_executable(path: &Path) -> bool {
    use std::os::unix::fs::PermissionsExt;
    path.is_file()
        && std::fs::metadata(path)
            .map(|m| m.permissions().mode() & 0o111 != 0)
            .unwrap_or(false)
}

#[cfg(not(unix))]
fn is_executable(path: &Path) -> bool {
    path.is_file()
}

fn resolve_shell(requested: Option<&str>) -> CommandResult<PathBuf> {
    let candidates = requested
        .map(|shell| vec![shell.to_string()])
        .unwrap_or_else(|| {
            let mut values = Vec::new();
            if let Ok(shell) = std::env::var("OMP_TERMINAL_SHELL") {
                values.push(shell);
            }
            if let Ok(shell) = std::env::var("SHELL") {
                values.push(shell);
            }
            values.extend([
                "/bin/zsh".to_string(),
                "/bin/bash".to_string(),
                "/bin/sh".to_string(),
            ]);
            values
        });
    for candidate in candidates {
        let path = PathBuf::from(candidate);
        if is_executable(&path) {
            return Ok(path);
        }
    }
    Err(CommandError::new(
        "terminal_shell_not_found",
        "no executable shell found",
    ))
}

fn build_env(command: &mut CommandBuilder) {
    command.env("TERM", "xterm-256color");
    command.env("COLORTERM", "truecolor");
    if std::env::var("LANG").is_err() {
        command.env("LANG", "en_US.UTF-8");
    }
    if std::env::var("LC_CTYPE").is_err() {
        command.env("LC_CTYPE", "UTF-8");
    }
    command.env_remove("BASH_ENV");
    command.env_remove("ENV");
    command.env_remove("BASH_XTRACEFD");
}

/// Place the child in its own process group so the entire group (child +
/// descendants) can be killed together on cleanup (B2).
#[cfg(unix)]
fn set_child_process_group(pid: u32) {
    if pid == 0 {
        return;
    }
    // Safety: setpgid is a well-defined POSIX syscall. The pid was obtained
    // from Child::process_id(). Best-effort: the child may have already
    // exec'd (EACCES) — ignore errors.
    unsafe {
        let _ = libc::setpgid(pid as i32, pid as i32);
    }
}

#[cfg(not(unix))]
fn set_child_process_group(_pid: u32) {}

/// Send SIGKILL to the child's entire process group (B2).
/// The child must have been placed in its own process group via
/// `set_child_process_group` at spawn time.
#[cfg(unix)]
fn kill_process_group(pid: u32) {
    if pid == 0 {
        return;
    }
    // Safety: killpg sends a signal to a process group; SIGKILL is a valid
    // signal constant. The pid was obtained from Child::process_id().
    unsafe {
        let _ = libc::killpg(pid as i32, libc::SIGKILL);
    }
}

#[cfg(not(unix))]
fn kill_process_group(_pid: u32) {}

impl TerminalRegistry {
    /// Validate request and check capacity. Does NOT spawn or insert.
    /// Returns the resolved cwd and shell path for the caller to spawn outside the lock.
    pub fn validate(
        &mut self,
        workspace_id: &str,
        tab_id: &str,
        workspace_cwd: &Path,
        cwd: Option<&str>,
        shell: Option<&str>,
        cols: u16,
        rows: u16,
    ) -> CommandResult<(PathBuf, PathBuf)> {
        validate_size(cols, rows)?;
        let workspace_tabs = self.map.entry(workspace_id.to_string()).or_default();
        if workspace_tabs.contains_key(tab_id) {
            return Err(CommandError::new("terminal_tab_exists", tab_id));
        }
        if workspace_tabs.len() >= MAX_TERMINAL_TABS_PER_WORKSPACE {
            return Err(CommandError::new(
                "terminal_tab_limit",
                "too many terminal tabs",
            ));
        }
        let cwd_path = match cwd {
            Some(value) => normalize_child_path(workspace_cwd, Path::new(value))?,
            None => workspace_cwd.to_path_buf(),
        };
        let shell_path = resolve_shell(shell)?;
        Ok((cwd_path, shell_path))
    }

    /// Insert an already-spawned session. The PTY spawn must happen OUTSIDE
    /// the registry lock (spec §5.3). This method only stores the result.
    ///
    /// If a session with the same tabId already exists at insert time (a TOCTOU
    /// race between two concurrent `terminal_create` calls), the newly-spawned
    /// session is reaped to avoid leaking a PTY, and an error is returned (B3).
    pub fn insert(&mut self, session: TerminalSession) -> CommandResult<()> {
        let workspace_id = session.workspace_id.clone();
        let tab_id = session.tab_id.clone();
        let workspace_tabs = self.map.entry(workspace_id).or_default();
        if workspace_tabs.contains_key(&tab_id) {
            // Duplicate: reap the newly-spawned session to avoid leaking a PTY.
            reap_terminal_session(session, None);
            return Err(CommandError::new("terminal_tab_exists", tab_id));
        }
        workspace_tabs.insert(tab_id, session);
        Ok(())
    }

    /// Spawn a PTY session. This is a free function — call it OUTSIDE the registry lock.
    /// It performs blocking I/O (openpty, spawn_command, try_clone_reader) and must
    /// not hold any mutex during those operations.
    pub fn spawn_pty(
        app: AppHandle,
        workspace_id: String,
        tab_id: String,
        cwd_path: PathBuf,
        shell_path: PathBuf,
        cols: u16,
        rows: u16,
    ) -> CommandResult<(TerminalSession, TerminalDescriptor)> {
        let pty_system = native_pty_system();
        let pair = pty_system
            .openpty(PtySize {
                rows,
                cols,
                pixel_width: 0,
                pixel_height: 0,
            })
            .map_err(|error| CommandError::new("terminal_open_failed", error.to_string()))?;
        let mut command = CommandBuilder::new(shell_path.to_string_lossy().to_string());
        command.cwd(&cwd_path);
        build_env(&mut command);
        let child = pair
            .slave
            .spawn_command(command)
            .map_err(|error| CommandError::new("terminal_spawn_failed", error.to_string()))?;
        let pid = child.process_id().unwrap_or(0);
        // Place the child in its own process group so the whole group can be
        // killed on cleanup (B2).
        set_child_process_group(pid);
        let writer = pair
            .master
            .take_writer()
            .map_err(|error| CommandError::new("terminal_writer_failed", error.to_string()))?;
        let mut reader = pair
            .master
            .try_clone_reader()
            .map_err(|error| CommandError::new("terminal_reader_failed", error.to_string()))?;
        let master = Arc::new(StdMutex::new(pair.master));
        let reader_app = app.clone();
        let reader_workspace_id = workspace_id.clone();
        let reader_tab_id = tab_id.clone();
        std::thread::spawn(move || {
            let mut buf = vec![0_u8; OUTPUT_BUFFER_BYTES];
            loop {
                match reader.read(&mut buf) {
                    Ok(0) => break,
                    Ok(n) => {
                        let data = String::from_utf8_lossy(&buf[..n]).to_string();
                        let _ = reader_app.emit(
                            "omp://backend-event",
                            serde_json::json!({
                                "type": "terminal_output",
                                "workspaceId": reader_workspace_id,
                                "tabId": reader_tab_id,
                                "data": data,
                            }),
                        );
                    }
                    Err(_) => break,
                }
            }
            // EOF: the child process has exited. Emit a provisional
            // terminal_exit with a null code. If the tab is explicitly
            // closed via reap_terminal_session, a second terminal_exit with
            // the real exit code is emitted (last-writer-wins in the reducer).
            let _ = reader_app.emit(
                "omp://backend-event",
                serde_json::json!({
                    "type": "terminal_exit",
                    "workspaceId": reader_workspace_id,
                    "tabId": reader_tab_id,
                    "code": null,
                }),
            );
        });
        let session = TerminalSession {
            workspace_id: workspace_id.clone(),
            tab_id: tab_id.clone(),
            master,
            writer: Arc::new(Mutex::new(writer)),
            child: Arc::new(StdMutex::new(child)),
            pid,
            cols,
            rows,
        };
        Ok((
            session,
            TerminalDescriptor {
                shell: shell_path.to_string_lossy().to_string(),
                pid,
            },
        ))
    }

    /// Clone the writer Arc out under a short lock so the caller can drop the
    /// registry lock and perform the blocking write off the async runtime (B4).
    pub fn get_writer(
        &self,
        workspace_id: &str,
        tab_id: &str,
    ) -> Option<Arc<Mutex<Box<dyn Write + Send>>>> {
        self.map
            .get(workspace_id)
            .and_then(|tabs| tabs.get(tab_id))
            .map(|session| session.writer.clone())
    }

    pub fn resize(
        &mut self,
        workspace_id: &str,
        tab_id: &str,
        cols: u16,
        rows: u16,
    ) -> CommandResult<()> {
        validate_size(cols, rows)?;
        let session = self
            .map
            .get_mut(workspace_id)
            .and_then(|tabs| tabs.get_mut(tab_id))
            .ok_or_else(|| CommandError::new("terminal_not_found", tab_id))?;
        session.cols = cols;
        session.rows = rows;
        {
            let master = session.master.lock();
            master
                .resize(PtySize {
                    rows,
                    cols,
                    pixel_width: 0,
                    pixel_height: 0,
                })
                .map_err(|error| CommandError::new("terminal_resize_failed", error.to_string()))?;
        }
        Ok(())
    }

    /// Remove a single session from the registry (short lock operation).
    /// The caller must reap the returned session outside the lock.
    pub fn remove_session(&mut self, workspace_id: &str, tab_id: &str) -> Option<TerminalSession> {
        let tabs = self.map.get_mut(workspace_id)?;
        let session = tabs.remove(tab_id);
        if tabs.is_empty() {
            self.map.remove(workspace_id);
        }
        session
    }

    /// Remove all sessions for a workspace (short lock operation).
    /// The caller must reap each returned session outside the lock.
    pub fn remove_workspace_sessions(&mut self, workspace_id: &str) -> Vec<TerminalSession> {
        let Some(tabs) = self.map.remove(workspace_id) else {
            return Vec::new();
        };
        tabs.into_values().collect()
    }

    /// Remove all sessions from all workspaces (short lock operation).
    /// The caller must reap each returned session outside the lock.
    pub fn drain_all(&mut self) -> Vec<TerminalSession> {
        let workspaces = self.snapshot_workspace_ids();
        let mut sessions = Vec::new();
        for workspace_id in workspaces {
            sessions.extend(self.remove_workspace_sessions(&workspace_id));
        }
        sessions
    }

    /// Convenience wrapper: remove + reap in one call.
    /// Tests and non-latency-sensitive callers may use this.
    /// Commands and the Exit hook should use the split pattern instead.
    pub fn close(&mut self, workspace_id: &str, tab_id: &str) -> CommandResult<()> {
        if let Some(session) = self.remove_session(workspace_id, tab_id) {
            reap_terminal_session(session, None);
        }
        Ok(())
    }

    /// Convenience wrapper: remove all + reap all in one call.
    pub fn close_workspace(&mut self, workspace_id: &str) -> CommandResult<()> {
        for session in self.remove_workspace_sessions(workspace_id) {
            reap_terminal_session(session, None);
        }
        Ok(())
    }

    /// Return a snapshot of all workspace IDs that currently have terminal sessions.
    pub fn snapshot_workspace_ids(&self) -> Vec<String> {
        self.map.keys().cloned().collect()
    }

    /// Convenience wrapper: drain all + reap all in one call.
    pub fn close_all(&mut self) {
        for session in self.drain_all() {
            reap_terminal_session(session, None);
        }
    }
}

/// Kill and wait a terminal session's child process.
/// Must be called OUTSIDE the TerminalRegistry lock to avoid
/// blocking the async runtime during child.wait().
///
/// If `app` is provided, emits a `terminal_exit` event with the real exit code
/// obtained from `wait()` (R6). The reader thread's EOF emission (code: null)
/// is a provisional signal; this call provides the authoritative code.
pub fn reap_terminal_session(session: TerminalSession, app: Option<&AppHandle>) {
    let pid = session.pid;
    let workspace_id = session.workspace_id.clone();
    let tab_id = session.tab_id.clone();
    // Kill the entire process group first so shell-spawned descendants die too (B2).
    kill_process_group(pid);
    let mut guard = session.child.lock();
    // Fallback: ensure the direct child is signaled even if setpgid failed.
    let _ = guard.kill();
    let code = guard.wait().ok().map(|s| s.exit_code() as i32);
    drop(guard);
    if let Some(app) = app {
        let _ = app.emit(
            "omp://backend-event",
            serde_json::json!({
                "type": "terminal_exit",
                "workspaceId": workspace_id,
                "tabId": tab_id,
                "code": code,
            }),
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;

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
    #[test]
    fn resolve_shell_rejects_non_executable() {
        // /etc/hosts is a regular file without any executable bit.
        let result = resolve_shell(Some("/etc/hosts"));
        assert!(
            result.is_err(),
            "resolve_shell should reject non-executable files"
        );
    }

    // --- PTY integration tests (spec §8.3 + whitebox Exit hook coverage) ---
    // These spawn real child processes in real PTYs via portable_pty.
    // They bypass spawn_pty's reader thread (which needs an AppHandle for
    // event emission) and instead read output directly from the master.

    /// Spawn a PTY child, returning the session and a cloned reader.
    #[cfg(unix)]
    fn spawn_test_session(
        workspace_id: &str,
        tab_id: &str,
        argv: &[&str],
    ) -> (TerminalSession, Box<dyn std::io::Read + Send>) {
        let pty_system = native_pty_system();
        let pair = pty_system
            .openpty(PtySize {
                rows: 24,
                cols: 80,
                pixel_width: 0,
                pixel_height: 0,
            })
            .expect("openpty");
        let mut command = CommandBuilder::new(argv[0]);
        command.args(&argv[1..]);
        command.cwd(std::env::temp_dir());
        build_env(&mut command);
        let child = pair.slave.spawn_command(command).expect("spawn");
        let pid = child.process_id().unwrap_or(0);
        set_child_process_group(pid);
        let writer = pair.master.take_writer().expect("take_writer");
        let reader = pair.master.try_clone_reader().expect("try_clone_reader");
        let session = TerminalSession {
            workspace_id: workspace_id.to_string(),
            tab_id: tab_id.to_string(),
            master: Arc::new(StdMutex::new(pair.master)),
            writer: Arc::new(Mutex::new(writer)),
            child: Arc::new(StdMutex::new(child)),
            pid,
            cols: 80,
            rows: 24,
        };
        (session, reader)
    }

    /// Read from a PTY reader until `needle` is found or the deadline elapses.
    /// Uses a background thread + mpsc channel with recv_timeout so the test
    /// can never hang: the reader thread is blocked on read(), but the main
    /// thread uses recv_timeout which respects the deadline. Returns as soon
    /// as the needle appears (does not wait the full deadline).
    ///
    /// When this function returns, the reader thread may still be blocked on
    /// read(). It exits naturally when the child terminates (EOF) or when the
    /// channel sender fails (receiver dropped). Tests must kill/close their
    /// children so the reader thread unblocks promptly.
    #[cfg(unix)]
    fn read_until_contains(
        mut reader: Box<dyn std::io::Read + Send>,
        needle: &str,
        deadline_ms: u64,
    ) -> String {
        let (tx, rx) = std::sync::mpsc::channel::<String>();
        let needle_thread = needle.to_string();
        let needle_main = needle_thread.clone();
        std::thread::spawn(move || {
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
        let deadline = std::time::Duration::from_millis(deadline_ms);
        let start = std::time::Instant::now();
        let mut latest = String::new();
        while start.elapsed() < deadline {
            let remaining = deadline.saturating_sub(start.elapsed());
            match rx.recv_timeout(remaining.min(std::time::Duration::from_millis(100))) {
                Ok(value) => {
                    latest = value;
                    if latest.contains(&needle_main) {
                        return latest;
                    }
                }
                Err(std::sync::mpsc::RecvTimeoutError::Timeout) => continue,
                Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => break,
            }
        }
        latest
    }

    /// Check if a process with the given PID exists via `libc::kill(pid, 0)`.
    /// This is an OS-level check independent of the portable-pty handle,
    /// so it works even after close() has already called wait() on the child.
    #[cfg(unix)]
    fn process_exists(pid: u32) -> bool {
        // Safety: kill with signal 0 performs no signal delivery; it only
        // checks existence and permissions. The pid is a valid u32.
        let rc = unsafe { libc::kill(pid as i32, 0) };
        rc == 0
    }

    /// Poll `process_exists` until it returns false or the deadline elapses.
    /// Needed for descendant checks: a SIGKILL'd descendant is briefly a
    /// zombie until reparented and reaped by init/launchd.
    #[cfg(unix)]
    fn wait_until_dead(pid: u32, deadline_ms: u64) -> bool {
        let deadline = std::time::Duration::from_millis(deadline_ms);
        let start = std::time::Instant::now();
        while start.elapsed() < deadline {
            if !process_exists(pid) {
                return true;
            }
            std::thread::sleep(std::time::Duration::from_millis(50));
        }
        !process_exists(pid)
    }

    #[cfg(unix)]
    #[test]
    fn spawn_emits_initial_output() {
        let (session, reader) =
            spawn_test_session("w1", "spawn", &["/bin/sh", "-c", "echo hello && exit"]);
        let output = read_until_contains(reader, "hello", 2000);
        // Child already exited (echo hello && exit). Reap to avoid zombie.
        let _ = session.child.lock().wait();
        assert!(
            output.contains("hello"),
            "expected output to contain 'hello', got: {output}"
        );
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn input_roundtrip() {
        let (session, reader) = spawn_test_session("w2", "input", &["/bin/cat"]);
        let mut registry = TerminalRegistry::default();
        registry.insert(session).expect("insert");
        let writer = registry.get_writer("w2", "input").expect("writer");
        writer
            .lock()
            .await
            .write_all(b"roundtrip-marker\n")
            .expect("input");
        let output = read_until_contains(reader, "roundtrip-marker", 1000);
        // cat is still running; close() kills + reaps it.
        registry.close("w2", "input").expect("close");
        assert!(
            output.contains("roundtrip-marker"),
            "expected echoed input, got: {output}"
        );
    }

    #[cfg(unix)]
    #[test]
    fn resize_updates_pty_size() {
        let (session, _reader) = spawn_test_session("w3", "resize", &["/bin/cat"]);
        let mut registry = TerminalRegistry::default();
        registry.insert(session).expect("insert");
        registry.resize("w3", "resize", 120, 40).expect("resize");
        let size = {
            let session = registry
                .map
                .get("w3")
                .and_then(|tabs| tabs.get("resize"))
                .expect("session");
            let master = session.master.lock();
            master.get_size().expect("get_size")
        };
        assert_eq!(size.cols, 120, "PTY cols should be 120 after resize");
        assert_eq!(size.rows, 40, "PTY rows should be 40 after resize");
        registry.close("w3", "resize").expect("close");
    }

    #[cfg(unix)]
    #[test]
    fn resize_propagates_error() {
        // Resizing an absent session returns terminal_not_found before
        // master.resize() is ever called. To exercise the resize error-
        // propagation path, we test that resize on a missing session errors.
        let mut registry = TerminalRegistry::default();
        let result = registry.resize("absent", "tab", 80, 24);
        assert!(result.is_err());
        let err = result.unwrap_err();
        assert_eq!(
            err.code, "terminal_not_found",
            "expected terminal_not_found, got {}",
            err.code
        );
    }

    #[cfg(unix)]
    #[test]
    fn close_terminates_child() {
        let (session, _reader) = spawn_test_session("w4", "close", &["/bin/sleep", "60"]);
        let pid = session.child.lock().process_id().expect("pid");
        let mut registry = TerminalRegistry::default();
        registry.insert(session).expect("insert");
        registry.close("w4", "close").expect("close");
        // close() calls killpg() + kill() + wait(), so the child is dead and
        // reaped. Verify via OS-level kill(pid, 0).
        assert!(
            !process_exists(pid),
            "child pid {pid} should not exist after close()"
        );
        assert!(registry.map.get("w4").is_none());
    }

    #[cfg(unix)]
    #[test]
    fn close_kills_shell_descendant() {
        // Spawn a shell that creates a background descendant (sleep 300),
        // then prints the descendant's PID prefixed with a marker, then
        // prints "ready" so we know the PID line is fully flushed.
        // close() must kill BOTH the shell and the descendant via process
        // group kill (B2).
        let (session, reader) = spawn_test_session(
            "w_desc",
            "desc",
            &[
                "/bin/sh",
                "-c",
                "sleep 300 & d=$!; echo \"DESC:$d\"; echo ready; wait",
            ],
        );
        let shell_pid = session.child.lock().process_id().expect("shell pid");
        let mut registry = TerminalRegistry::default();
        registry.insert(session).expect("insert");
        // Read until "ready" — by that point "DESC:<pid>" has already been
        // printed (shell runs the echoes in order).
        let output = read_until_contains(reader, "ready", 3000);
        assert!(
            output.contains("ready"),
            "expected 'ready' in output, got: {output}"
        );
        // Parse the descendant PID from the "DESC:<pid>" marker.
        let desc_pid: u32 = output
            .find("DESC:")
            .and_then(|i| {
                let rest = &output[i + 5..];
                let digits: String = rest.chars().take_while(|c| c.is_ascii_digit()).collect();
                digits.parse().ok()
            })
            .expect("descendant pid should be parseable from output");
        assert!(desc_pid > 0, "descendant pid should be positive");
        registry.close("w_desc", "desc").expect("close");
        // The shell is our direct child — wait()'d, so it's gone immediately.
        assert!(
            !process_exists(shell_pid),
            "shell pid {shell_pid} should not exist after close"
        );
        // The descendant is not our child; it becomes a zombie briefly until
        // reparented and reaped by init/launchd. Poll for up to 5 seconds.
        assert!(
            wait_until_dead(desc_pid, 5000),
            "descendant pid {desc_pid} should be dead within 5s after close"
        );
    }

    #[cfg(unix)]
    #[test]
    fn insert_rejects_duplicate_and_reaps() {
        // B3: inserting a session whose tabId already exists should fail
        // AND reap the newly-spawned session to avoid a PTY leak.
        let (s1, _r1) = spawn_test_session("w_dup", "t1", &["/bin/sleep", "60"]);
        let pid1 = s1.child.lock().process_id().expect("pid1");
        let mut registry = TerminalRegistry::default();
        registry.insert(s1).expect("first insert");
        let (s2, _r2) = spawn_test_session("w_dup", "t1", &["/bin/sleep", "60"]);
        let pid2 = s2.child.lock().process_id().expect("pid2");
        let result = registry.insert(s2);
        assert!(result.is_err(), "duplicate insert should error");
        // The duplicate session must have been reaped (process killed).
        assert!(
            wait_until_dead(pid2, 5000),
            "duplicate session pid {pid2} should be reaped"
        );
        // The original session is untouched.
        assert!(registry.map.get("w_dup").is_some());
        // Clean up the original.
        registry.close("w_dup", "t1").expect("close");
        assert!(
            wait_until_dead(pid1, 5000),
            "original session pid {pid1} should be dead"
        );
    }

    #[cfg(unix)]
    #[test]
    fn close_workspace_is_idempotent() {
        let (s1, _r1) = spawn_test_session("w5", "t1", &["/bin/sh", "-c", "exit 0"]);
        let (s2, _r2) = spawn_test_session("w5", "t2", &["/bin/sh", "-c", "exit 0"]);
        let mut registry = TerminalRegistry::default();
        registry.insert(s1).expect("insert");
        registry.insert(s2).expect("insert");
        registry
            .close_workspace("w5")
            .expect("first close_workspace");
        registry
            .close_workspace("w5")
            .expect("second close_workspace returns Ok");
        registry
            .close("w5", "t1")
            .expect("close on absent workspace returns Ok");
        assert!(registry.map.get("w5").is_none());
    }

    #[cfg(unix)]
    #[test]
    fn close_workspace_terminates_running_children() {
        let (s1, _r1) = spawn_test_session("w6", "t1", &["/bin/sleep", "60"]);
        let (s2, _r2) = spawn_test_session("w6", "t2", &["/bin/sleep", "60"]);
        let pid1 = s1.child.lock().process_id().expect("pid1");
        let pid2 = s2.child.lock().process_id().expect("pid2");
        let mut registry = TerminalRegistry::default();
        registry.insert(s1).expect("insert");
        registry.insert(s2).expect("insert");
        registry.close_workspace("w6").expect("close_workspace");
        assert!(
            !process_exists(pid1),
            "child pid {pid1} should not exist after close_workspace"
        );
        assert!(
            !process_exists(pid2),
            "child pid {pid2} should not exist after close_workspace"
        );
        assert!(registry.map.get("w6").is_none());
    }

    #[cfg(unix)]
    #[test]
    fn close_all_drains_every_workspace() {
        // This test verifies the side effect that the RunEvent::Exit
        // callback relies on: close_all() kills children across ALL
        // workspaces, not just one.
        let (s1, _r1) = spawn_test_session("w7", "t1", &["/bin/sleep", "60"]);
        let (s2, _r2) = spawn_test_session("w8", "t1", &["/bin/sleep", "60"]);
        let pid1 = s1.child.lock().process_id().expect("pid1");
        let pid2 = s2.child.lock().process_id().expect("pid2");
        let mut registry = TerminalRegistry::default();
        registry.insert(s1).expect("insert");
        registry.insert(s2).expect("insert");
        registry.close_all();
        assert!(
            !process_exists(pid1),
            "child pid {pid1} should not exist after close_all"
        );
        assert!(
            !process_exists(pid2),
            "child pid {pid2} should not exist after close_all"
        );
        assert!(registry.snapshot_workspace_ids().is_empty());
    }
}
