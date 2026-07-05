import { describe, expect, test } from "bun:test";
import { createDesktopIpc, type IpcAdapter } from "../../src/tauri/ipc";

function createRecordingAdapter() {
	const calls: Array<{ command: string; args?: Record<string, unknown> }> = [];
	const adapter: IpcAdapter = {
		invoke: async (command, args) => {
			calls.push({ command, args });
			if (command === "locate_omp") {
				return { found: true, path: "omp", version: "16.3.4", searchedPaths: [] } as never;
			}
			return undefined as never;
		},
		listen: async () => () => undefined,
	};
	return { adapter, calls };
}

describe("desktop IPC", () => {
	test("maps locateOmp to locate_omp", async () => {
		const { adapter, calls } = createRecordingAdapter();
		const ipc = createDesktopIpc(adapter);
		const response = await ipc.locateOmp();
		expect(response).toEqual({ found: true, path: "omp", version: "16.3.4", searchedPaths: [] });
		expect(calls).toEqual([{ command: "locate_omp", args: undefined }]);
	});

	test("wraps ACP request payload", async () => {
		const { adapter, calls } = createRecordingAdapter();
		const ipc = createDesktopIpc(adapter);
		await ipc.acpRequest({ workspaceId: "w1", method: "initialize", params: { clientCapabilities: {} } });
		expect(calls[0]).toEqual({
			command: "acp_request",
			args: { request: { workspaceId: "w1", method: "initialize", params: { clientCapabilities: {} } } },
		});
	});
});
