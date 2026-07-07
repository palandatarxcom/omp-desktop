import { useEffect, useRef } from "react";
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

const MIN_LEFT = 200;
const MAX_LEFT = 500;
const MIN_RIGHT = 240;
const MAX_RIGHT = 500;

function ResizeHandle({ side, onResize }: { side: "left" | "right"; onResize: (delta: number) => void }) {
	const startX = useRef(0);
	const dragging = useRef(false);
	return (
		<div
			className={`sidebar-resize-handle sidebar-resize-handle-${side}`}
			onPointerDown={e => {
				dragging.current = true;
				startX.current = e.clientX;
				e.currentTarget.setPointerCapture(e.pointerId);
			}}
			onPointerMove={e => {
				if (!dragging.current) return;
				const delta = e.clientX - startX.current;
				startX.current = e.clientX;
				onResize(side === "left" ? delta : -delta);
			}}
			onPointerUp={e => {
				dragging.current = false;
				e.currentTarget.releasePointerCapture(e.pointerId);
			}}
		/>
	);
}

function DesktopShell() {
	useGlobalPanelShortcuts();
	const { state, dispatch } = useGuiStore();
	const leftOpen = state.leftSidebarOpen;
	const rightOpen = state.rightSidebarOpen;
	const leftWidth = state.editor.leftSidebarWidth ?? 280;
	const rightWidth = state.editor.rightSidebarWidth ?? 340;

	const shellClass = `desktop-shell${!leftOpen ? " left-closed" : ""}${!rightOpen ? " right-closed" : ""}`;

	return (
		<div
			className={shellClass}
			style={
				{
					"--left-w": `${leftWidth}px`,
					"--right-w": `${rightWidth}px`,
				} as React.CSSProperties
			}
		>
			<TopToolbar />
			<WorkspaceTree />
			<ResizeHandle
				side="left"
				onResize={delta => {
					const next = Math.min(MAX_LEFT, Math.max(MIN_LEFT, leftWidth + delta));
					dispatch({ type: "left_sidebar_resized", width: next });
				}}
			/>
			<main className="center-workbench" aria-label="Agent workspace">
				<div className="center-top-region">
					<div className="chat-region">
						<ChatPane />
					</div>
					<EditorPanel />
				</div>
				<TerminalPanel />
			</main>
			<ResizeHandle
				side="right"
				onResize={delta => {
					const next = Math.min(MAX_RIGHT, Math.max(MIN_RIGHT, rightWidth + delta));
					dispatch({ type: "right_sidebar_resized", width: next });
				}}
			/>
			<RightSidebar />
			<PermissionDialog />
		</div>
	);
}

export function ShellLayout() {
	return <FirstRunGate shell={<DesktopShell />} />;
}
