import { describe, expect, test } from "bun:test";
import { createDesktopIpc, type IpcAdapter } from "../../src/tauri/ipc";

function createRecordingAdapter(): {
	adapter: IpcAdapter;
	calls: Array<{ command: string; args?: Record<string, unknown> }>;
} {
	const calls: Array<{ command: string; args?: Record<string, unknown> }> = [];
	const adapter: IpcAdapter = {
		invoke: async (command, args) => {
			calls.push({ command, args });
			return undefined as never;
		},
		listen: async () => () => undefined,
	};
	return { adapter, calls };
}

describe("JSON-RPC id IPC mapping", () => {
	test("acpRespond preserves string ids", async () => {
		const { adapter, calls } = createRecordingAdapter();
		const ipc = createDesktopIpc(adapter);
		await ipc.acpRespond("w1", "perm-1", { outcome: "cancelled" });
		expect(calls).toEqual([
			{
				command: "acp_respond",
				args: { request: { workspaceId: "w1", id: "perm-1", result: { outcome: "cancelled" } } },
			},
		]);
	});

	test("acpRespond preserves numeric ids", async () => {
		const { adapter, calls } = createRecordingAdapter();
		const ipc = createDesktopIpc(adapter);
		await ipc.acpRespond("w1", 10, { outcome: "selected", optionId: "allow" });
		expect(calls[0].args).toEqual({
			request: { workspaceId: "w1", id: 10, result: { outcome: "selected", optionId: "allow" } },
		});
	});
});
