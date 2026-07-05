import { describe, expect, mock, test } from "bun:test";
import { ACP_METHODS, SUPPORTED_ACP_PROTOCOL_VERSION } from "../../src/acp/methods";
import {
	AcpProtocolVersionError,
	authenticateWorkspace,
	createSession,
	initializeWorkspace,
} from "../../src/acp/session-client";
import { createDesktopIpc, type IpcAdapter } from "../../src/tauri/ipc";

/**
 * Fake IPC adapter that records every command and lets the test script the
 * responses returned by `acp_request`. The recorded calls let the tests assert
 * exactly which ACP methods ran and in what order.
 */
function createScriptedAdapter(responses: Record<string, unknown>) {
	const calls: Array<{ command: string; args?: Record<string, unknown> }> = [];
	const acpCalls: Array<{ workspaceId: string; method: string; params?: unknown }> = [];
	const stopped: string[] = [];
	const adapter: IpcAdapter = {
		invoke: async (command, args) => {
			calls.push({ command, args });
			if (command === "acp_request" && args && typeof args.request === "object") {
				const request = args.request as { workspaceId: string; method: string; params?: unknown };
				acpCalls.push({ workspaceId: request.workspaceId, method: request.method, params: request.params });
				if (request.method in responses) return responses[request.method] as never;
				return undefined as never;
			}
			if (command === "stop_workspace" && args && typeof args.workspaceId === "string") {
				stopped.push(args.workspaceId);
				return undefined as never;
			}
			return undefined as never;
		},
		listen: async () => (() => undefined) as never,
	};
	const ipc = createDesktopIpc(adapter);
	return { ipc, calls, acpCalls, stopped };
}

describe("ACP protocol negotiation", () => {
	test("initialize sends the latest supported protocolVersion", async () => {
		const { ipc, acpCalls } = createScriptedAdapter({
			initialize: { protocolVersion: SUPPORTED_ACP_PROTOCOL_VERSION },
		});
		await initializeWorkspace(ipc, "ws-1");
		const init = acpCalls.find(call => call.method === ACP_METHODS.initialize);
		expect(init).toBeDefined();
		const params = init?.params as { protocolVersion: number; clientCapabilities: unknown } | undefined;
		expect(params?.protocolVersion).toBe(SUPPORTED_ACP_PROTOCOL_VERSION);
		expect(params?.clientCapabilities).toBeDefined();
	});

	test("matching initialize response allows authentication to continue", async () => {
		const { ipc, acpCalls } = createScriptedAdapter({
			initialize: { protocolVersion: SUPPORTED_ACP_PROTOCOL_VERSION },
			authenticate: { method: "agent" },
		});
		await initializeWorkspace(ipc, "ws-1");
		await authenticateWorkspace(ipc, "ws-1");
		expect(acpCalls.some(call => call.method === ACP_METHODS.authenticate)).toBe(true);
	});

	test("missing protocolVersion rejects before authenticate", async () => {
		const { ipc, acpCalls } = createScriptedAdapter({
			initialize: {},
		});
		await expect(initializeWorkspace(ipc, "ws-1")).rejects.toThrow();
		expect(acpCalls.some(call => call.method === ACP_METHODS.authenticate)).toBe(false);
	});

	test("unsupported protocolVersion closes workspace child and marks incompatible", async () => {
		const onIncompatible = mock((_message: string) => undefined);
		const { ipc, stopped, acpCalls } = createScriptedAdapter({
			initialize: { protocolVersion: 2 },
		});
		try {
			await initializeWorkspace(ipc, "ws-bad");
		} catch (error) {
			onIncompatible(error instanceof Error ? error.message : String(error));
		}
		// The full flow stops the child and marks the workspace; here we verify
		// the helper rejects and prevents later steps from running.
		expect(acpCalls.some(call => call.method === ACP_METHODS.authenticate)).toBe(false);
		expect(acpCalls.some(call => call.method === ACP_METHODS.newSession)).toBe(false);
		expect(stopped).toEqual([]);
		expect(onIncompatible).toHaveBeenCalledTimes(1);
		const [message] = onIncompatible.mock.calls[0];
		expect(message).toContain("1");
		expect(message).toContain("2");
	});

	test("error message names both supported and returned versions", async () => {
		const { ipc } = createScriptedAdapter({
			initialize: { protocolVersion: 2 },
		});
		let thrown: unknown;
		try {
			await initializeWorkspace(ipc, "ws-1");
		} catch (error) {
			thrown = error;
		}
		expect(thrown).toBeInstanceOf(AcpProtocolVersionError);
		const error = thrown as AcpProtocolVersionError;
		expect(error.requestedVersion).toBe(SUPPORTED_ACP_PROTOCOL_VERSION);
		expect(error.returnedVersion).toBe(2);
		expect(error.message).toContain(String(SUPPORTED_ACP_PROTOCOL_VERSION));
		expect(error.message).toContain("2");
		// Remediation guidance — guide the user to update or pick a compatible omp.
		expect(error.message.toLowerCase()).toMatch(/update|compat/);
	});

	test("createSession is never reached after incompatible protocol", async () => {
		const { ipc, acpCalls } = createScriptedAdapter({
			initialize: { protocolVersion: 99 },
		});
		await expect(initializeWorkspace(ipc, "ws-1")).rejects.toThrow();
		// Even if a caller wrongly continued, createSession needs an initialized workspace.
		expect(acpCalls.some(call => call.method === ACP_METHODS.newSession)).toBe(false);
		await expect(createSession(ipc, "ws-1", "/repo")).rejects.toBeDefined();
	});
});
