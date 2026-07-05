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
				runtime.setBuffer(workspaceId, path, {
					content: result.content,
					savedContent: result.content,
					revision: result.revision,
					loading: false,
					saving: false,
				});
				setLoadError(null);
			} catch (error) {
				const message = error instanceof Error ? error.message : "Failed to load file";
				setLoadError(message);
				runtime.removeBuffer(workspaceId, path);
			}
		},
		[workspaceId, workspace, ipc, runtime],
	);

	useEffect(() => {
		if (workspaceId && selectedPath) {
			void loadFile(selectedPath);
		}
	}, [workspaceId, selectedPath, loadFile]);

	const handleChange = (content: string) => {
		if (!workspaceId || !selectedPath) return;
		runtime.updateContent(workspaceId, selectedPath, content);
		const wasDirty = dirtyPaths.includes(selectedPath);
		const isDirty = content !== buffer?.savedContent;
		if (wasDirty !== isDirty) {
			dispatch({ type: "editor_buffer_marked_dirty", workspaceId, path: selectedPath, dirty: isDirty });
		}
	};

	const handleSave = async () => {
		if (!workspaceId || !selectedPath || !buffer) return;
		runtime.setBuffer(workspaceId, selectedPath, { ...buffer, saving: true });
		try {
			const result = await ipc.writeWorkspaceFile({
				workspaceId,
				path: selectedPath,
				content: buffer.content,
				expectedRevision: buffer.revision || undefined,
			});
			// Read latest content from runtime — user may have typed during the async save.
			const latestContent = runtime.getBuffer(workspaceId, selectedPath)?.content ?? buffer.content;
			runtime.markSaved(workspaceId, selectedPath, latestContent, result.revision);
			dispatch({ type: "editor_buffer_marked_dirty", workspaceId, path: selectedPath, dirty: false });
			dispatch({ type: "editor_file_changed_on_disk", workspaceId, path: selectedPath, changed: false });
		} catch (error) {
			const code =
				error && typeof error === "object" && "code" in error ? String((error as { code: unknown }).code) : "";
			if (code === "file_changed_on_disk") {
				runtime.markConflict(workspaceId, selectedPath, "File changed on disk. Reload to see the latest version.");
				dispatch({ type: "editor_file_changed_on_disk", workspaceId, path: selectedPath, changed: true });
			} else {
				runtime.markConflict(workspaceId, selectedPath, error instanceof Error ? error.message : "Save failed");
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
					onSave={() => void handleSave()}
					onToggleExpanded={() => dispatch({ type: "editor_panel_expanded_toggled" })}
					onHide={() => dispatch({ type: "editor_panel_visibility_set", open: false })}
				/>
			</header>
			{buffer?.conflict ? <div className="editor-conflict-banner">{buffer.conflict}</div> : null}
			{loadError ? <div className="editor-error-banner">{loadError}</div> : null}
			{buffer && selectedPath ? (
				<CodeMirrorEditor
					path={selectedPath}
					content={buffer.content}
					onChange={handleChange}
					onSave={() => void handleSave()}
				/>
			) : (
				<div className="editor-placeholder">Select a file to edit</div>
			)}
		</aside>
	);
}
