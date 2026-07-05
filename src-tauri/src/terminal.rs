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

#[derive(Debug, Serialize, Clone)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum TerminalEvent {
    TerminalOutput {
        workspace_id: String,
        tab_id: String,
        data: String,
    },
    TerminalExit {
        workspace_id: String,
        tab_id: String,
        code: Option<i32>,
    },
}

pub struct TerminalSession {
    pub workspace_id: String,
    pub tab_id: String,
    pub master: Arc<StdMutex<Box<dyn MasterPty + Send>>>,
    pub writer: Arc<Mutex<Box<dyn Write + Send>>>,
    pub child: Arc<StdMutex<Box<dyn portable_pty::Child + Send>>>,
    pub cols: u16,
    pub rows: u16,
    pub cwd: PathBuf,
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
        if path.is_file() {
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
    pub fn insert(&mut self, session: TerminalSession) {
        let workspace_id = session.workspace_id.clone();
        self.map
            .entry(workspace_id)
            .or_default()
            .insert(session.tab_id.clone(), session);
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
            // EOF: child process has exited. Emit terminal_exit with null code
            // since we cannot determine the exact exit code from the reader side.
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
            cols,
            rows,
            cwd: cwd_path.clone(),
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

    pub async fn input(&self, workspace_id: &str, tab_id: &str, data: &str) -> CommandResult<()> {
        if data.len() > MAX_TERMINAL_INPUT_BYTES {
            return Err(CommandError::new(
                "terminal_input_too_large",
                "terminal input payload is too large",
            ));
        }
        let session = self
            .map
            .get(workspace_id)
            .and_then(|tabs| tabs.get(tab_id))
            .ok_or_else(|| CommandError::new("terminal_not_found", tab_id))?;
        let mut writer = session.writer.lock().await;
        writer
            .write_all(data.as_bytes())
            .map_err(|error| CommandError::new("terminal_write_failed", error.to_string()))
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
            let _ = master.resize(PtySize {
                rows,
                cols,
                pixel_width: 0,
                pixel_height: 0,
            });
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
            reap_terminal_session(session);
        }
        Ok(())
    }

    /// Convenience wrapper: remove all + reap all in one call.
    pub fn close_workspace(&mut self, workspace_id: &str) -> CommandResult<()> {
        for session in self.remove_workspace_sessions(workspace_id) {
            reap_terminal_session(session);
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
            reap_terminal_session(session);
        }
    }
}

/// Kill and wait a terminal session's child process.
/// Must be called OUTSIDE the TerminalRegistry lock to avoid
/// blocking the async runtime during child.wait().
pub fn reap_terminal_session(session: TerminalSession) {
    let mut guard = session.child.lock();
    let _ = guard.kill();
    let _ = guard.wait();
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
        let writer = pair.master.take_writer().expect("take_writer");
        let reader = pair.master.try_clone_reader().expect("try_clone_reader");
        let session = TerminalSession {
            workspace_id: workspace_id.to_string(),
            tab_id: tab_id.to_string(),
            master: Arc::new(StdMutex::new(pair.master)),
            writer: Arc::new(Mutex::new(writer)),
            child: Arc::new(StdMutex::new(child)),
            cols: 80,
            rows: 24,
            cwd: std::env::temp_dir(),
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

    /// Check if a process with the given PID exists, via `kill -0`.
    /// This is an OS-level check independent of the portable-pty handle,
    /// so it works even after close() has already called wait() on the child.
    #[cfg(unix)]
    fn process_exists(pid: u32) -> bool {
        std::process::Command::new("/bin/sh")
            .arg("-c")
            .arg(format!("kill -0 {pid} 2>/dev/null"))
            .status()
            .map(|s| s.success())
            .unwrap_or(false)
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
        registry.insert(session);
        registry
            .input("w2", "input", "roundtrip-marker\n")
            .await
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
        registry.insert(session);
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
    fn close_terminates_child() {
        let (session, _reader) = spawn_test_session("w4", "close", &["/bin/sleep", "60"]);
        let pid = session.child.lock().process_id().expect("pid");
        let mut registry = TerminalRegistry::default();
        registry.insert(session);
        registry.close("w4", "close").expect("close");
        // close() calls kill() + wait(), so the child is dead and reaped.
        // Verify via OS-level kill -0, not via try_wait() on the handle
        // (which is unreliable after wait() has consumed the child).
        assert!(
            !process_exists(pid),
            "child pid {pid} should not exist after close()"
        );
        assert!(registry.map.get("w4").is_none());
    }

    #[cfg(unix)]
    #[test]
    fn close_workspace_is_idempotent() {
        let (s1, _r1) = spawn_test_session("w5", "t1", &["/bin/sh", "-c", "exit 0"]);
        let (s2, _r2) = spawn_test_session("w5", "t2", &["/bin/sh", "-c", "exit 0"]);
        let mut registry = TerminalRegistry::default();
        registry.insert(s1);
        registry.insert(s2);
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
        registry.insert(s1);
        registry.insert(s2);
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
        registry.insert(s1);
        registry.insert(s2);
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
