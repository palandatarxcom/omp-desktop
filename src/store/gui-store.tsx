import { createContext, type ReactNode, useContext, useMemo, useReducer } from "react";
import { type GuiAction, reduceGuiState } from "../acp/reducer";
import { type GuiState, initialGuiState } from "../acp/types";
import { EditorRuntimeProvider } from "../components/editor/editor-runtime";
import { TerminalRuntimeProvider } from "../components/terminal/terminal-runtime";
import { createDesktopIpc, type DesktopIpc } from "../tauri/ipc";

type GuiStore = {
	state: GuiState;
	dispatch: React.Dispatch<GuiAction>;
	ipc: DesktopIpc;
};

const GuiStoreContext = createContext<GuiStore | null>(null);

export function GuiStoreProvider({ children, ipc: providedIpc }: { children: ReactNode; ipc?: DesktopIpc }) {
	const [state, dispatch] = useReducer(reduceGuiState, initialGuiState);
	const defaultIpc = useMemo(() => createDesktopIpc(), []);
	const ipc = providedIpc ?? defaultIpc;
	const value = useMemo(() => ({ state, dispatch, ipc }), [state, ipc]);
	return (
		<GuiStoreContext.Provider value={value}>
			<TerminalRuntimeProvider>
				<EditorRuntimeProvider>{children}</EditorRuntimeProvider>
			</TerminalRuntimeProvider>
		</GuiStoreContext.Provider>
	);
}

export function useGuiStore(): GuiStore {
	const value = useContext(GuiStoreContext);
	if (!value) throw new Error("useGuiStore must be used inside GuiStoreProvider");
	return value;
}
