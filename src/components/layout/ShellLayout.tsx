import { useEffect } from "react";
import { useGuiStore } from "../../store/gui-store";
import { ChatPane } from "../chat/ChatPane";
import { EditorPanel } from "../editor/EditorPanel";
import { FirstRunGate } from "../onboarding/FirstRunGate";
import { PermissionDialog } from "../permissions/PermissionDialog";
import { TerminalPanel } from "../terminal/TerminalPanel";
import { RightSidebar } from "./RightSidebar";
import { TopToolbar } from "./TopToolbar";
import { WorkspaceTree } from "./WorkspaceTree";

function useGlobalPanelShortcuts() {
	const { dispatch } = useGuiStore();
	useEffect(() => {
		const onKeyDown = (event: KeyboardEvent) => {
			const mod = event.metaKey || event.ctrlKey;
			if (!mod) return;
			if (event.shiftKey && event.key.toLowerCase() === "e") {
				event.preventDefault();
				dispatch({ type: "editor_panel_toggled" });
			}
			if (!event.shiftKey && event.key.toLowerCase() === "j") {
				event.preventDefault();
				dispatch({ type: "terminal_panel_toggled" });
			}
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [dispatch]);
}

function DesktopShell() {
	useGlobalPanelShortcuts();
	return (
		<div className="desktop-shell">
			<TopToolbar />
			<WorkspaceTree />
			<main className="center-workbench" aria-label="Agent workspace">
				<div className="center-top-region">
					<div className="chat-region">
						<ChatPane />
					</div>
					<EditorPanel />
				</div>
				<TerminalPanel />
			</main>
			<RightSidebar />
			<PermissionDialog />
		</div>
	);
}

export function ShellLayout() {
	return <FirstRunGate shell={<DesktopShell />} />;
}
