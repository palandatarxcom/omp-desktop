use serde::Serialize;
use std::fs;
use std::path::Path;

use crate::errors::{CommandError, CommandResult};
use crate::security::normalize_child_path;
use sha2::{Digest, Sha256};
const MAX_FILE_BYTES: u64 = 50 * 1024 * 1024;

#[derive(Debug, Serialize)]
pub struct FileEntry {
    pub path: String,
    pub is_dir: bool,
}
#[derive(Debug, Serialize)]
pub struct WorkspaceFileRead {
    pub content: String,
    pub revision: String,
}

#[derive(Debug, Serialize)]
pub struct WorkspaceFileWrite {
    pub revision: String,
}

fn revision_for_bytes(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    format!("sha256:{}", hex::encode(hasher.finalize()))
}

pub fn list_files(cwd: &Path, relative: Option<&Path>) -> CommandResult<Vec<FileEntry>> {
    let target = match relative {
        Some(path) => normalize_child_path(cwd, path)?,
        None => cwd.to_path_buf(),
    };
    let mut entries = Vec::new();
    for entry in fs::read_dir(&target)
        .map_err(|error| CommandError::new("read_dir_failed", error.to_string()))?
    {
        let entry =
            entry.map_err(|error| CommandError::new("read_dir_entry_failed", error.to_string()))?;
        let file_type = entry
            .file_type()
            .map_err(|error| CommandError::new("file_type_failed", error.to_string()))?;
        let path = entry.path();
        if let Ok(relative_path) = path.strip_prefix(cwd) {
            entries.push(FileEntry {
                path: relative_path.to_string_lossy().to_string(),
                is_dir: file_type.is_dir(),
            });
        }
    }
    entries.sort_by(|a, b| {
        // Directories first, then case-insensitive name for UX-friendly ordering.
        match (a.is_dir, b.is_dir) {
            (true, false) => std::cmp::Ordering::Less,
            (false, true) => std::cmp::Ordering::Greater,
            _ => a.path.to_lowercase().cmp(&b.path.to_lowercase()),
        }
    });
    Ok(entries)
}

pub fn read_file_with_revision(cwd: &Path, relative: &Path) -> CommandResult<WorkspaceFileRead> {
    let target = normalize_child_path(cwd, relative)?;
    let metadata = fs::metadata(&target)
        .map_err(|error| CommandError::new("read_file_failed", error.to_string()))?;
    if metadata.len() > MAX_FILE_BYTES {
        return Err(CommandError::new(
            "file_too_large",
            format!(
                "File size {} bytes exceeds maximum of {} bytes",
                metadata.len(),
                MAX_FILE_BYTES
            ),
        ));
    }
    let bytes = fs::read(&target)
        .map_err(|error| CommandError::new("read_file_failed", error.to_string()))?;
    if bytes.len() as u64 > MAX_FILE_BYTES {
        return Err(CommandError::new(
            "file_too_large",
            format!(
                "File size {} bytes exceeds maximum of {} bytes",
                bytes.len(),
                MAX_FILE_BYTES
            ),
        ));
    }
    let content = String::from_utf8(bytes.clone())
        .map_err(|error| CommandError::new("file_not_utf8", error.to_string()))?;
    Ok(WorkspaceFileRead {
        content,
        revision: revision_for_bytes(&bytes),
    })
}

pub fn write_file_with_revision(
    cwd: &Path,
    relative: &Path,
    content: &str,
    expected_revision: Option<&str>,
) -> CommandResult<WorkspaceFileWrite> {
    if content.len() as u64 > MAX_FILE_BYTES {
        return Err(CommandError::new(
            "file_too_large",
            format!(
                "File size {} bytes exceeds maximum of {} bytes",
                content.len(),
                MAX_FILE_BYTES
            ),
        ));
    }
    let target = normalize_child_path(cwd, relative)?;
    if let Some(expected) = expected_revision {
        if target.exists() {
            let current = fs::read(&target)
                .map_err(|error| CommandError::new("read_file_failed", error.to_string()))?;
            let current_revision = revision_for_bytes(&current);
            if current_revision != expected {
                return Err(CommandError::new(
                    "file_changed_on_disk",
                    "File changed on disk after it was opened",
                ));
            }
        } else if expected != "sha256:missing" {
            return Err(CommandError::new(
                "file_changed_on_disk",
                "File was removed after it was opened",
            ));
        }
    }
    fs::write(&target, content)
        .map_err(|error| CommandError::new("write_file_failed", error.to_string()))?;
    Ok(WorkspaceFileWrite {
        revision: revision_for_bytes(content.as_bytes()),
    })
}
#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_dir() -> PathBuf {
        let suffix = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("omp-desktop-workspace-test-{suffix}"));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn read_file_with_revision_returns_content_and_hash() {
        let dir = temp_dir();
        fs::write(dir.join("a.txt"), "hello").unwrap();
        let read = read_file_with_revision(&dir, Path::new("a.txt")).unwrap();
        assert_eq!(read.content, "hello");
        assert!(read.revision.starts_with("sha256:"));
    }

    #[test]
    fn write_file_with_matching_revision_succeeds() {
        let dir = temp_dir();
        fs::write(dir.join("a.txt"), "hello").unwrap();
        let read = read_file_with_revision(&dir, Path::new("a.txt")).unwrap();
        let written =
            write_file_with_revision(&dir, Path::new("a.txt"), "world", Some(&read.revision))
                .unwrap();
        assert!(written.revision.starts_with("sha256:"));
        assert_eq!(fs::read_to_string(dir.join("a.txt")).unwrap(), "world");
    }

    #[test]
    fn write_file_with_stale_revision_rejects() {
        let dir = temp_dir();
        fs::write(dir.join("a.txt"), "hello").unwrap();
        let read = read_file_with_revision(&dir, Path::new("a.txt")).unwrap();
        fs::write(dir.join("a.txt"), "external").unwrap();
        let error =
            write_file_with_revision(&dir, Path::new("a.txt"), "world", Some(&read.revision))
                .unwrap_err();
        assert_eq!(error.code, "file_changed_on_disk");
        assert_eq!(fs::read_to_string(dir.join("a.txt")).unwrap(), "external");
    }
}
