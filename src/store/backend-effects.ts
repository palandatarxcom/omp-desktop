import { useEffect } from "react";
import type { GuiAction } from "../acp/reducer";
import { useGuiStore } from "./gui-store";

/** Typed bridge event for terminal output — avoids `any` on CustomEvent.detail. */
export type TerminalOutputBridge = {
	type: "terminal_output";
	workspaceId: string;
	tabId: string;
	data: string;
};

/**
 * Subscribes to backend lifecycle/ACP events and dispatches them into the GUI
 * store.
 *
 * Prototype limitation: this is a single global subscription that wires every
 * workspace's events into one reducer. Multi-workspace fan-out (per-workspace
 * subscription, filtering, or back-pressure) is intentionally deferred.
 */
export function useBackendEvents() {
	const { dispatch, ipc } = useGuiStore();
	useEffect(() => {
		let disposed = false;
		let unlisten: (() => void) | undefined;
		// Use async/await so the unlisten assignment and the disposed check happen
		// in the same microtask. The previous `.then(...)` form could leak the
		// listener if the component unmounted between promise resolution and the
		// assignment to `unlisten`.
		void (async () => {
			const cleanup = await ipc.onBackendEvent(event => {
				if (disposed) return;
				if (event.type === "workspace_status") {
					dispatch({
						type: "workspace_status",
						workspaceId: event.workspaceId,
						status: event.status,
						message: event.message,
					});
				}
				if (event.type === "acp_frame") {
					dispatch({ type: "acp_frame", workspaceId: event.workspaceId, frame: event.frame });
				}
				if (event.type === "terminal_exit") {
					dispatch({
						type: "terminal_tab_status",
						workspaceId: event.workspaceId,
						tabId: event.tabId,
						status: "exited",
						code: event.code,
					} satisfies GuiAction);
					return;
				}
				if (event.type === "terminal_output") {
					const bridge: TerminalOutputBridge = event;
					window.dispatchEvent(
						new window.CustomEvent<TerminalOutputBridge>("omp-terminal-output", { detail: bridge }),
					);
					return;
				}
				if (event.type === "process_exit") {
					// Only treat as crash if the exit was abnormal (non-zero or unknown).
					// A clean exit (code === 0) is expected from stop_workspace / closeProject
					// and must NOT mark the workspace as crashed. code === null (unknown) is
					// conservatively treated as abnormal.
					if (event.code !== 0) {
						const parts = [`code ${event.code ?? "unknown"}`];
						if (event.signal) parts.push(`signal: ${event.signal}`);
						dispatch({
							type: "workspace_crashed",
							workspaceId: event.workspaceId,
							message: `Process exited (${parts.join(", ")})`,
						});
					}
				}
				if (event.type === "process_stderr") {
					dispatch({ type: "process_stderr_line", workspaceId: event.workspaceId, line: event.line });
				}
			});
			if (disposed) {
				cleanup();
				return;
			}
			unlisten = cleanup;
		})();
		return () => {
			disposed = true;
			unlisten?.();
		};
	}, [dispatch, ipc]);
}
