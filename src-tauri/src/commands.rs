use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::Command;

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{AppHandle, State};

use crate::acp::JsonRpcId;
use crate::errors::{CommandError, CommandResult};
use crate::state::{AppState, WorkspaceProcess};
use crate::terminal::TerminalDescriptor;
use crate::transport::AcpTransport;
use crate::workspace::{self, FileEntry, WorkspaceFileRead, WorkspaceFileWrite};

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
    pub expected_revision: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AcpRequest {
    pub workspace_id: String,
    pub method: String,
    pub params: Option<Value>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AcpRespondRequest {
    pub workspace_id: String,
    pub id: JsonRpcId,
    pub result: Value,
}
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TerminalCreateRequest {
    pub workspace_id: String,
    pub tab_id: String,
    pub cols: u16,
    pub rows: u16,
    pub shell: Option<String>,
    pub cwd: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TerminalInputRequest {
    pub workspace_id: String,
    pub tab_id: String,
    pub data: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TerminalResizeRequest {
    pub workspace_id: String,
    pub tab_id: String,
    pub cols: u16,
    pub rows: u16,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TerminalCloseRequest {
    pub workspace_id: String,
    pub tab_id: String,
}

#[tauri::command]
pub async fn locate_omp() -> LocateOmpResponse {
    // Run the (blocking) filesystem + subprocess work off the IPC thread.
    tauri::async_runtime::spawn_blocking(locate_omp_blocking)
        .await
        .unwrap_or_else(|error| LocateOmpResponse {
            found: false,
            path: None,
            version: None,
            message: Some(format!("locate_omp task failed: {error}")),
            searched_paths: Vec::new(),
        })
}

/// Blocking core of `locate_omp`. Resolves the omp binary in a fixed priority order.
fn locate_omp_blocking() -> LocateOmpResponse {
    let home = std::env::var("HOME").unwrap_or_default();
    // Candidate directories checked after PATH lookup and OMP_PATH.
    let candidate_dirs = [
        "/usr/local/bin".to_string(),
        "/opt/homebrew/bin".to_string(),
        "/usr/bin".to_string(),
        format!("{home}/.bun/bin"),
        format!("{home}/.cargo/bin"),
    ];

    // Search order, most authoritative first:
    //   1. OMP_PATH env var  — explicit user override.
    //   2. PATH lookup       — whatever the shell would resolve.
    //   3. Candidate dirs    — common install locations for a final fallback.
    let omp_path_env = std::env::var("OMP_PATH").ok();

    // Expose every place we considered to the frontend.
    let mut searched_paths: Vec<String> = Vec::new();
    if let Some(p) = &omp_path_env {
        searched_paths.push(format!("OMP_PATH={p}"));
    }
    std::env::var("PATH")
        .unwrap_or_default()
        .split(':')
        .filter(|d| !d.is_empty())
        .for_each(|d| searched_paths.push(d.to_string()));
    searched_paths.extend(candidate_dirs.iter().cloned());

    // 1. OMP_PATH override.
    if let Some(path) = &omp_path_env {
        let candidate = Path::new(path);
        if candidate.is_file() {
            return resolve_omp(candidate, searched_paths);
        }
    }

    // 2. PATH lookup.
    if let Some(path) = which("omp") {
        return resolve_omp(Path::new(&path), searched_paths);
    }

    // 3. Candidate dirs.
    for dir in &candidate_dirs {
        let candidate = Path::new(dir).join("omp");
        if candidate.is_file() {
            return resolve_omp(&candidate, searched_paths);
        }
    }

    LocateOmpResponse {
        found: false,
        path: None,
        version: None,
        message: Some(
            "omp binary not found in OMP_PATH, PATH, or candidate directories".to_string(),
        ),
        searched_paths,
    }
}

/// Run `omp --version` against a resolved binary and build the success response.
fn resolve_omp(path: &Path, searched_paths: Vec<String>) -> LocateOmpResponse {
    let output = Command::new(path).arg("--version").output();
    match output {
        Ok(output) if output.status.success() => LocateOmpResponse {
            found: true,
            path: Some(path.to_string_lossy().to_string()),
            version: Some(String::from_utf8_lossy(&output.stdout).trim().to_string()),
            message: None,
            searched_paths,
        },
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

/// Minimal `which` implementation: search PATH for `bin`.
/// Checks both file existence and executable bit.
fn which(bin: &str) -> Option<String> {
    use std::os::unix::fs::PermissionsExt;
    let path = std::env::var("PATH").ok()?;
    for dir in path.split(':') {
        let candidate = std::path::Path::new(dir).join(bin);
        if candidate.is_file() {
            if let Ok(metadata) = std::fs::metadata(&candidate) {
                if metadata.permissions().mode() & 0o111 != 0 {
                    return Some(candidate.to_string_lossy().to_string());
                }
            }
        }
    }
    None
}

/// Resolve an omp path supplied from the wire into a canonical, executable file.
///
/// Accepts either an absolute/relative path or a bare binary name resolved against
/// PATH. Returns an `invalid_omp_path` error if the target is missing, is not a file,
/// or lacks any executable bit.
fn resolve_executable(requested: &Path) -> CommandResult<PathBuf> {
    use std::os::unix::fs::PermissionsExt;

    // If the caller gave a bare name (no path separator), resolve it via PATH so the
    // "omp" default behaves the same as an explicit path.
    let resolved = if requested.components().count() == 1 && !requested.as_os_str().is_empty() {
        match which(requested.as_os_str().to_str().unwrap_or("")) {
            Some(found) => PathBuf::from(found),
            None => {
                return Err(CommandError::new(
                    "invalid_omp_path",
                    format!("omp binary '{}' not found in PATH", requested.display()),
                ));
            }
        }
    } else {
        requested.to_path_buf()
    };

    // Existence: must be a real file (canonicalize also resolves symlinks).
    let canonical = resolved.canonicalize().map_err(|error| {
        CommandError::new(
            "invalid_omp_path",
            format!(
                "omp path '{}' could not be resolved: {error}",
                requested.display()
            ),
        )
    })?;
    if !canonical.is_file() {
        return Err(CommandError::new(
            "invalid_omp_path",
            format!("omp path '{}' is not a file", requested.display()),
        ));
    }

    // Executable bit: any of the user/group/other execute bits set.
    let metadata = std::fs::metadata(&canonical).map_err(|error| {
        CommandError::new(
            "invalid_omp_path",
            format!("cannot read omp metadata: {error}"),
        )
    })?;
    if metadata.permissions().mode() & 0o111 == 0 {
        return Err(CommandError::new(
            "invalid_omp_path",
            format!("omp path '{}' is not executable", requested.display()),
        ));
    }

    Ok(canonical)
}

#[tauri::command]
pub async fn start_workspace(
    app: AppHandle,
    state: State<'_, AppState>,
    request: WorkspaceRequest,
) -> CommandResult<()> {
    let cwd = PathBuf::from(&request.cwd);
    if !cwd.is_dir() {
        return Err(CommandError::new(
            "invalid_workspace",
            format!("{} is not a directory", cwd.display()),
        ));
    }
    let omp_path_string = request.omp_path.unwrap_or_else(|| "omp".to_string());
    let omp_path = PathBuf::from(&omp_path_string);
    // Validate the omp binary before spawning: resolve it, confirm it is a real file,
    // and confirm it is executable. We do NOT check the basename (too restrictive) —
    // only existence + executable bit.
    let resolved_omp = resolve_executable(&omp_path)?;
    let omp_path_string = resolved_omp.to_string_lossy().to_string();
    let omp_path = resolved_omp;
    let transport = AcpTransport::spawn(
        app,
        request.workspace_id.clone(),
        request.cwd.clone(),
        omp_path_string,
    )
    .await?;
    let mut workspaces = state.workspaces.lock().await;
    workspaces.insert(
        request.workspace_id.clone(),
        WorkspaceProcess {
            workspace_id: request.workspace_id,
            cwd,
            omp_path,
            transport: Some(transport),
        },
    );
    Ok(())
}

#[tauri::command]
pub async fn stop_workspace(
    app: AppHandle,
    state: State<'_, AppState>,
    workspace_id: String,
) -> CommandResult<()> {
    // Extract sessions under a short lock, then reap on a blocking thread
    // to avoid blocking the tokio runtime during child.wait() (R1).
    let sessions = {
        let mut terminals = state.terminals.lock().await;
        terminals.remove_workspace_sessions(&workspace_id)
    };
    tauri::async_runtime::spawn_blocking(move || {
        for session in sessions {
            crate::terminal::reap_terminal_session(session, Some(&app));
        }
    })
    .await
    .map_err(|e| CommandError::new("terminal_reap_failed", e.to_string()))?;

    let transport = {
        let mut workspaces = state.workspaces.lock().await;
        workspaces.remove(&workspace_id).and_then(|w| w.transport)
    };
    if let Some(transport) = transport {
        let _ = transport.kill().await;
    }
    Ok(())
}

#[tauri::command]
pub async fn restart_workspace(
    app: AppHandle,
    state: State<'_, AppState>,
    workspace_id: String,
) -> CommandResult<()> {
    // Clone out the cwd, omp_path, and the transport to kill under a short
    // lock. The kill must happen OUTSIDE the workspaces lock (B7): holding it
    // across kill().await blocks all workspace commands for the kill duration.
    let (cwd, omp_path_string, transport_to_kill) = {
        let workspaces = state.workspaces.lock().await;
        let workspace = workspaces
            .get(&workspace_id)
            .ok_or_else(|| CommandError::new("unknown_workspace", &workspace_id))?;
        (
            workspace.cwd.clone(),
            workspace.omp_path.to_string_lossy().to_string(),
            workspace.transport.clone(),
        )
    };
    if let Some(transport) = transport_to_kill {
        let _ = transport.kill().await;
    }
    let transport = AcpTransport::spawn(
        app,
        workspace_id.clone(),
        cwd.to_string_lossy().to_string(),
        omp_path_string,
    )
    .await?;
    let mut workspaces = state.workspaces.lock().await;
    if let Some(workspace) = workspaces.get_mut(&workspace_id) {
        workspace.transport = Some(transport);
    }
    Ok(())
}

#[tauri::command]
pub async fn list_workspace_files(
    state: State<'_, AppState>,
    request: WorkspaceFileRequest,
) -> CommandResult<Vec<FileEntry>> {
    let workspaces = state.workspaces.lock().await;
    let workspace = workspaces
        .get(&request.workspace_id)
        .ok_or_else(|| CommandError::new("unknown_workspace", &request.workspace_id))?;
    let relative = request.path.as_ref().map(PathBuf::from);
    workspace::list_files(&workspace.cwd, relative.as_deref())
}
#[tauri::command]
pub async fn read_workspace_file(
    state: State<'_, AppState>,
    request: WorkspaceFileRequest,
) -> CommandResult<WorkspaceFileRead> {
    let workspaces = state.workspaces.lock().await;
    let workspace = workspaces
        .get(&request.workspace_id)
        .ok_or_else(|| CommandError::new("unknown_workspace", &request.workspace_id))?;
    let path = request
        .path
        .ok_or_else(|| CommandError::new("missing_path", "path is required"))?;
    workspace::read_file_with_revision(&workspace.cwd, PathBuf::from(path).as_path())
}

#[tauri::command]
pub async fn write_workspace_file(
    state: State<'_, AppState>,
    request: WorkspaceWriteRequest,
) -> CommandResult<WorkspaceFileWrite> {
    let workspaces = state.workspaces.lock().await;
    let workspace = workspaces
        .get(&request.workspace_id)
        .ok_or_else(|| CommandError::new("unknown_workspace", &request.workspace_id))?;
    workspace::write_file_with_revision(
        &workspace.cwd,
        PathBuf::from(request.path).as_path(),
        &request.content,
        request.expected_revision.as_deref(),
    )
}

#[tauri::command]
pub async fn terminal_create(
    app: AppHandle,
    state: State<'_, AppState>,
    request: TerminalCreateRequest,
) -> CommandResult<TerminalDescriptor> {
    // 1. Resolve workspace cwd (short lock)
    let cwd = {
        let workspaces = state.workspaces.lock().await;
        workspaces
            .get(&request.workspace_id)
            .ok_or_else(|| CommandError::new("unknown_workspace", &request.workspace_id))?
            .cwd
            .clone()
    };

    // 2. Validate (registry lock — short)
    let (cwd_path, shell_path) = {
        let mut terminals = state.terminals.lock().await;
        terminals.validate(
            &request.workspace_id,
            &request.tab_id,
            &cwd,
            request.cwd.as_deref(),
            request.shell.as_deref(),
            request.cols,
            request.rows,
        )?
    };

    // 3. Spawn PTY OUTSIDE any lock — blocking syscalls run on spawn_blocking
    let (session, descriptor) = tauri::async_runtime::spawn_blocking(move || {
        crate::terminal::TerminalRegistry::spawn_pty(
            app,
            request.workspace_id,
            request.tab_id,
            cwd_path,
            shell_path,
            request.cols,
            request.rows,
        )
    })
    .await
    .map_err(|error| CommandError::new("terminal_spawn_task_failed", error.to_string()))??;

    // 4. Insert session (registry lock — short). insert() returns the
    //    duplicate session if a tabId snuck in between validate() and the
    //    spawn (B2 TOCTOU). The caller reaps it OUTSIDE the lock.
    {
        let mut terminals = state.terminals.lock().await;
        match terminals.insert(session) {
            Ok(()) => {}
            Err((tab_id, duplicate_session)) => {
                drop(terminals);
                tauri::async_runtime::spawn_blocking(move || {
                    crate::terminal::reap_terminal_session(duplicate_session, None);
                })
                .await
                .map_err(|e| CommandError::new("terminal_reap_failed", e.to_string()))?;
                return Err(CommandError::new("terminal_tab_exists", tab_id));
            }
        }
    }

    Ok(descriptor)
}

#[tauri::command]
pub async fn terminal_input(
    state: State<'_, AppState>,
    request: TerminalInputRequest,
) -> CommandResult<()> {
    if request.data.len() > crate::terminal::MAX_TERMINAL_INPUT_BYTES {
        return Err(CommandError::new(
            "terminal_input_too_large",
            "terminal input payload is too large",
        ));
    }
    // Clone the writer Arc out under a short registry lock, then drop the lock
    // and perform the blocking write on a spawn_blocking thread (B4).
    let writer = {
        let terminals = state.terminals.lock().await;
        terminals.get_writer(&request.workspace_id, &request.tab_id)?
    };
    let writer = writer.ok_or_else(|| CommandError::new("terminal_not_found", &request.tab_id))?;
    let data = request.data;
    tauri::async_runtime::spawn_blocking(move || {
        let mut guard = writer.blocking_lock();
        guard
            .write_all(data.as_bytes())
            .map_err(|e| CommandError::new("terminal_write_failed", e.to_string()))?;
        guard
            .flush()
            .map_err(|e| CommandError::new("terminal_write_failed", e.to_string()))
    })
    .await
    .map_err(|e| CommandError::new("terminal_write_failed", e.to_string()))?
}

#[tauri::command]
pub async fn terminal_resize(
    state: State<'_, AppState>,
    request: TerminalResizeRequest,
) -> CommandResult<()> {
    let mut terminals = state.terminals.lock().await;
    terminals.resize(
        &request.workspace_id,
        &request.tab_id,
        request.cols,
        request.rows,
    )
}

#[tauri::command]
pub async fn terminal_close(
    app: AppHandle,
    state: State<'_, AppState>,
    request: TerminalCloseRequest,
) -> CommandResult<()> {
    // Split lock pattern: extract session under short lock, reap outside.
    let session = {
        let mut terminals = state.terminals.lock().await;
        terminals.remove_session(&request.workspace_id, &request.tab_id)
    };
    if let Some(session) = session {
        // kill + wait outside the registry lock to avoid blocking other terminal commands.
        // Pass the AppHandle so reap emits the real exit code (R6).
        tauri::async_runtime::spawn_blocking(move || {
            crate::terminal::reap_terminal_session(session, Some(&app));
        })
        .await
        .map_err(|e| CommandError::new("terminal_reap_failed", e.to_string()))?;
    }
    Ok(())
}
#[tauri::command]
pub async fn acp_request(state: State<'_, AppState>, request: AcpRequest) -> CommandResult<Value> {
    // Clone the transport Arc out under a short lock, then drop the lock so a
    // single in-flight session/prompt does not block all workspace commands (B5).
    let transport = {
        let workspaces = state.workspaces.lock().await;
        let workspace = workspaces
            .get(&request.workspace_id)
            .ok_or_else(|| CommandError::new("unknown_workspace", &request.workspace_id))?;
        workspace
            .transport
            .clone()
            .ok_or_else(|| CommandError::new("workspace_not_started", &request.workspace_id))?
    };
    transport.request(request.method, request.params).await
}

#[tauri::command]
pub async fn acp_respond(
    state: State<'_, AppState>,
    request: AcpRespondRequest,
) -> CommandResult<()> {
    let transport = {
        let workspaces = state.workspaces.lock().await;
        let workspace = workspaces
            .get(&request.workspace_id)
            .ok_or_else(|| CommandError::new("unknown_workspace", &request.workspace_id))?;
        workspace
            .transport
            .clone()
            .ok_or_else(|| CommandError::new("workspace_not_started", &request.workspace_id))?
    };
    transport.respond(request.id, request.result).await
}
