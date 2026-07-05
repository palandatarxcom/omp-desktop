use std::path::{Component, Path, PathBuf};

use crate::errors::{CommandError, CommandResult};

pub fn normalize_child_path(workspace: &Path, requested: &Path) -> CommandResult<PathBuf> {
    let candidate = if requested.is_absolute() {
        requested.to_path_buf()
    } else {
        workspace.join(requested)
    };

    // Component-based normalization resolves `.` and `..` lexically.
    let mut normalized = PathBuf::new();
    for component in candidate.components() {
        match component {
            Component::Prefix(prefix) => normalized.push(prefix.as_os_str()),
            Component::RootDir => normalized.push(component.as_os_str()),
            Component::CurDir => {}
            Component::ParentDir => {
                normalized.pop();
            }
            Component::Normal(part) => normalized.push(part),
        }
    }

    // Symlink protection only works against an existing workspace tree. If the
    // workspace itself cannot be canonicalized (e.g. a synthetic test path), fall back
    // to pure lexical containment so behavior stays well-defined.
    let canonical_workspace = match workspace.canonicalize() {
        Ok(c) => c,
        Err(_) => {
            if !normalized.starts_with(workspace) {
                return Err(CommandError::new(
                    "path_outside_workspace",
                    format!(
                        "Path {} is outside workspace {}",
                        normalized.display(),
                        workspace.display()
                    ),
                ));
            }
            return Ok(normalized);
        }
    };

    // If the target already exists, canonicalize it and enforce containment on the
    // fully resolved path. This is what catches symlinks pointing outside the tree.
    if let Ok(canonical_normalized) = normalized.canonicalize() {
        if !canonical_normalized.starts_with(&canonical_workspace) {
            return Err(CommandError::new(
                "path_outside_workspace",
                format!(
                    "Path {} resolves outside workspace {}",
                    canonical_normalized.display(),
                    canonical_workspace.display()
                ),
            ));
        }
        return Ok(canonical_normalized);
    }

    // The target does not exist yet (common for writes). Walk up to the longest
    // existing ancestor, canonicalize it, and reject if that resolved prefix escapes
    // the workspace — this catches a symlink directory whose target leaves the tree.
    let mut existing = normalized.clone();
    while !existing.exists() {
        if !existing.pop() {
            break;
        }
    }
    if let Ok(canonical_existing) = existing.canonicalize() {
        if !canonical_existing.starts_with(&canonical_workspace) {
            return Err(CommandError::new(
                "path_outside_workspace",
                format!(
                    "Path {} resolves outside workspace {}",
                    normalized.display(),
                    canonical_workspace.display()
                ),
            ));
        }
    }

    // Final lexical safety net for the (possibly not-yet-existing) path.
    if !normalized.starts_with(&canonical_workspace) {
        return Err(CommandError::new(
            "path_outside_workspace",
            format!(
                "Path {} is outside workspace {}",
                normalized.display(),
                workspace.display()
            ),
        ));
    }

    Ok(normalized)
}

#[cfg(test)]
mod tests {
    use super::normalize_child_path;
    use std::path::Path;

    #[test]
    fn rejects_symlink_escaping_workspace() {
        use std::fs;
        use std::os::unix::fs::symlink;
        // Unique temp tree so the test is hermetic without extra crates.
        let root = std::env::temp_dir().join(format!("omp-sec-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let workspace = root.join("workspace");
        let outside = root.join("outside.txt");
        fs::create_dir_all(&workspace).unwrap();
        fs::write(&outside, "secret").unwrap();
        symlink(&outside, workspace.join("link.txt")).unwrap();

        let err = normalize_child_path(&workspace, Path::new("link.txt")).unwrap_err();
        assert_eq!(err.code, "path_outside_workspace");

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn accepts_child_path_inside_workspace() {
        let path =
            normalize_child_path(Path::new("/tmp/project"), Path::new("src/main.ts")).unwrap();
        assert_eq!(path, Path::new("/tmp/project/src/main.ts"));
    }

    #[test]
    fn rejects_parent_escape() {
        let err = normalize_child_path(Path::new("/tmp/project"), Path::new("../secret.txt"))
            .unwrap_err();
        assert_eq!(err.code, "path_outside_workspace");
    }
}
