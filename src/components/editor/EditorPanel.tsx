import { useCallback, useEffect, useState } from "react";
import { useGuiStore } from "../../store/gui-store";
import { CodeMirrorEditor } from "./CodeMirrorEditor";
import { EditorTabStrip } from "./EditorTabStrip";
import { EditorToolbar } from "./EditorToolbar";
import { useEditorRuntime } from "./editor-runtime";

export function EditorPanel() {
	const { state, dispatch, ipc } = useGuiStore();
	const runtime = useEditorRuntime();
	const workspaceId = state.activeWorkspaceId;
	const workspace = workspaceId ? state.workspaces[workspaceId] : undefined;

	const openPaths = workspaceId ? (state.editor.openPathsByWorkspace[workspaceId] ?? []) : [];
	const selectedPath = workspaceId ? (state.editor.selectedPathByWorkspace[workspaceId] ?? null) : null;
	const dirtyPaths = workspaceId ? (state.editor.dirtyPathsByWorkspace[workspaceId] ?? []) : [];
	const changedPaths = workspaceId ? (state.editor.changedOnDiskPathsByWorkspace[workspaceId] ?? []) : [];

	const [loadError, setLoadError] = useState<string | null>(null);

	const buffer = workspaceId && selectedPath ? runtime.getBuffer(workspaceId, selectedPath) : undefined;

	const loadFile = useCallback(
		async (path: string) => {
			if (!workspaceId || !workspace) return;
			const existing = runtime.getBuffer(workspaceId, path);
			if (existing) return;
			runtime.setBuffer(workspaceId, path, {
				content: "",
				savedContent: "",
				revision: "",
				loading: true,
				saving: false,
			});
			try {
				const result = await ipc.readWorkspaceFile({ workspaceId, path });
				// Re-read the buffer: the user may have typed during the async read.
				// Only overwrite if it is still in the untouched loading state.
				const latest = runtime.getBuffer(workspaceId, path);
				if (latest?.loading && latest.content === "") {
					runtime.setBuffer(workspaceId, path, {
						content: result.content,
						savedContent: result.content,
						revision: result.revision,
						loading: false,
						saving: false,
					});
				} else if (latest) {
					// User typed during load — preserve their content and store the disk
					// version as savedContent/revision so the buffer is correctly marked dirty.
					// `changed: false` because the disk version is now known (not stale); the
					// conflict banner tells the user their buffer diverges from disk.
					runtime.setBuffer(workspaceId, path, {
						...latest,
						savedContent: result.content,
						revision: result.revision,
						loading: false,
						conflict: "File loaded from disk while you were editing; your input is preserved.",
					});
					dispatch({ type: "editor_file_changed_on_disk", workspaceId, path, changed: false });
				}
				setLoadError(null);
			} catch (error) {
				const message = error instanceof Error ? error.message : "Failed to load file";
				setLoadError(message);
			}
		},
		[workspaceId, workspace, ipc, runtime, dispatch],
	);

	useEffect(() => {
		if (workspaceId && selectedPath) {
			// loadFile is a useCallback whose closure captures workspaceId, and its
			// buffer writes are keyed by that captured workspaceId via runtime.setBuffer.
			// If the user switches workspaces mid-load, the async read still resolves
			// into the ORIGINAL workspace's buffer — never the newly-selected one — so
			// this is safe across workspace switches without a cancellation guard.
			void loadFile(selectedPath);
		}
	}, [workspaceId, selectedPath, loadFile]);

	const handleChangeForPath = (path: string) => (content: string) => {
		if (!workspaceId) return;
		runtime.updateContent(workspaceId, path, content);
		const buf = runtime.getBuffer(workspaceId, path);
		const wasDirty = dirtyPaths.includes(path);
		const isDirty = content !== buf?.savedContent;
		if (wasDirty !== isDirty) {
			dispatch({ type: "editor_buffer_marked_dirty", workspaceId, path, dirty: isDirty });
		}
	};

	const handleSaveForPath = (path: string) => async () => {
		if (!workspaceId) return;
		const buf = runtime.getBuffer(workspaceId, path);
		if (!buf) return;
		// Capture the exact content being written BEFORE the async save.
		// Reading buf.content after await would get stale closure content.
		const contentToSave = buf.content;
		runtime.setBuffer(workspaceId, path, { ...buf, saving: true });
		try {
			const result = await ipc.writeWorkspaceFile({
				workspaceId,
				path,
				content: contentToSave,
				expectedRevision: buf.revision || undefined,
			});
			// After save resolves, re-read the LATEST buffer — user may have typed during save.
			const latest = runtime.getBuffer(workspaceId, path);
			if (!latest) return;
			if (latest.content === contentToSave) {
				// No edits during save — fully mark saved.
				runtime.markSaved(workspaceId, path, contentToSave, result.revision);
				dispatch({ type: "editor_buffer_marked_dirty", workspaceId, path, dirty: false });
				dispatch({ type: "editor_file_changed_on_disk", workspaceId, path, changed: false });
			} else {
				// User typed during save. Only update savedContent/revision for what was
				// actually persisted; keep latest.content as the working buffer (still dirty).
				runtime.setBuffer(workspaceId, path, {
					...latest,
					savedContent: contentToSave,
					revision: result.revision,
					saving: false,
					conflict: undefined,
				});
				dispatch({ type: "editor_file_changed_on_disk", workspaceId, path, changed: false });
			}
		} catch (error) {
			const isConflict =
				error !== null && typeof error === "object" && "code" in error && error.code === "file_changed_on_disk";
			if (isConflict) {
				runtime.markConflict(workspaceId, path, "File changed on disk. Reload to see the latest version.");
				dispatch({ type: "editor_file_changed_on_disk", workspaceId, path, changed: true });
			} else {
				runtime.markConflict(workspaceId, path, error instanceof Error ? error.message : "Save failed");
			}
		}
	};

	const handleCloseTab = (path: string) => {
		if (!workspaceId) return;
		const isDirty = dirtyPaths.includes(path);
		if (isDirty && !window.confirm("Discard unsaved changes?")) return;
		dispatch({ type: "editor_tab_closed", workspaceId, path });
		runtime.removeBuffer(workspaceId, path);
	};

	if (!state.editor.open || !workspaceId || !workspace) return null;

	return (
		<aside className="editor-panel" aria-label="Editor">
			<header className="editor-header">
				<EditorTabStrip
					paths={openPaths}
					selectedPath={selectedPath}
					dirtyPaths={dirtyPaths}
					changedPaths={changedPaths}
					onSelect={path => dispatch({ type: "editor_tab_selected", workspaceId, path })}
					onClose={handleCloseTab}
				/>
				<EditorToolbar
					canSave={Boolean(buffer) && Boolean(buffer?.content !== buffer?.savedContent) && !buffer?.saving}
					expanded={state.editor.expanded}
					onSave={() => {
						if (selectedPath) void handleSaveForPath(selectedPath)();
					}}
					onToggleExpanded={() => dispatch({ type: "editor_panel_expanded_toggled" })}
					onHide={() => dispatch({ type: "editor_panel_visibility_set", open: false })}
				/>
			</header>
			{buffer?.conflict ? <div className="editor-conflict-banner">{buffer.conflict}</div> : null}
			{loadError ? <div className="editor-error-banner">{loadError}</div> : null}
			{openPaths.length > 0 ? (
				<div className="editor-views">
					{openPaths.map(path => {
						const buf = runtime.getBuffer(workspaceId, path);
						if (!buf) return null;
						const isActive = path === selectedPath;
						return (
							<div key={path} className="editor-view" style={{ display: isActive ? undefined : "none" }}>
								{buf.loading ? (
									<div className="editor-placeholder">Loading {path}…</div>
								) : (
									<CodeMirrorEditor
										path={path}
										content={buf.content}
										onChange={handleChangeForPath(path)}
										onSave={() => void handleSaveForPath(path)()}
									/>
								)}
							</div>
						);
					})}
				</div>
			) : (
				<div className="editor-placeholder">Select a file to edit</div>
			)}
		</aside>
	);
}
