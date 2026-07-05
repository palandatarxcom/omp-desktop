use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Arc;

use tokio::sync::Mutex;

use crate::transport::AcpTransport;

#[derive(Debug)]
pub struct WorkspaceProcess {
    /// Workspace identifier; retained for debugging and future lookups.
    #[allow(dead_code)]
    pub workspace_id: String,
    pub cwd: PathBuf,
    pub omp_path: PathBuf,
    pub transport: Option<Arc<AcpTransport>>,
}

#[derive(Default)]
pub struct AppState {
    pub workspaces: Mutex<HashMap<String, WorkspaceProcess>>,
    pub terminals: Mutex<crate::terminal::TerminalRegistry>,
}
