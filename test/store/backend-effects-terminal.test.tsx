import { afterEach, describe, expect, test } from "bun:test";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { GuiStoreProvider, useGuiStore } from "../../src/store/gui-store";
import { useBackendEvents } from "../../src/store/backend-effects";
import type { DesktopIpc } from "../../src/tauri/ipc";
import type { BackendEvent } from "../../src/tauri/types";

function Harness({ onState }: { onState: (state: ReturnType<typeof useGuiStore>["state"]) => void }) {
	useBackendEvents();
	const { state } = useGuiStore();
	onState(state);
	return null;
}

function makeIpc(events: BackendEvent[]): DesktopIpc {
	return {
		locateOmp: async () => ({ found: false, message: "", searchedPaths: [] as string[] }),
		startWorkspace: async () => undefined,
		stopWorkspace: async () => undefined,
		restartWorkspace: async () => undefined,
		acpRequest: async () => undefined,
		acpRespond: async () => undefined,
		listWorkspaceFiles: async () => [],
		readWorkspaceFile: async () => ({ content: "", revision: "sha256:empty" }),
		writeWorkspaceFile: async () => ({ revision: "sha256:empty" }),
		terminalCreate: async () => ({ shell: "/bin/sh", pid: 1 }),
		terminalInput: async () => undefined,
		terminalResize: async () => undefined,
		terminalClose: async () => undefined,
		onBackendEvent: (handler: (event: BackendEvent) => void) => {
			events.forEach(handler);
			return Promise.resolve(() => undefined);
		},
	};
}

describe("backend-effects terminal routing", () => {
	let container: HTMLDivElement | undefined;
	afterEach(() => container?.remove());

	test("terminal_output emits runtime event and does not enter GuiState", async () => {
		container = document.createElement("div");
		document.body.appendChild(container);
		const received: unknown[] = [];
		window.addEventListener("omp-terminal-output", event => received.push((event as CustomEvent).detail), { once: true });
		let latestState: unknown;
		const ipc = makeIpc([{ type: "terminal_output", workspaceId: "w1", tabId: "tab-1", data: "hello" }]);

		await act(async () => {
			createRoot(container!).render(
				<GuiStoreProvider ipc={ipc}>
					<Harness onState={state => (latestState = state)} />
				</GuiStoreProvider>,
			);
			await Promise.resolve();
		});

		expect(received).toEqual([{ type: "terminal_output", workspaceId: "w1", tabId: "tab-1", data: "hello" }]);
		expect(JSON.stringify(latestState)).not.toContain("hello");
	});
});
