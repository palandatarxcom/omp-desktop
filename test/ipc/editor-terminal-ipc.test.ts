import { describe, expect, test } from "bun:test";
import { createDesktopIpc, type IpcAdapter } from "../../src/tauri/ipc";

function createRecordingAdapter() {
	const calls: Array<{ command: string; args?: Record<string, unknown> }> = [];
	const adapter: IpcAdapter = {
		invoke: async (command, args) => {
			calls.push({ command, args });
			if (command === "read_workspace_file") return { content: "hello", revision: "sha256:abc" } as never;
			if (command === "write_workspace_file") return { revision: "sha256:def" } as never;
			if (command === "list_workspace_files") return [{ path: "src", isDir: true }] as never;
			if (command === "terminal_create") return { shell: "/bin/zsh", pid: 1234 } as never;
			return undefined as never;
		},
		listen: async () => () => undefined,
	};
	return { adapter, calls };
}

describe("editor and terminal IPC", () => {
	test("maps file commands", async () => {
		const { adapter, calls } = createRecordingAdapter();
		const ipc = createDesktopIpc(adapter);
		expect(await ipc.readWorkspaceFile({ workspaceId: "w1", path: "a.ts" })).toEqual({
			content: "hello",
			revision: "sha256:abc",
		});
		expect(
			await ipc.writeWorkspaceFile({
				workspaceId: "w1",
				path: "a.ts",
				content: "next",
				expectedRevision: "sha256:abc",
			}),
		).toEqual({ revision: "sha256:def" });
		expect(await ipc.listWorkspaceFiles({ workspaceId: "w1", path: "src" })).toEqual([{ path: "src", isDir: true }]);
		expect(calls).toEqual([
			{ command: "read_workspace_file", args: { request: { workspaceId: "w1", path: "a.ts" } } },
			{
				command: "write_workspace_file",
				args: { request: { workspaceId: "w1", path: "a.ts", content: "next", expectedRevision: "sha256:abc" } },
			},
			{ command: "list_workspace_files", args: { request: { workspaceId: "w1", path: "src" } } },
		]);
	});

	test("maps terminal commands", async () => {
		const { adapter, calls } = createRecordingAdapter();
		const ipc = createDesktopIpc(adapter);
		expect(await ipc.terminalCreate({ workspaceId: "w1", tabId: "tab-1", cols: 80, rows: 24 })).toEqual({
			shell: "/bin/zsh",
			pid: 1234,
		});
		await ipc.terminalInput({ workspaceId: "w1", tabId: "tab-1", data: "echo hi\n" });
		await ipc.terminalResize({ workspaceId: "w1", tabId: "tab-1", cols: 100, rows: 30 });
		await ipc.terminalClose({ workspaceId: "w1", tabId: "tab-1" });
		expect(calls).toEqual([
			{ command: "terminal_create", args: { request: { workspaceId: "w1", tabId: "tab-1", cols: 80, rows: 24 } } },
			{ command: "terminal_input", args: { request: { workspaceId: "w1", tabId: "tab-1", data: "echo hi\n" } } },
			{ command: "terminal_resize", args: { request: { workspaceId: "w1", tabId: "tab-1", cols: 100, rows: 30 } } },
			{ command: "terminal_close", args: { request: { workspaceId: "w1", tabId: "tab-1" } } },
		]);
	});
});
