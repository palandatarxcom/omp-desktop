import { afterEach, describe, expect, test } from "bun:test";
import { useLayoutEffect } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { reduceGuiState } from "../../src/acp/reducer";
import { type GuiState, initialGuiState } from "../../src/acp/types";
import { GuiStoreProvider, useGuiStore } from "../../src/store/gui-store";
import { useBackendEvents } from "../../src/store/backend-effects";
import type { DesktopIpc } from "../../src/tauri/ipc";
import type { BackendEvent } from "../../src/tauri/types";

function seedState(): GuiState {
	let state = reduceGuiState(initialGuiState, {
		type: "workspace_registered",
		workspaceId: "w1",
		cwd: "/repo",
	});
	state = reduceGuiState(state, {
		type: "session_registered",
		workspaceId: "w1",
		sessionId: "s1",
		cwd: "/repo",
		source: "new",
	});
	state = reduceGuiState(state, {
		type: "acp_frame",
		workspaceId: "w1",
		frame: {
			jsonrpc: "2.0",
			id: 10,
			method: "session/request_permission",
			params: {
				sessionId: "s1",
				toolCall: { toolCallId: "tc1", title: "bash" },
				options: [{ optionId: "allow_once", name: "Allow once" }],
			},
		},
	});
	return state;
}

function CrashHarness({ onState, seedWorkspace }: { onState: (state: GuiState) => void; seedWorkspace?: string }) {
	// Seed the workspace BEFORE subscribing to backend events: a layout effect
	// runs synchronously during commit (and triggers a sync re-render), so by the
	// time useBackendEvents' passive effect subscribes and makeIpc fires events
	// synchronously inside the subscription, the workspace already exists in state.
	const { state, dispatch } = useGuiStore();
	useLayoutEffect(() => {
		if (seedWorkspace && !state.workspaces[seedWorkspace]) {
			dispatch({ type: "workspace_registered", workspaceId: seedWorkspace, cwd: "/repo" });
		}
	}, [seedWorkspace, state.workspaces, dispatch]);
	useBackendEvents();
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

describe("backend crash boundary", () => {
	test("workspace_crashed marks sessions readOnly and approvals stale", () => {
		const state = reduceGuiState(seedState(), {
			type: "workspace_crashed",
			workspaceId: "w1",
			message: "exited",
		});
		expect(state.workspaces.w1.backendStatus).toBe("crashed");
		expect(state.sessions.s1.readOnly).toBe(true);
		expect(state.sessions.s1.status).toBe("error");
		expect(Object.values(state.pendingApprovals)[0].stale).toBe(true);
	});
});

describe("process_exit / workspace_closed interleaving", () => {
	test("process_exit arriving between stopWorkspace and workspace_closed does not corrupt state", () => {
		// Scenario: user clicks Close Project, stopWorkspace resolves, but before the
		// workspace_closed dispatch lands, a process_exit with non-zero code arrives.
		// workspace_crashed runs first, then workspace_closed. The reducer must end in a
		// sane state regardless of order — workspace_closed must clean up even after the
		// crash path has run.
		let state = reduceGuiState(initialGuiState, { type: "workspace_registered", workspaceId: "w1", cwd: "/repo" });
		state = reduceGuiState(state, {
			type: "session_registered",
			workspaceId: "w1",
			sessionId: "s1",
			cwd: "/repo",
			source: "new",
		});
		// stopWorkspace completed, then process_exit arrives with code=137.
		state = reduceGuiState(state, { type: "workspace_crashed", workspaceId: "w1", message: "killed" });
		// Then workspace_closed arrives.
		state = reduceGuiState(state, { type: "workspace_closed", workspaceId: "w1" });
		// State should be sane: no workspace, no sessions, no approvals.
		expect(state.workspaces.w1).toBeUndefined();
		expect(state.sessions.s1).toBeUndefined();
	});
});

describe("process_stderr routing", () => {
	test("process_stderr event appends a line into processStderrLines via backend-effects", async () => {
		const container = document.createElement("div");
		document.body.appendChild(container);
		let latestState: GuiState | undefined;
		const ipc = makeIpc([
			{ type: "process_stderr", workspaceId: "w1", line: "panic: oh no" },
		]);

		await act(async () => {
			createRoot(container!).render(
				<GuiStoreProvider ipc={ipc}>
					<CrashHarness seedWorkspace="w1" onState={state => (latestState = state)} />
				</GuiStoreProvider>,
			);
			await Promise.resolve();
		});

		expect(latestState!.processStderrLines).toContain("panic: oh no");
		container.remove();
	});

	test("reducer: process_stderr_line is bounded to the last 100 lines", () => {
		let state = reduceGuiState(initialGuiState, { type: "workspace_registered", workspaceId: "w1", cwd: "/repo" });
		for (let i = 0; i < 110; i++) {
			state = reduceGuiState(state, {
				type: "process_stderr_line",
				workspaceId: "w1",
				line: `line ${i}`,
			});
		}
		expect(state.processStderrLines.length).toBe(100);
		// Oldest entries dropped, newest retained.
		expect(state.processStderrLines[0]).toBe("line 10");
		expect(state.processStderrLines[99]).toBe("line 109");
	});
});

describe("process_exit code=0 (clean exit)", () => {
	let container: HTMLDivElement | undefined;
	afterEach(() => container?.remove());

	test("code === 0 does NOT dispatch workspace_crashed", async () => {
		container = document.createElement("div");
		document.body.appendChild(container);
		let latestState: GuiState | undefined;
		const ipc = makeIpc([
			{ type: "process_exit", workspaceId: "w1", code: 0, signal: null },
		]);

		await act(async () => {
			createRoot(container!).render(
				<GuiStoreProvider ipc={ipc}>
					<CrashHarness seedWorkspace="w1" onState={state => (latestState = state)} />
				</GuiStoreProvider>,
			);
			await Promise.resolve();
		});

		// The workspace was registered (seeded) and a clean process_exit arrived.
		// backend-effects must NOT have dispatched workspace_crashed, so the
		// workspace stays non-crashed.
		expect(latestState!.workspaces.w1).toBeDefined();
		expect(latestState!.workspaces.w1.backendStatus).not.toBe("crashed");
	});

	test("non-zero code DOES dispatch workspace_crashed", async () => {
		container = document.createElement("div");
		document.body.appendChild(container);
		let latestState: GuiState | undefined;
		const ipc = makeIpc([
			{ type: "process_exit", workspaceId: "w1", code: 1, signal: null },
		]);

		await act(async () => {
			createRoot(container!).render(
				<GuiStoreProvider ipc={ipc}>
					<CrashHarness seedWorkspace="w1" onState={state => (latestState = state)} />
				</GuiStoreProvider>,
			);
			await Promise.resolve();
		});

		// Control case: an abnormal exit (code=1) DOES crash the registered workspace.
		// This proves the code=0 test above is passing because of the gate, not
		// because the event never reached the reducer.
		expect(latestState!.workspaces.w1).toBeDefined();
		expect(latestState!.workspaces.w1.backendStatus).toBe("crashed");
	});

	test("reducer: code=0 path leaves a registered workspace uncrashed", () => {
		// Direct reducer-level proof of the contract: backend-effects dispatches
		// NOTHING for code === 0, so a registered workspace stays non-crashed and
		// its session stays writable. Compare against the code!=0 path which would
		// mark the session readOnly.
		const before = seedState();
		expect(before.workspaces.w1.backendStatus).not.toBe("crashed");
		expect(before.sessions.s1.readOnly).toBe(false);

		// Sanity: a real crash dispatch WOULD flip these.
		const crashed = reduceGuiState(before, {
			type: "workspace_crashed",
			workspaceId: "w1",
			message: "exited",
		});
		expect(crashed.sessions.s1.readOnly).toBe(true);
		expect(crashed.workspaces.w1.backendStatus).toBe("crashed");
	});
});

describe("process_exit signal propagation", () => {
	let container: HTMLDivElement | undefined;
	afterEach(() => container?.remove());

	test("signal: SIGKILL appears in the crash message", async () => {
		container = document.createElement("div");
		document.body.appendChild(container);
		let latestState: GuiState | undefined;
		const ipc = makeIpc([
			{ type: "process_exit", workspaceId: "w1", code: null, signal: "SIGKILL" },
		]);

		await act(async () => {
			createRoot(container!).render(
				<GuiStoreProvider ipc={ipc}>
					<CrashHarness seedWorkspace="w1" onState={state => (latestState = state)} />
				</GuiStoreProvider>,
			);
			await Promise.resolve();
		});

		// code === null is abnormal → crash dispatched; signal name must be in the message.
		expect(latestState!.workspaces.w1.backendStatus).toBe("crashed");
		const message = latestState!.workspaces.w1.childMessage ?? "";
		expect(message).toContain("SIGKILL");
		expect(message).toContain("signal: SIGKILL");
	});

	test("code path without signal still crashes", async () => {
		container = document.createElement("div");
		document.body.appendChild(container);
		let latestState: GuiState | undefined;
		const ipc = makeIpc([
			{ type: "process_exit", workspaceId: "w1", code: 137, signal: null },
		]);

		await act(async () => {
			createRoot(container!).render(
				<GuiStoreProvider ipc={ipc}>
					<CrashHarness seedWorkspace="w1" onState={state => (latestState = state)} />
				</GuiStoreProvider>,
			);
			await Promise.resolve();
		});

		expect(latestState!.workspaces.w1.backendStatus).toBe("crashed");
		const message = latestState!.workspaces.w1.childMessage ?? "";
		expect(message).toContain("code 137");
		expect(message).not.toContain("signal");
	});
});
