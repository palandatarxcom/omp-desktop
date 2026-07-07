mod acp;
mod commands;
mod errors;
mod security;
mod state;
mod terminal;
mod transport;
mod workspace;

use tauri::{AppHandle, Manager};

/// Best-effort cleanup of all PTY children on app exit. Retries the lock
/// for up to ~500ms; if it cannot acquire the registry (e.g., a terminal
/// command is stuck mid-flight), logs to stderr and returns false.
/// Orphaned PTY children are NOT killed by the OS — they are reparented to
/// init/launchd and keep running — so skipping cleanup is a degraded path.
fn cleanup_terminals_on_exit(app_handle: &AppHandle, app_state: &state::AppState) -> bool {
    for _ in 0..20 {
        if let Ok(mut registry) = app_state.terminals.try_lock() {
            let sessions = registry.drain_all();
            drop(registry);
            // Reap outside the lock so we don't block exit on child.wait()
            for session in sessions {
                crate::terminal::reap_terminal_session(session, Some(app_handle));
            }
            return true;
        }
        std::thread::sleep(std::time::Duration::from_millis(25));
    }
    eprintln!(
        "omp-desktop: failed to acquire terminal registry lock on exit; \
         PTY children may be orphaned"
    );
    false
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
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
                cleanup_terminals_on_exit(app_handle, &app_state);
            }
        }
    });
}
