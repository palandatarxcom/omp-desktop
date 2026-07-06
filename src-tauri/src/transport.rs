use std::collections::HashMap;
use std::process::Stdio;
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};

use serde_json::Value;
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, ChildStdin, Command};
use tokio::sync::{Mutex, oneshot};

use crate::acp::{BackendEvent, JsonRpcFrame, JsonRpcId, JsonRpcRequest};
use crate::errors::{CommandError, CommandResult};

pub struct AcpTransport {
    workspace_id: String,
    next_id: AtomicU64,
    stdin: Mutex<ChildStdin>,
    pending: Mutex<HashMap<JsonRpcId, oneshot::Sender<CommandResult<Value>>>>,
    child: Mutex<Child>,
}

impl std::fmt::Debug for AcpTransport {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("AcpTransport")
            .field("workspace_id", &self.workspace_id)
            .finish()
    }
}
impl AcpTransport {
    pub async fn spawn(
        app: AppHandle,
        workspace_id: String,
        cwd: String,
        omp_path: String,
    ) -> CommandResult<Arc<Self>> {
        let mut child = Command::new(omp_path)
            .arg("acp")
            .current_dir(cwd)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|error| CommandError::new("spawn_failed", error.to_string()))?;

        let stdin = child
            .stdin
            .take()
            .ok_or_else(|| CommandError::new("missing_stdin", "child stdin unavailable"))?;
        let stdout = child
            .stdout
            .take()
            .ok_or_else(|| CommandError::new("missing_stdout", "child stdout unavailable"))?;
        let stderr = child
            .stderr
            .take()
            .ok_or_else(|| CommandError::new("missing_stderr", "child stderr unavailable"))?;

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
        let id = JsonRpcId::Number(self.next_id.fetch_add(1, Ordering::Relaxed));
        let request = JsonRpcRequest {
            jsonrpc: "2.0".to_string(),
            id: id.clone(),
            method,
            params,
        };
        let line = serde_json::to_string(&request)
            .map_err(|error| CommandError::new("serialize_request_failed", error.to_string()))?;
        let (sender, receiver) = oneshot::channel();
        self.pending.lock().await.insert(id.clone(), sender);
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
        receiver.await.map_err(|_| {
            CommandError::new("response_channel_closed", "ACP response channel closed")
        })?
    }

    pub async fn respond(&self, id: JsonRpcId, result: Value) -> CommandResult<()> {
        let response = serde_json::json!({ "jsonrpc": "2.0", "id": id, "result": result });
        let line = serde_json::to_string(&response)
            .map_err(|error| CommandError::new("serialize_response_failed", error.to_string()))?;
        let mut stdin = self.stdin.lock().await;
        stdin
            .write_all(line.as_bytes())
            .await
            .map_err(|error| CommandError::new("write_response_failed", error.to_string()))?;
        stdin
            .write_all(b"\n")
            .await
            .map_err(|error| CommandError::new("write_response_failed", error.to_string()))?;
        stdin
            .flush()
            .await
            .map_err(|error| CommandError::new("write_response_failed", error.to_string()))
    }

    pub async fn kill(&self) -> CommandResult<()> {
        let mut child = self.child.lock().await;
        child
            .kill()
            .await
            .map_err(|error| CommandError::new("kill_failed", error.to_string()))
    }
}
pub fn parse_frame_line(line: &str) -> CommandResult<JsonRpcFrame> {
    serde_json::from_str(line)
        .map_err(|error| CommandError::new("parse_frame_failed", error.to_string()))
}

/// How a stdout line should be handled.
///
/// Real agents print benign banners, deprecation warnings, and progress notes to
/// stdout alongside their JSON-RPC frames. Only treat a line as a hard crash when it
/// *looks* like it was meant to be JSON (starts with `{`) yet failed to parse; any
/// other text is surfaced as a diagnostic so the UI can show it without killing the
/// workspace.
#[derive(Debug)]
pub enum LineOutcome {
    Frame(JsonRpcFrame),
    Diagnostic(String),
    Crash(String),
}

pub fn classify_line(line: &str) -> LineOutcome {
    match parse_frame_line(line) {
        Ok(frame) => LineOutcome::Frame(frame),
        Err(error) => {
            if line.trim_start().starts_with('{') {
                LineOutcome::Crash(error.message)
            } else {
                LineOutcome::Diagnostic(line.to_string())
            }
        }
    }
}

fn spawn_stdout_reader(
    app: AppHandle,
    workspace_id: String,
    stdout: tokio::process::ChildStdout,
    transport: Arc<AcpTransport>,
) {
    tauri::async_runtime::spawn(async move {
        let mut lines = BufReader::new(stdout).lines();
        while let Ok(Some(line)) = lines.next_line().await {
            // `lines()` already drops the trailing newline and skips empty lines, so we
            // never see a bare blank here. Classify each remaining line so benign agent
            // banners don't crash the workspace.
            match classify_line(&line) {
                LineOutcome::Frame(frame) => {
                    match &frame {
                        JsonRpcFrame::Response { id, result, .. } => {
                            if let Some(sender) = transport.pending.lock().await.remove(id) {
                                let _ = sender.send(Ok(result.clone()));
                            }
                        }
                        JsonRpcFrame::Error { id, error, .. } => {
                            if let Some(sender) = transport.pending.lock().await.remove(id) {
                                let _ = sender.send(Err(CommandError::new(
                                    "acp_error",
                                    error.message.clone(),
                                )));
                            }
                        }
                        JsonRpcFrame::Request { .. } | JsonRpcFrame::Notification { .. } => {}
                    }
                    let _ = app.emit(
                        "omp://backend-event",
                        BackendEvent::AcpFrame {
                            workspace_id: workspace_id.clone(),
                            frame,
                        },
                    );
                }
                LineOutcome::Diagnostic(diagnostic) => {
                    // Non-JSON agent chatter: surface it like stderr instead of crashing.
                    let _ = app.emit(
                        "omp://backend-event",
                        BackendEvent::ProcessStderr {
                            workspace_id: workspace_id.clone(),
                            line: diagnostic,
                        },
                    );
                }
                LineOutcome::Crash(message) => {
                    let _ = app.emit(
                        "omp://backend-event",
                        BackendEvent::WorkspaceStatus {
                            workspace_id: workspace_id.clone(),
                            status: "crashed".to_string(),
                            message: Some(message),
                        },
                    );
                }
            }
        }
    });
}

fn spawn_stderr_reader(app: AppHandle, workspace_id: String, stderr: tokio::process::ChildStderr) {
    tauri::async_runtime::spawn(async move {
        let mut lines = BufReader::new(stderr).lines();
        while let Ok(Some(line)) = lines.next_line().await {
            let _ = app.emit(
                "omp://backend-event",
                BackendEvent::ProcessStderr {
                    workspace_id: workspace_id.clone(),
                    line,
                },
            );
        }
    });
}

fn spawn_exit_waiter(app: AppHandle, workspace_id: String, transport: Arc<AcpTransport>) {
    tauri::async_runtime::spawn(async move {
        // Poll try_wait in a loop, releasing the lock between polls so that
        // AcpTransport::kill() can acquire it between iterations. Holding the
        // lock across wait().await would deadlock kill() (B3).
        loop {
            let status = {
                let mut child = transport.child.lock().await;
                match child.try_wait() {
                    Ok(Some(status)) => Some(status),
                    Ok(None) => None,
                    Err(_) => break,
                }
            };
            if let Some(status) = status {
                let code = status.code();
                let signal = signal_name(&status);
                let _ = app.emit(
                    "omp://backend-event",
                    BackendEvent::ProcessExit {
                        workspace_id,
                        code,
                        signal,
                    },
                );
                return;
            }
            tokio::time::sleep(std::time::Duration::from_millis(100)).await;
        }
    });
}

/// Converts an exit status into a human-readable signal name when the process
/// was terminated by a signal. Returns `None` for normal exits (code-based).
#[cfg(unix)]
fn signal_name(status: &std::process::ExitStatus) -> Option<String> {
    use std::os::unix::process::ExitStatusExt;
    status.signal().map(|s| match s {
        libc::SIGKILL => "SIGKILL".to_string(),
        libc::SIGTERM => "SIGTERM".to_string(),
        libc::SIGHUP => "SIGHUP".to_string(),
        libc::SIGINT => "SIGINT".to_string(),
        libc::SIGQUIT => "SIGQUIT".to_string(),
        libc::SIGSEGV => "SIGSEGV".to_string(),
        libc::SIGABRT => "SIGABRT".to_string(),
        _ => format!("signal {}", s),
    })
}

#[cfg(not(unix))]
fn signal_name(_status: &std::process::ExitStatus) -> Option<String> {
    None
}

#[cfg(test)]
mod tests {
    use super::{LineOutcome, classify_line, parse_frame_line, signal_name};
    use crate::acp::{JsonRpcFrame, JsonRpcId};

    #[cfg(unix)]
    #[test]
    fn signal_name_reports_sigkill() {
        // Spawn a child that we kill with SIGKILL. On Unix the exit status
        // should report signal SIGKILL, which our helper surfaces as a name.
        use std::process::Command;
        let mut child = Command::new("/bin/sleep").arg("30").spawn().unwrap();
        // Killing with SIGKILL guarantees the exit status carries SIGKILL.
        let pid = child.id() as i32;
        unsafe {
            libc::kill(pid, libc::SIGKILL);
        }
        let status = child.wait().unwrap();
        assert!(
            status.code().is_none(),
            "killed child should not have a code"
        );
        let signal = signal_name(&status);
        assert_eq!(signal.as_deref(), Some("SIGKILL"));
    }

    #[cfg(unix)]
    #[test]
    fn signal_name_returns_none_for_normal_exit() {
        use std::process::Command;
        let status = Command::new("/bin/sh")
            .args(["-c", "exit 0"])
            .status()
            .unwrap();
        assert_eq!(status.code(), Some(0));
        assert!(signal_name(&status).is_none());
    }

    #[test]
    fn parses_response_frame() {
        let frame = parse_frame_line(r#"{"jsonrpc":"2.0","id":1,"result":{"ok":true}}"#).unwrap();
        match frame {
            JsonRpcFrame::Response { id, .. } => assert_eq!(id, JsonRpcId::Number(1)),
            _ => panic!("expected response"),
        }
    }

    #[test]
    fn parses_string_id_request_frame() {
        let frame = parse_frame_line(
            r#"{"jsonrpc":"2.0","id":"perm-1","method":"session/request_permission","params":{}}"#,
        )
        .unwrap();
        match frame {
            JsonRpcFrame::Request { id, method, .. } => {
                assert_eq!(id, JsonRpcId::String("perm-1".to_string()));
                assert_eq!(method, "session/request_permission");
            }
            _ => panic!("expected request"),
        }
    }

    #[test]
    fn parses_numeric_id_response_frame() {
        let frame = parse_frame_line(r#"{"jsonrpc":"2.0","id":42,"result":{"ok":true}}"#).unwrap();
        match frame {
            JsonRpcFrame::Response { id, .. } => assert_eq!(id, JsonRpcId::Number(42)),
            _ => panic!("expected response"),
        }
    }

    #[test]
    fn rejects_invalid_json_line() {
        let err = parse_frame_line("not json").unwrap_err();
        assert_eq!(err.code, "parse_frame_failed");
    }

    #[test]
    fn non_json_line_is_diagnostic_not_crash() {
        // A benign agent banner must not be treated as a crash.
        match classify_line("omp agent ready — type a command") {
            LineOutcome::Diagnostic(_) => {}
            other => panic!("expected Diagnostic, got {:?}", other),
        }
    }

    #[test]
    fn malformed_json_open_brace_is_crash() {
        // A line that starts with `{` but fails to parse looks like a corrupt frame.
        match classify_line("{ not valid json") {
            LineOutcome::Crash(_) => {}
            other => panic!("expected Crash, got {:?}", other),
        }
    }

    #[test]
    fn non_json_then_valid_json_still_parses() {
        // Feed a non-JSON line; the classifier must not abort parsing for what follows.
        assert!(matches!(
            classify_line("warning: experimental mode"),
            LineOutcome::Diagnostic(_)
        ));
        match classify_line(r#"{"jsonrpc":"2.0","id":7,"result":{"ok":true}}"#) {
            LineOutcome::Frame(JsonRpcFrame::Response { id, .. }) => {
                assert_eq!(id, JsonRpcId::Number(7))
            }
            other => panic!("expected Frame after diagnostic, got {:?}", other),
        }
    }
}
