import { ShellLayout } from "./components/layout/ShellLayout";
import { useBackendEvents } from "./store/backend-effects";
import { GuiStoreProvider } from "./store/gui-store";

function AppContent() {
	useBackendEvents();
	return <ShellLayout />;
}

export function App() {
	return (
		<GuiStoreProvider>
			<AppContent />
		</GuiStoreProvider>
	);
}
