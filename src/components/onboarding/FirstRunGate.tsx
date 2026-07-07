import { open } from "@tauri-apps/plugin-dialog";
import { useEffect, useRef, useState } from "react";
import { useGuiStore } from "../../store/gui-store";
import { createWorkspaceId, openWorkspaceFlow } from "../../store/workspace-flow";
import { FirstRunScreen, type FirstRunState } from "./FirstRunScreen";

/**
 * Prototype limitation: `locateOmp` runs exactly once on mount. If the user
 * changes omp binary or opens another workspace after the gate is dismissed,
 * we never re-detect. Accepted for the prototype; a multi-workspace flow would
 * need to re-run detection per workspace boot.
 */
export function FirstRunGate({ shell }: { shell: React.ReactNode }) {
	const { state, dispatch, ipc } = useGuiStore();
	const dispatchRef = useRef(dispatch);
	dispatchRef.current = dispatch;
	const [ompPath, setOmpPath] = useState<string | undefined>();
	const [firstRun, setFirstRun] = useState<FirstRunState>({ kind: "checking" });
	useEffect(() => {
		let cancelled = false;
		void ipc.locateOmp().then(result => {
			if (cancelled) return;
			if (result.found) {
				setOmpPath(result.path);
				setFirstRun({ kind: "found", path: result.path, version: result.version, protocolVersion: 1 });
				dispatchRef.current({ type: "omp_detected", path: result.path, version: result.version });
			} else {
				setFirstRun({ kind: "missing", searchedPaths: result.searchedPaths });
			}
		});
		return () => {
			cancelled = true;
		};
	}, [ipc]);

	async function selectBinary() {
		const selected = await open({ directory: false, multiple: false });
		if (typeof selected !== "string") return;
		setFirstRun({ kind: "found", path: selected, version: "manual selection", protocolVersion: 1 });
		dispatch({ type: "omp_detected", path: selected, version: "manual selection" });
	}

	async function openWorkspace() {
		try {
			const selected = await open({ directory: true, multiple: false });
			if (typeof selected !== "string") return;
			// Avoid re-running bootstrap for an already-registered workspace.
			const existingId = createWorkspaceId(selected);
			if (state.workspaces[existingId]) {
				dispatch({ type: "workspace_selected", workspaceId: existingId });
				return;
			}
			await openWorkspaceFlow({ cwd: selected, ompPath, ipc, dispatch });
		} catch (error) {
			console.error("Failed to open workspace:", error);
			setFirstRun({
				kind: "workspace_error",
				message: error instanceof Error ? error.message : "Failed to open workspace",
			});
		}
	}

	const activeWorkspace = state.activeWorkspaceId ? state.workspaces[state.activeWorkspaceId] : undefined;
	if (activeWorkspace?.backendStatus === "incompatible_protocol") {
		return (
			<FirstRunScreen
				state={{
					kind: "workspace_error",
					message: activeWorkspace.childMessage ?? "Incompatible ACP protocol version",
				}}
				onSelectBinary={() => void selectBinary()}
				onOpenWorkspace={() => void openWorkspace()}
			/>
		);
	}
	if (state.activeWorkspaceId) return <>{shell}</>;
	return (
		<FirstRunScreen
			state={firstRun}
			onSelectBinary={() => void selectBinary()}
			onOpenWorkspace={() => void openWorkspace()}
		/>
	);
}
