import { useCallback, useEffect, useState } from "react";
import { useGuiStore } from "../../store/gui-store";
import type { FileEntry } from "../../tauri/types";
import { type FileTreeEntry, FileTreeNode } from "./FileTreeNode";

export function FileTree() {
	const { state, dispatch, ipc } = useGuiStore();
	const workspaceId = state.activeWorkspaceId;
	const workspace = workspaceId ? state.workspaces[workspaceId] : undefined;
	const expanded = workspaceId ? (state.files.expandedPathsByWorkspace[workspaceId] ?? []) : [];

	const [childrenByDir, setChildrenByDir] = useState<Record<string, FileEntry[]>>({});

	const loadChildren = useCallback(
		async (dirPath: string | undefined) => {
			if (!workspaceId || !workspace) return;
			const key = dirPath ?? "";
			try {
				const entries = await ipc.listWorkspaceFiles({ workspaceId, path: dirPath });
				setChildrenByDir(prev => ({ ...prev, [key]: entries }));
			} catch {
				// ignore — tree shows nothing for failed loads
			}
		},
		[workspaceId, workspace, ipc],
	);

	// Clear stale directory listings when switching workspaces so late responses from the previous workspace don't overwrite the new one's tree.
	// biome-ignore lint/correctness/useExhaustiveDependencies: workspaceId is intentionally the only dep — we want to clear on workspace switch
	useEffect(() => {
		setChildrenByDir({});
	}, [workspaceId]);

	useEffect(() => {
		if (workspaceId && workspace) {
			void loadChildren(undefined);
		}
	}, [workspaceId, workspace, loadChildren]);

	const handleToggle = (path: string) => {
		if (!workspaceId) return;
		dispatch({ type: "files_tree_toggle_expanded", workspaceId, path });
		if (!childrenByDir[path]) {
			void loadChildren(path);
		}
	};

	const handleOpenFile = (path: string) => {
		if (!workspaceId) return;
		dispatch({ type: "editor_tab_opened", workspaceId, path });
	};

	if (!workspaceId || !workspace) {
		return <div className="file-tree-empty">No workspace selected</div>;
	}

	const rootEntries: FileTreeEntry[] = (childrenByDir[""] ?? []).map(e => ({ path: e.path, isDir: e.isDir }));

	return (
		<div className="file-tree">
			{rootEntries.map(entry => {
				const isExpanded = expanded.includes(entry.path);
				const children = isExpanded && entry.isDir ? (childrenByDir[entry.path] ?? []) : [];
				return (
					<div key={entry.path}>
						<FileTreeNode
							entry={entry}
							depth={0}
							expanded={isExpanded}
							onToggle={handleToggle}
							onOpenFile={handleOpenFile}
						/>
						{isExpanded &&
							children.map(child => {
								const childPath = child.path;
								const childExpanded = expanded.includes(childPath);
								const grandchildren = childExpanded && child.isDir ? (childrenByDir[childPath] ?? []) : [];
								return (
									<div key={childPath}>
										<FileTreeNode
											entry={{ path: childPath, isDir: child.isDir }}
											depth={1}
											expanded={childExpanded}
											onToggle={handleToggle}
											onOpenFile={handleOpenFile}
										/>
										{childExpanded &&
											grandchildren.map(gc => (
												<FileTreeNode
													key={gc.path}
													entry={{ path: gc.path, isDir: gc.isDir }}
													depth={2}
													expanded={false}
													onToggle={handleToggle}
													onOpenFile={handleOpenFile}
												/>
											))}
									</div>
								);
							})}
					</div>
				);
			})}
		</div>
	);
}
