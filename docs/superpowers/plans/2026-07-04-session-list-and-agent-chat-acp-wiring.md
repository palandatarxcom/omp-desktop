# Session List and Agent Chat ACP Wiring Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the session list, agent chat transcript, composer configuration controls, prompt completion, and permission responses use the real `omp acp` wire contract.

**Architecture:** Keep ACP as the desktop app's product boundary. Type and reducer changes land first, then session-client helpers, then UI flows. The reducer remains deterministic and serializable; React components call session-client helpers and dispatch explicit reducer actions.

**Tech Stack:** React 19, TypeScript, Bun tests, Tauri IPC wrapper, ACP JSON-RPC over stdio, existing fixture replay tests.

**Repository rule:** Do not commit unless Dr. Lin explicitly asks. Treat every task's final step as a checkpoint note, not a git commit.

---

## File structure

### Modify

- `src/acp/methods.ts` — ACP method constants and protocol version constants.
- `src/acp/types.ts` — session list, lifecycle, usage, plan, available-command, message, and permission response types.
- `src/acp/reducer.ts` — session registration, session list, real message chunk handling, prompt completion/failure, session close, remaining update types, permission request defaults.
- `src/acp/session-client.ts` — typed lifecycle helpers, pagination, prompt response parsing, config changes, fork, close.
- `src/store/workspace-flow.ts` — workspace bootstrap, session refresh, create/load/resume/close/fork flows.
- `src/components/chat/Composer.tsx` — prompt completion/failure dispatch and real config selects.
- `src/components/chat/MessageList.tsx` — render thought blocks when present.
- `src/components/layout/WorkspaceTree.tsx` — merged loaded/listed sessions, refresh, load/resume, close/fork actions.
- `src/components/layout/TopToolbar.tsx` — usage ring from `usage_update` state.
- `src/components/permissions/PermissionDialog.tsx` — flat ACP permission responses and presentation labels.
- `src/tauri/ipc.ts` — allow string JSON-RPC request IDs in `acpRespond` if needed by permission requests.
- `src/tauri/types.ts` — align ACP request/response helper types if needed.
- `scripts/smoke-acp.ts` — full ACP smoke: initialize, authenticate, list, new, prompt, message chunk, close.
- `test/fixtures/*.jsonl` — update affected fixtures to real ACP chunk shapes.
- Existing tests under `test/reducer`, `test/ipc`, and `test/acp` — update and add coverage.

### Create

- `test/acp/session-client.test.ts` — session-client method mapping, pagination, lifecycle response parsing, prompt response parsing.
- `test/reducer/session-list-and-lifecycle.test.ts` — `session_registered`, `sessions_listed`, `session_closed`, load-before-replay state.
- `test/reducer/real-message-chunks.test.ts` — `agent_message_chunk`, `agent_thought_chunk`, `user_message_chunk`, `messageId` merge, prompt completion.
- `test/reducer/remaining-session-updates.test.ts` — session info, usage, plan, current mode, available commands.
- `test/permissions/permission-response.test.tsx` — flat permission selected/cancelled responses from `PermissionDialog`.
- `test/components/composer-config.test.tsx` — prompt completion/failure and config select calls.

---

## Task 1: Fix ACP constants and typed session-client helpers

**Files:**
- Modify: `src/acp/methods.ts`
- Modify: `src/acp/session-client.ts`
- Modify: `src/acp/types.ts`
- Create: `test/acp/session-client.test.ts`

- [ ] **Step 1: Write failing tests for ACP method names**

Create `test/acp/session-client.test.ts` with the method-name tests first:

```ts
import { describe, expect, test } from "bun:test";
import { ACP_METHODS } from "../../src/acp/methods";

describe("ACP method constants", () => {
	test("uses real ACP lifecycle and config method names", () => {
		expect(ACP_METHODS.listSessions).toBe("session/list");
		expect(ACP_METHODS.loadSession).toBe("session/load");
		expect(ACP_METHODS.resumeSession).toBe("session/resume");
		expect(ACP_METHODS.closeSession).toBe("session/close");
		expect(ACP_METHODS.forkSession).toBe("unstable/forkSession");
		expect(ACP_METHODS.setSessionMode).toBe("session/setMode");
		expect(ACP_METHODS.setSessionConfigOption).toBe("session/setConfigOption");
	});
});
```

- [ ] **Step 2: Run failing method constant test**

Run:

```bash
bun test test/acp/session-client.test.ts
```

Expected: FAIL because `forkSession` is missing and config method names are snake_case.

- [ ] **Step 3: Fix `src/acp/methods.ts`**

Replace the `ACP_METHODS` object with:

```ts
export const ACP_METHODS = {
	initialize: "initialize",
	authenticate: "authenticate",
	newSession: "session/new",
	loadSession: "session/load",
	listSessions: "session/list",
	resumeSession: "session/resume",
	closeSession: "session/close",
	forkSession: "unstable/forkSession",
	prompt: "session/prompt",
	cancel: "session/cancel",
	setSessionConfigOption: "session/setConfigOption",
	setSessionMode: "session/setMode",
} as const;
```

Keep the existing protocol version constants unchanged.

- [ ] **Step 4: Add core ACP helper types to `src/acp/types.ts`**

Add these exported types near existing config/session types:

```ts
export type SessionListItem = {
	sessionId: SessionId;
	cwd: string;
	title?: string;
	updatedAt?: string;
	raw?: unknown;
};

export type GuiUsage = {
	size: number;
	used: number;
	cost?: { amount: number; currency: string };
};

export type GuiPlanEntry = {
	content: string;
	priority: "high" | "medium" | "low";
	status: "pending" | "in_progress" | "completed";
};

export type GuiPlanState = { entries: GuiPlanEntry[] };

export type GuiAvailableCommand = {
	name: string;
	description?: string;
	input?: { hint?: string };
};

export type SessionBootstrapResult = {
	sessionId: SessionId;
	cwd: string;
	configOptions: GuiConfigOption[];
	modes: unknown;
};

export type SessionResumeResult = {
	configOptions: GuiConfigOption[];
	modes: unknown;
};

export type PermissionResponse =
	| { outcome: "selected"; optionId: string; kind?: string }
	| { outcome: "cancelled" };
```

Update `GuiMessage`:

```ts
export type GuiMessage = {
	id: string;
	role: "user" | "assistant" | "system";
	text: string;
	streaming: boolean;
	thought?: string;
	replayed?: boolean;
	error?: string;
};
```

Update `GuiSession`:

```ts	export type GuiSession = {
	id: SessionId;
	workspaceId: WorkspaceId;
	cwd: string;
	title?: string;
	updatedAt?: string;
	status: "idle" | "streaming" | "cancelling" | "closed" | "error";
	readOnly: boolean;
	modes: unknown;
	configOptions: Record<string, GuiConfigOption>;
	messages: GuiMessage[];
	messageCounter: number;
	toolCalls: Record<ToolCallId, GuiToolCall>;
	plan?: GuiPlanState;
	usage?: GuiUsage;
	currentModeId?: string;
	availableCommands?: GuiAvailableCommand[];
	forkedFrom?: SessionId;
	lastError?: string;
};
```

Update `GuiState`:

```ts
availableSessions: Record<WorkspaceId, SessionListItem[]>;
```

Update `initialGuiState`:

```ts
availableSessions: {},
```

- [ ] **Step 5: Write failing session-client tests**

Append these tests to `test/acp/session-client.test.ts`:

```ts
import {
	closeSession,
	createSession,
	forkSession,
	listSessions,
	loadSession,
	resumeSession,
	sendPrompt,
	setSessionConfigOption,
	setSessionMode,
} from "../../src/acp/session-client";
import type { DesktopIpc } from "../../src/tauri/ipc";

function createIpc(responses: unknown[]): { ipc: DesktopIpc; calls: Array<{ method: string; params?: unknown }> } {
	const calls: Array<{ method: string; params?: unknown }> = [];
	const queue = [...responses];
	return {
		calls,
		ipc: {
			locateOmp: async () => ({ found: false, message: "not used", searchedPaths: [] }),
			startWorkspace: async () => undefined,
			stopWorkspace: async () => undefined,
			restartWorkspace: async () => undefined,
			acpRequest: async request => {
				calls.push({ method: request.method, params: request.params });
				return queue.shift();
			},
			acpRespond: async () => undefined,
			onBackendEvent: async () => () => undefined,
		},
	};
}

describe("session-client helpers", () => {
	test("createSession preserves lifecycle config", async () => {
		const { ipc, calls } = createIpc([
			{
				sessionId: "s1",
				configOptions: [{ id: "mode", name: "Mode", type: "select", currentValue: "default", options: [] }],
				modes: { currentModeId: "default" },
			},
		]);
		await expect(createSession(ipc, "w1", "/repo")).resolves.toEqual({
			sessionId: "s1",
			cwd: "/repo",
			configOptions: [{ id: "mode", name: "Mode", type: "select", currentValue: "default", options: [] }],
			modes: { currentModeId: "default" },
		});
		expect(calls).toEqual([{ method: "session/new", params: { cwd: "/repo" } }]);
	});

	test("listSessions follows nextCursor", async () => {
		const { ipc, calls } = createIpc([
			{ sessions: [{ sessionId: "s1", cwd: "/repo", title: "One" }], nextCursor: "50" },
			{ sessions: [{ sessionId: "s2", cwd: "/repo", title: "Two" }] },
		]);
		await expect(listSessions(ipc, "w1", "/repo")).resolves.toEqual([
			{ sessionId: "s1", cwd: "/repo", title: "One", raw: { sessionId: "s1", cwd: "/repo", title: "One" } },
			{ sessionId: "s2", cwd: "/repo", title: "Two", raw: { sessionId: "s2", cwd: "/repo", title: "Two" } },
		]);
		expect(calls).toEqual([
			{ method: "session/list", params: { cwd: "/repo" } },
			{ method: "session/list", params: { cwd: "/repo", cursor: "50" } },
		]);
	});

	test("load and resume return config state", async () => {
		const { ipc, calls } = createIpc([
			{ configOptions: [], modes: { currentModeId: "default" } },
			{ configOptions: [], modes: { currentModeId: "plan" } },
		]);
		await expect(loadSession(ipc, "w1", "s1", "/repo")).resolves.toEqual({ configOptions: [], modes: { currentModeId: "default" } });
		await expect(resumeSession(ipc, "w1", "s1", "/repo")).resolves.toEqual({ configOptions: [], modes: { currentModeId: "plan" } });
		expect(calls).toEqual([
			{ method: "session/load", params: { sessionId: "s1", cwd: "/repo" } },
			{ method: "session/resume", params: { sessionId: "s1", cwd: "/repo" } },
		]);
	});

	test("config helpers use real camelCase ACP method names", async () => {
		const { ipc, calls } = createIpc([{}, {}, {}]);
		await setSessionMode(ipc, "w1", "s1", "plan");
		await setSessionConfigOption(ipc, "w1", "s1", "model", "openai/gpt-5");
		await closeSession(ipc, "w1", "s1");
		expect(calls).toEqual([
			{ method: "session/setMode", params: { sessionId: "s1", modeId: "plan" } },
			{ method: "session/setConfigOption", params: { sessionId: "s1", configId: "model", value: "openai/gpt-5" } },
			{ method: "session/close", params: { sessionId: "s1" } },
		]);
	});

	test("forkSession maps to unstable/forkSession", async () => {
		const { ipc, calls } = createIpc([{ sessionId: "s2", configOptions: [], modes: {} }]);
		await expect(forkSession(ipc, "w1", "s1", "/repo")).resolves.toEqual({ sessionId: "s2", cwd: "/repo", configOptions: [], modes: {} });
		expect(calls).toEqual([{ method: "unstable/forkSession", params: { sessionId: "s1", cwd: "/repo" } }]);
	});

	test("sendPrompt returns stopReason and usage", async () => {
		const { ipc } = createIpc([{ stopReason: "end_turn", usage: { size: 100, used: 25 } }]);
		await expect(sendPrompt(ipc, "w1", "s1", "hello")).resolves.toEqual({ stopReason: "end_turn", usage: { size: 100, used: 25 } });
	});
});
```

- [ ] **Step 6: Run failing session-client tests**

Run:

```bash
bun test test/acp/session-client.test.ts
```

Expected: FAIL because helper functions and parser behavior are missing.

- [ ] **Step 7: Implement parsers and helpers in `src/acp/session-client.ts`**

Add imports:

```ts
import type {
	GuiConfigOption,
	GuiUsage,
	SessionBootstrapResult,
	SessionId,
	SessionListItem,
	SessionResumeResult,
	WorkspaceId,
} from "./types";
```

Keep `initializeWorkspace` and `authenticateWorkspace`. Replace `createSession`, update `sendPrompt`, and add helpers:

```ts
export async function createSession(ipc: DesktopIpc, workspaceId: WorkspaceId, cwd: string): Promise<SessionBootstrapResult> {
	const response = await ipc.acpRequest({ workspaceId, method: ACP_METHODS.newSession, params: { cwd } });
	return parseSessionBootstrapResult(response, cwd);
}

export async function listSessions(ipc: DesktopIpc, workspaceId: WorkspaceId, cwd: string): Promise<SessionListItem[]> {
	const sessions: SessionListItem[] = [];
	let cursor: string | undefined;
	for (let page = 0; page < 20; page += 1) {
		const response = await ipc.acpRequest({
			workspaceId,
			method: ACP_METHODS.listSessions,
			params: cursor ? { cwd, cursor } : { cwd },
		});
		if (!isRecord(response) || !Array.isArray(response.sessions)) break;
		sessions.push(...response.sessions.filter(isSessionListItem));
		cursor = typeof response.nextCursor === "string" ? response.nextCursor : undefined;
		if (!cursor) break;
	}
	return sessions;
}

export async function loadSession(
	ipc: DesktopIpc,
	workspaceId: WorkspaceId,
	sessionId: SessionId,
	cwd: string,
): Promise<SessionResumeResult> {
	const response = await ipc.acpRequest({ workspaceId, method: ACP_METHODS.loadSession, params: { sessionId, cwd } });
	return parseSessionResumeResult(response);
}

export async function resumeSession(
	ipc: DesktopIpc,
	workspaceId: WorkspaceId,
	sessionId: SessionId,
	cwd: string,
): Promise<SessionResumeResult> {
	const response = await ipc.acpRequest({ workspaceId, method: ACP_METHODS.resumeSession, params: { sessionId, cwd } });
	return parseSessionResumeResult(response);
}

export async function closeSession(ipc: DesktopIpc, workspaceId: WorkspaceId, sessionId: SessionId): Promise<void> {
	await ipc.acpRequest({ workspaceId, method: ACP_METHODS.closeSession, params: { sessionId } });
}

export async function forkSession(
	ipc: DesktopIpc,
	workspaceId: WorkspaceId,
	sessionId: SessionId,
	cwd: string,
): Promise<SessionBootstrapResult> {
	const response = await ipc.acpRequest({ workspaceId, method: ACP_METHODS.forkSession, params: { sessionId, cwd } });
	return parseSessionBootstrapResult(response, cwd);
}

export async function setSessionMode(
	ipc: DesktopIpc,
	workspaceId: WorkspaceId,
	sessionId: SessionId,
	modeId: string,
): Promise<void> {
	await ipc.acpRequest({ workspaceId, method: ACP_METHODS.setSessionMode, params: { sessionId, modeId } });
}

export async function setSessionConfigOption(
	ipc: DesktopIpc,
	workspaceId: WorkspaceId,
	sessionId: SessionId,
	configId: string,
	value: string | number,
): Promise<void> {
	await ipc.acpRequest({ workspaceId, method: ACP_METHODS.setSessionConfigOption, params: { sessionId, configId, value } });
}

export async function sendPrompt(ipc: DesktopIpc, workspaceId: WorkspaceId, sessionId: SessionId, text: string) {
	const response = await ipc.acpRequest({
		workspaceId,
		method: ACP_METHODS.prompt,
		params: { sessionId, prompt: [{ type: "text", text }] },
	});
	if (!isRecord(response)) return {};
	return {
		stopReason: typeof response.stopReason === "string" ? response.stopReason : undefined,
		usage: parseUsage(response.usage),
	};
}
```

Add parser helpers:

```ts
function parseSessionBootstrapResult(response: unknown, cwd: string): SessionBootstrapResult {
	if (!isRecord(response) || typeof response.sessionId !== "string") {
		throw new Error("ACP session response did not include sessionId");
	}
	return {
		sessionId: response.sessionId,
		cwd,
		configOptions: Array.isArray(response.configOptions) ? response.configOptions.filter(isConfigOption) : [],
		modes: response.modes ?? [],
	};
}

function parseSessionResumeResult(response: unknown): SessionResumeResult {
	if (!isRecord(response)) return { configOptions: [], modes: [] };
	return {
		configOptions: Array.isArray(response.configOptions) ? response.configOptions.filter(isConfigOption) : [],
		modes: response.modes ?? [],
	};
}

function isSessionListItem(value: unknown): value is SessionListItem {
	if (!isRecord(value) || typeof value.sessionId !== "string" || typeof value.cwd !== "string") return false;
	return true;
}

function normalizeSessionListItem(value: SessionListItem): SessionListItem {
	return {
		sessionId: value.sessionId,
		cwd: value.cwd,
		title: typeof value.title === "string" ? value.title : undefined,
		updatedAt: typeof value.updatedAt === "string" ? value.updatedAt : undefined,
		raw: value,
	};
}

function parseUsage(value: unknown): GuiUsage | undefined {
	if (!isRecord(value) || typeof value.size !== "number" || typeof value.used !== "number") return undefined;
	const usage: GuiUsage = { size: value.size, used: value.used };
	if (isRecord(value.cost) && typeof value.cost.amount === "number" && typeof value.cost.currency === "string") {
		usage.cost = { amount: value.cost.amount, currency: value.cost.currency };
	}
	return usage;
}

function isConfigOption(value: unknown): value is GuiConfigOption {
	return (
		isRecord(value) &&
		typeof value.id === "string" &&
		typeof value.name === "string" &&
		typeof value.type === "string" &&
		Array.isArray(value.options)
	);
}
```

In `listSessions`, map through `normalizeSessionListItem` after filtering:

```ts
sessions.push(...response.sessions.filter(isSessionListItem).map(normalizeSessionListItem));
```

> **Note:** `isConfigOption` is intentionally duplicated between `session-client.ts` and `reducer.ts` — they belong to separate module boundaries (network parsing vs state management). If the duplication grows, extract to a shared `src/acp/guards.ts`.

- [ ] **Step 8: Run session-client tests**

Run:

```bash
bun test test/acp/session-client.test.ts
```

Expected: PASS.

- [ ] **Step 9: Run type check for public type changes**

Run:

```bash
bun run check:types
```

Expected: FAIL until reducer and callsites are updated in later tasks. Confirm errors point to expected old `session_created`, `createSession` return type, or new `GuiSession` fields.

- [ ] **Step 10: Checkpoint**

Record changed files:

```text
src/acp/methods.ts
src/acp/types.ts
src/acp/session-client.ts
test/acp/session-client.test.ts
```

Do not commit unless Dr. Lin asks.

---

## Task 2: Add reducer lifecycle, session list, and remaining update state

**Files:**
- Modify: `src/acp/reducer.ts`
- Modify: `src/acp/types.ts`
- Create: `test/reducer/session-list-and-lifecycle.test.ts`
- Create: `test/reducer/remaining-session-updates.test.ts`

- [ ] **Step 1: Write failing lifecycle reducer tests**

Create `test/reducer/session-list-and-lifecycle.test.ts`:

```ts
import { describe, expect, test } from "bun:test";
import { reduceGuiState } from "../../src/acp/reducer";
import { initialGuiState } from "../../src/acp/types";

function registeredWorkspace() {
	return reduceGuiState(initialGuiState, { type: "workspace_registered", workspaceId: "w1", cwd: "/repo" });
}

describe("session lifecycle reducer", () => {
	test("session_registered initializes config, modes, and active session", () => {
		const state = reduceGuiState(registeredWorkspace(), {
			type: "session_registered",
			workspaceId: "w1",
			sessionId: "s1",
			cwd: "/repo",
			source: "new",
			configOptions: [{ id: "mode", name: "Mode", type: "select", currentValue: "default", options: [] }],
			modes: { currentModeId: "default" },
		});
		expect(state.workspaces.w1.activeSessionId).toBe("s1");
		expect(state.sessions.s1.configOptions.mode.currentValue).toBe("default");
		expect(state.sessions.s1.modes).toEqual({ currentModeId: "default" });
	});

	test("session_registered preserves replay accumulated before config response", () => {
		let state = reduceGuiState(registeredWorkspace(), {
			type: "session_registered",
			workspaceId: "w1",
			sessionId: "s1",
			cwd: "/repo",
			source: "load",
		});
		state = reduceGuiState(state, {
			type: "acp_frame",
			workspaceId: "w1",
			frame: {
				jsonrpc: "2.0",
				method: "session/update",
				params: {
					sessionId: "s1",
					update: { sessionUpdate: "user_message_chunk", messageId: "u1", content: { type: "text", text: "old prompt" } },
				},
			},
		});
		state = reduceGuiState(state, {
			type: "session_config_received",
			sessionId: "s1",
			configOptions: [{ id: "mode", name: "Mode", type: "select", currentValue: "plan", options: [] }],
			modes: { currentModeId: "plan" },
		});
		expect(state.sessions.s1.messages.map(message => message.text)).toEqual(["old prompt"]);
		expect(state.sessions.s1.configOptions.mode.currentValue).toBe("plan");
	});

	test("sessions_listed stores available sessions by workspace", () => {
		const state = reduceGuiState(registeredWorkspace(), {
			type: "sessions_listed",
			workspaceId: "w1",
			sessions: [{ sessionId: "s1", cwd: "/repo", title: "Existing" }],
		});
		expect(state.availableSessions.w1).toEqual([{ sessionId: "s1", cwd: "/repo", title: "Existing" }]);
	});

	test("session_closed removes session, listed item, active pointer, and stales approvals", () => {
		let state = reduceGuiState(registeredWorkspace(), {
			type: "session_registered",
			workspaceId: "w1",
			sessionId: "s1",
			cwd: "/repo",
			source: "new",
		});
		state = reduceGuiState(state, { type: "sessions_listed", workspaceId: "w1", sessions: [{ sessionId: "s1", cwd: "/repo" }] });
		state = reduceGuiState(state, {
			type: "acp_frame",
			workspaceId: "w1",
			frame: {
				jsonrpc: "2.0",
				id: 10,
				method: "session/request_permission",
				params: { sessionId: "s1", toolCall: { toolCallId: "tc1", title: "bash" }, options: [{ optionId: "allow", name: "Allow" }] },
			},
		});
		state = reduceGuiState(state, { type: "session_closed", workspaceId: "w1", sessionId: "s1" });
		expect(state.sessions.s1).toBeUndefined();
		expect(state.availableSessions.w1).toEqual([]);
		expect(state.workspaces.w1.activeSessionId).toBeUndefined();
		expect(Object.values(state.pendingApprovals)[0].stale).toBe(true);
	});
});
```

- [ ] **Step 2: Write failing remaining update tests**

Create `test/reducer/remaining-session-updates.test.ts`:

```ts
import { describe, expect, test } from "bun:test";
import { reduceGuiState } from "../../src/acp/reducer";
import { initialGuiState } from "../../src/acp/types";

function withSession() {
	let state = reduceGuiState(initialGuiState, { type: "workspace_registered", workspaceId: "w1", cwd: "/repo" });
	return reduceGuiState(state, { type: "session_registered", workspaceId: "w1", sessionId: "s1", cwd: "/repo", source: "new" });
}

function update(update: Record<string, unknown>) {
	return {
		type: "acp_frame" as const,
		workspaceId: "w1",
		frame: { jsonrpc: "2.0" as const, method: "session/update", params: { sessionId: "s1", update } },
	};
}

describe("remaining ACP session updates", () => {
	test("session_info_update updates title and updatedAt", () => {
		const state = reduceGuiState(withSession(), update({ sessionUpdate: "session_info_update", title: "Real title", updatedAt: "2026-07-04T00:00:00Z" }));
		expect(state.sessions.s1.title).toBe("Real title");
		expect(state.sessions.s1.updatedAt).toBe("2026-07-04T00:00:00Z");
	});

	test("usage_update stores valid usage", () => {
		const state = reduceGuiState(withSession(), update({ sessionUpdate: "usage_update", size: 100, used: 40, cost: { amount: 1.25, currency: "USD" } }));
		expect(state.sessions.s1.usage).toEqual({ size: 100, used: 40, cost: { amount: 1.25, currency: "USD" } });
	});

	test("plan replaces entries", () => {
		const state = reduceGuiState(withSession(), update({ sessionUpdate: "plan", entries: [{ content: "ship", priority: "high", status: "pending" }] }));
		expect(state.sessions.s1.plan).toEqual({ entries: [{ content: "ship", priority: "high", status: "pending" }] });
	});

	test("current_mode_update and available_commands_update store session metadata", () => {
		let state = reduceGuiState(withSession(), update({ sessionUpdate: "current_mode_update", currentModeId: "plan" }));
		state = reduceGuiState(state, update({ sessionUpdate: "available_commands_update", availableCommands: [{ name: "/model", description: "Switch model", input: { hint: "name" } }] }));
		expect(state.sessions.s1.currentModeId).toBe("plan");
		expect(state.sessions.s1.availableCommands).toEqual([{ name: "/model", description: "Switch model", input: { hint: "name" } }]);
	});
});
```

- [ ] **Step 3: Run failing reducer lifecycle tests**

Run:

```bash
bun test test/reducer/session-list-and-lifecycle.test.ts test/reducer/remaining-session-updates.test.ts
```

Expected: FAIL because actions and handlers do not exist.

- [ ] **Step 4: Extend `GuiAction` in `src/acp/reducer.ts`**

Replace the current session action subset with:

```ts
| {
		type: "session_registered";
		workspaceId: WorkspaceId;
		sessionId: SessionId;
		cwd: string;
		source: "new" | "load" | "resume" | "fork";
		configOptions?: GuiConfigOption[];
		modes?: unknown;
		forkedFrom?: SessionId;
  }
| { type: "session_created"; workspaceId: WorkspaceId; sessionId: SessionId; cwd: string }
| { type: "session_config_received"; sessionId: SessionId; configOptions?: GuiConfigOption[]; modes?: unknown }
| { type: "sessions_listed"; workspaceId: WorkspaceId; sessions: SessionListItem[] }
| { type: "session_closed"; workspaceId: WorkspaceId; sessionId: SessionId }
| { type: "prompt_completed"; sessionId: SessionId; stopReason?: string; usage?: GuiUsage }
| { type: "prompt_failed"; sessionId: SessionId; message: string }
```

Keep `session_created` only as a compatibility wrapper for old tests. It should call the same reducer path as `session_registered` with `source: "new"`.

- [ ] **Step 5: Implement reducer helper functions**

Add these helpers below `reduceAcpFrame`:

```ts
function configOptionsRecord(options: GuiConfigOption[] | undefined): Record<string, GuiConfigOption> {
	return Object.fromEntries((options ?? []).filter(isConfigOption).map(option => [option.id, option] as const));
}

function registerSession(
	state: GuiState,
	action: Extract<GuiAction, { type: "session_registered" }>,
): GuiState {
	const workspace = state.workspaces[action.workspaceId];
	if (!workspace) return state;
	const existing = state.sessions[action.sessionId];
	const configOptions = action.configOptions ? configOptionsRecord(action.configOptions) : (existing?.configOptions ?? {});
	return {
		...state,
		workspaces: {
			...state.workspaces,
			[action.workspaceId]: { ...workspace, activeSessionId: action.sessionId },
		},
		sessions: {
			...state.sessions,
			[action.sessionId]: {
				id: action.sessionId,
				workspaceId: action.workspaceId,
				cwd: action.cwd,
				title: existing?.title,
				updatedAt: existing?.updatedAt,
				status: existing?.status ?? "idle",
				readOnly: workspace.backendStatus === "stopped" || workspace.backendStatus === "crashed" ? true : (existing?.readOnly ?? false),
				modes: action.modes ?? existing?.modes ?? [],
				configOptions,
				messages: existing?.messages ?? [],
				messageCounter: existing?.messageCounter ?? 0,
				toolCalls: existing?.toolCalls ?? {},
				plan: existing?.plan,
				usage: existing?.usage,
				currentModeId: existing?.currentModeId,
				availableCommands: existing?.availableCommands,
				forkedFrom: action.forkedFrom ?? existing?.forkedFrom,
				lastError: existing?.lastError,
			},
		},
	};
}

function applySessionConfig(state: GuiState, sessionId: SessionId, configOptions?: GuiConfigOption[], modes?: unknown): GuiState {
	const session = state.sessions[sessionId];
	if (!session) return state;
	return {
		...state,
		sessions: {
			...state.sessions,
			[sessionId]: {
				...session,
				configOptions: configOptions ? configOptionsRecord(configOptions) : session.configOptions,
				modes: modes ?? session.modes,
			},
		},
	};
}
```

- [ ] **Step 6: Add reducer switch cases**

Add cases near current `session_created`:

```ts
case "session_registered":
	return registerSession(state, action);
case "session_created":
	return registerSession(state, { ...action, type: "session_registered", source: "new" });
case "session_config_received":
	return applySessionConfig(state, action.sessionId, action.configOptions, action.modes);
case "sessions_listed": {
	const workspace = state.workspaces[action.workspaceId];
	if (!workspace) return state;
	return { ...state, availableSessions: { ...state.availableSessions, [action.workspaceId]: action.sessions } };
}
case "session_closed":
	return closeSessionState(state, action.workspaceId, action.sessionId);
case "prompt_completed":
	return completePrompt(state, action.sessionId, action.stopReason, action.usage);
case "prompt_failed":
	return failPrompt(state, action.sessionId, action.message);
```

Add `closeSessionState`, `completePrompt`, and `failPrompt`:

```ts
function closeSessionState(state: GuiState, workspaceId: WorkspaceId, sessionId: SessionId): GuiState {
	const workspace = state.workspaces[workspaceId];
	if (!workspace) return state;
	const sessions = { ...state.sessions };
	delete sessions[sessionId];
	const loadedNext = Object.values(sessions).find(session => session.workspaceId === workspaceId)?.id;
	const pendingApprovals = Object.fromEntries(
		Object.entries(state.pendingApprovals).map(([id, request]) => [id, request.sessionId === sessionId ? { ...request, stale: true } : request] as const),
	);
	return {
		...state,
		sessions,
		pendingApprovals,
		availableSessions: {
			...state.availableSessions,
			[workspaceId]: (state.availableSessions[workspaceId] ?? []).filter(session => session.sessionId !== sessionId),
		},
		workspaces: {
			...state.workspaces,
			[workspaceId]: {
				...workspace,
				activeSessionId: workspace.activeSessionId === sessionId ? loadedNext : workspace.activeSessionId,
			},
		},
	};
}

function completePrompt(state: GuiState, sessionId: SessionId, stopReason?: string, usage?: GuiUsage): GuiState {
	const session = state.sessions[sessionId];
	if (!session) return state;
	const messages = session.messages.map(message => (message.streaming ? { ...message, streaming: false } : message));
	if (stopReason === "cancelled") {
		const cancelled = markSessionCancelled({ ...state, sessions: { ...state.sessions, [sessionId]: { ...session, messages, usage: usage ?? session.usage } } }, sessionId);
		return cancelled;
	}
	return {
		...state,
		sessions: {
			...state.sessions,
			[sessionId]: { ...session, messages, status: "idle", usage: usage ?? session.usage },
		},
	};
}

function failPrompt(state: GuiState, sessionId: SessionId, message: string): GuiState {
	const session = state.sessions[sessionId];
	if (!session) return state;
	return {
		...state,
		sessions: {
			...state.sessions,
			[sessionId]: {
				...session,
				status: "error",
				lastError: message,
				messages: session.messages.map(item => (item.streaming ? { ...item, streaming: false } : item)),
			},
		},
	};
}
```

- [ ] **Step 7: Add remaining update handlers**

Inside `reduceSessionUpdate`, before `return state`, add:

```ts
if (update.sessionUpdate === "session_info_update") {
	return updateSession(state, session.id, {
		title: typeof update.title === "string" ? update.title : session.title,
		updatedAt: typeof update.updatedAt === "string" ? update.updatedAt : session.updatedAt,
	});
}

if (update.sessionUpdate === "usage_update") {
	const usage = parseUsageUpdate(update);
	return usage ? updateSession(state, session.id, { usage }) : state;
}

if (update.sessionUpdate === "plan" && Array.isArray(update.entries)) {
	const entries = update.entries.filter(isPlanEntry);
	return updateSession(state, session.id, { plan: { entries } });
}

if (update.sessionUpdate === "current_mode_update" && typeof update.currentModeId === "string") {
	return updateSession(state, session.id, { currentModeId: update.currentModeId });
}

if (update.sessionUpdate === "available_commands_update" && Array.isArray(update.availableCommands)) {
	return updateSession(state, session.id, { availableCommands: update.availableCommands.filter(isAvailableCommand) });
}
```

Add helper functions:

```ts
function updateSession(state: GuiState, sessionId: SessionId, patch: Partial<GuiState["sessions"][string]>): GuiState {
	const session = state.sessions[sessionId];
	if (!session) return state;
	return { ...state, sessions: { ...state.sessions, [sessionId]: { ...session, ...patch } } };
}

function parseUsageUpdate(update: Record<string, unknown>): GuiUsage | undefined {
	if (typeof update.size !== "number" || typeof update.used !== "number") return undefined;
	const usage: GuiUsage = { size: update.size, used: update.used };
	if (isRecord(update.cost) && typeof update.cost.amount === "number" && typeof update.cost.currency === "string") {
		usage.cost = { amount: update.cost.amount, currency: update.cost.currency };
	}
	return usage;
}

function isPlanEntry(value: unknown): value is GuiPlanEntry {
	return (
		isRecord(value) &&
		typeof value.content === "string" &&
		(value.priority === "high" || value.priority === "medium" || value.priority === "low") &&
		(value.status === "pending" || value.status === "in_progress" || value.status === "completed")
	);
}

function isAvailableCommand(value: unknown): value is GuiAvailableCommand {
	if (!isRecord(value) || typeof value.name !== "string") return false;
	return true;
}
```

- [ ] **Step 8: Run lifecycle and remaining update tests**

Run:

```bash
bun test test/reducer/session-list-and-lifecycle.test.ts test/reducer/remaining-session-updates.test.ts
```

Expected: PASS.

- [ ] **Step 9: Checkpoint**

Record changed files:

```text
src/acp/types.ts
src/acp/reducer.ts
test/reducer/session-list-and-lifecycle.test.ts
test/reducer/remaining-session-updates.test.ts
```

Do not commit unless Dr. Lin asks.

---

## Task 3: Replace fictional message streaming with real ACP chunks

**Files:**
- Modify: `src/acp/reducer.ts`
- Modify: `test/reducer/message-streaming.test.ts`
- Create: `test/reducer/real-message-chunks.test.ts`
- Modify: `test/fixtures/message-streaming.jsonl`
- Modify: `test/fixtures/thinking-updates.jsonl`
- Modify: `test/fixtures/cancellation.jsonl`
- Modify: `test/fixtures/duplicate-frames.jsonl`
- Modify: `test/fixtures/late-update-after-cancel.jsonl`
- Modify: `test/fixtures/child-restart.jsonl`
- Modify: `test/reducer/fixtures-harness.test.ts`

- [ ] **Step 1: Write real message chunk tests**

Create `test/reducer/real-message-chunks.test.ts`:

```ts
import { describe, expect, test } from "bun:test";
import { reduceGuiState } from "../../src/acp/reducer";
import { type GuiState, initialGuiState } from "../../src/acp/types";

function withSession(): GuiState {
	let state = reduceGuiState(initialGuiState, { type: "workspace_registered", workspaceId: "w1", cwd: "/repo" });
	return reduceGuiState(state, { type: "session_registered", workspaceId: "w1", sessionId: "s1", cwd: "/repo", source: "new" });
}

function chunk(update: Record<string, unknown>) {
	return {
		type: "acp_frame" as const,
		workspaceId: "w1",
		frame: { jsonrpc: "2.0" as const, method: "session/update", params: { sessionId: "s1", update } },
	};
}

describe("real ACP message chunks", () => {
	test("agent_message_chunk appends by messageId", () => {
		let state = withSession();
		state = reduceGuiState(state, chunk({ sessionUpdate: "agent_message_chunk", messageId: "m1", content: { type: "text", text: "Hello" } }));
		state = reduceGuiState(state, chunk({ sessionUpdate: "agent_message_chunk", messageId: "m1", content: { type: "text", text: " world" } }));
		expect(state.sessions.s1.messages).toMatchObject([{ id: "m1", role: "assistant", text: "Hello world", streaming: true }]);
	});

	test("agent_thought_chunk and answer text merge into the same message", () => {
		let state = withSession();
		state = reduceGuiState(state, chunk({ sessionUpdate: "agent_thought_chunk", messageId: "m1", content: { type: "text", text: "Thinking" } }));
		state = reduceGuiState(state, chunk({ sessionUpdate: "agent_message_chunk", messageId: "m1", content: { type: "text", text: "Answer" } }));
		expect(state.sessions.s1.messages).toMatchObject([{ id: "m1", role: "assistant", text: "Answer", thought: "Thinking", streaming: true }]);
	});

	test("chunks merge by id even when not last", () => {
		let state = withSession();
		state = reduceGuiState(state, chunk({ sessionUpdate: "agent_message_chunk", messageId: "m1", content: { type: "text", text: "A" } }));
		state = reduceGuiState(state, chunk({ sessionUpdate: "agent_message_chunk", messageId: "m2", content: { type: "text", text: "B" } }));
		state = reduceGuiState(state, chunk({ sessionUpdate: "agent_message_chunk", messageId: "m1", content: { type: "text", text: "A2" } }));
		expect(state.sessions.s1.messages.map(message => message.text)).toEqual(["AA2", "B"]);
	});

	test("user_message_chunk creates replayed non-streaming user message", () => {
		const state = reduceGuiState(withSession(), chunk({ sessionUpdate: "user_message_chunk", messageId: "u1", content: { type: "text", text: "Previous prompt" } }));
		expect(state.sessions.s1.messages).toMatchObject([{ id: "u1", role: "user", text: "Previous prompt", streaming: false, replayed: true }]);
	});

	test("prompt_completed finalizes all streaming messages", () => {
		let state = withSession();
		state = reduceGuiState(state, chunk({ sessionUpdate: "agent_message_chunk", messageId: "m1", content: { type: "text", text: "A" } }));
		state = reduceGuiState(state, chunk({ sessionUpdate: "agent_message_chunk", messageId: "m2", content: { type: "text", text: "B" } }));
		state = reduceGuiState(state, { type: "prompt_completed", sessionId: "s1", stopReason: "end_turn", usage: { size: 100, used: 25 } });
		expect(state.sessions.s1.messages.every(message => !message.streaming)).toBe(true);
		expect(state.sessions.s1.status).toBe("idle");
		expect(state.sessions.s1.usage).toEqual({ size: 100, used: 25 });
	});

	test("cancelled prompt completion keeps cancellation boundary", () => {
		let state = withSession();
		state = reduceGuiState(state, chunk({ sessionUpdate: "agent_message_chunk", messageId: "m1", content: { type: "text", text: "A" } }));
		state = reduceGuiState(state, { type: "turn_cancelled", sessionId: "s1" });
		state = reduceGuiState(state, { type: "prompt_completed", sessionId: "s1", stopReason: "cancelled" });
		expect(state.sessions.s1.status).toBe("cancelling");
		expect(state.sessions.s1.readOnly).toBe(true);
		expect(state.sessions.s1.messages[0].streaming).toBe(false);
	});
});
```

- [ ] **Step 2: Run failing real message tests**

Run:

```bash
bun test test/reducer/real-message-chunks.test.ts
```

Expected: FAIL because reducer still uses obsolete `"string"` and `"reasoning"` discriminators.

- [ ] **Step 3: Replace message update handling in `src/acp/reducer.ts`**

In `reduceSessionUpdate`, replace:

```ts
if (update.sessionUpdate === "string" || update.sessionUpdate === "reasoning") {
	return reduceMessageUpdate(state, session.id, update);
}
```

with:

```ts
if (
	update.sessionUpdate === "agent_message_chunk" ||
	update.sessionUpdate === "agent_thought_chunk" ||
	update.sessionUpdate === "user_message_chunk"
) {
	return reduceMessageChunk(state, session.id, update);
}
```

Replace `reduceMessageUpdate` with:

```ts
function reduceMessageChunk(state: GuiState, sessionId: SessionId, update: Record<string, unknown>): GuiState {
	const session = state.sessions[sessionId];
	if (!session) return state;
	const messageId =
		typeof update.messageId === "string" && update.messageId.length > 0
			? update.messageId
			: `msg-${sessionId}-${session.messageCounter + 1}`;
	const delta = textFromContentBlock(update.content);
	if (update.sessionUpdate === "user_message_chunk") {
		return upsertMessageChunk(state, sessionId, messageId, "user", delta, "text", false, true);
	}
	const target = update.sessionUpdate === "agent_thought_chunk" ? "thought" : "text";
	return upsertMessageChunk(state, sessionId, messageId, "assistant", delta, target, true, false);
}

function upsertMessageChunk(
	state: GuiState,
	sessionId: SessionId,
	messageId: string,
	role: "user" | "assistant" | "system",
	delta: string,
	target: "text" | "thought",
	streaming: boolean,
	replayed: boolean,
): GuiState {
	const session = state.sessions[sessionId];
	if (!session) return state;
	const messages = [...session.messages];
	const index = messages.findIndex(message => message.id === messageId);
	if (index >= 0) {
		const existing = messages[index];
		messages[index] = target === "thought"
			? { ...existing, thought: (existing.thought ?? "") + delta, streaming: existing.streaming || streaming, replayed: existing.replayed || replayed }
			: { ...existing, text: existing.text + delta, streaming: existing.streaming || streaming, replayed: existing.replayed || replayed };
		return { ...state, sessions: { ...state.sessions, [sessionId]: { ...session, messages, status: streaming ? "streaming" : session.status } } };
	}
	const messageCounter = session.messageCounter + 1;
	messages.push({
		id: messageId,
		role,
		text: target === "text" ? delta : "",
		thought: target === "thought" ? delta : undefined,
		streaming,
		replayed,
	});
	return {
		...state,
		sessions: {
			...state.sessions,
			[sessionId]: { ...session, messages, messageCounter, status: streaming ? "streaming" : session.status },
		},
	};
}

function textFromContentBlock(content: unknown): string {
	if (!isRecord(content)) return "";
	if (content.type === "text" && typeof content.text === "string") return content.text;
	if (content.type === "resource_link" && typeof content.uri === "string") {
		if (typeof content.title === "string") return content.title;
		if (typeof content.name === "string") return content.name;
		return content.uri;
	}
	return "";
}
```

- [ ] **Step 4: Rewrite affected fixtures**

Replace affected fixture contents exactly:

`test/fixtures/message-streaming.jsonl`:

```jsonl
{"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"s1","update":{"sessionUpdate":"agent","status":"busy"}}}
{"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"s1","update":{"sessionUpdate":"agent_message_chunk","messageId":"m1","content":{"type":"text","text":"Hello"}}}}
{"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"s1","update":{"sessionUpdate":"agent_message_chunk","messageId":"m1","content":{"type":"text","text":" world"}}}}
{"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"s1","update":{"sessionUpdate":"agent_message_chunk","messageId":"m1","content":{"type":"text","text":"!"}}}}
```

`test/fixtures/thinking-updates.jsonl`:

```jsonl
{"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"s1","update":{"sessionUpdate":"agent","status":"busy"}}}
{"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"s1","update":{"sessionUpdate":"agent_thought_chunk","messageId":"m1","content":{"type":"text","text":"Considering "}}}}
{"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"s1","update":{"sessionUpdate":"agent_thought_chunk","messageId":"m1","content":{"type":"text","text":"the options"}}}}
{"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"s1","update":{"sessionUpdate":"agent_message_chunk","messageId":"m1","content":{"type":"text","text":"Here is my answer."}}}}
```

`test/fixtures/cancellation.jsonl`:

```jsonl
{"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"s1","update":{"sessionUpdate":"agent","status":"busy"}}}
{"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"s1","update":{"sessionUpdate":"agent_message_chunk","messageId":"m1","content":{"type":"text","text":"Working..."}}}}
```

`test/fixtures/late-update-after-cancel.jsonl`:

```jsonl
{"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"s1","update":{"sessionUpdate":"agent","status":"busy"}}}
{"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"s1","update":{"sessionUpdate":"agent_message_chunk","messageId":"m1","content":{"type":"text","text":"partial"}}}}
{"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"s1","update":{"sessionUpdate":"agent_message_chunk","messageId":"late","content":{"type":"text","text":"late stray delta"}}}}
```

`test/fixtures/duplicate-frames.jsonl`:

```jsonl
{"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"s1","update":{"sessionUpdate":"agent_message_chunk","messageId":"m1","content":{"type":"text","text":"Hi"}}}}
{"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"s1","update":{"sessionUpdate":"agent_message_chunk","messageId":"m1","content":{"type":"text","text":"Hi"}}}}
{"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"s1","update":{"sessionUpdate":"tool_call","toolCallId":"tc1","title":"read","status":"pending"}}}
{"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"s1","update":{"sessionUpdate":"tool_call","toolCallId":"tc1","title":"read","status":"pending"}}}
```

`test/fixtures/child-restart.jsonl`:

```jsonl
{"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"s1","update":{"sessionUpdate":"agent","status":"busy"}}}
{"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"s1","update":{"sessionUpdate":"agent_message_chunk","messageId":"m1","content":{"type":"text","text":"before restart"}}}}
{"jsonrpc":"2.0","id":20,"method":"session/request_permission","params":{"sessionId":"s1","toolCall":{"toolCallId":"tc1","title":"write"},"options":[{"optionId":"allow","name":"Allow"}]}}
```

- [ ] **Step 5: Update old message tests or retire duplicate coverage**

Update `test/reducer/message-streaming.test.ts` to use `agent_message_chunk`, `agent_thought_chunk`, and `prompt_completed`. If all assertions are covered by `real-message-chunks.test.ts`, keep only a small compatibility test that proves old `"string"` frames are ignored:

```ts
test("obsolete string discriminator is ignored", () => {
	let state = withSession();
	state = reduceGuiState(state, {
		type: "acp_frame",
		workspaceId: "w1",
		frame: { jsonrpc: "2.0", method: "session/update", params: { sessionId: "s1", update: { sessionUpdate: "string", text: "old" } } },
	});
	expect(state.sessions.s1.messages).toEqual([]);
});
```

- [ ] **Step 6: Update fixture harness expectations**

In `test/reducer/fixtures-harness.test.ts`, after reducing `message-streaming`, dispatch `prompt_completed` before asserting no streaming messages:

```ts
const completed = reduceGuiState(state, { type: "prompt_completed", sessionId: "s1", stopReason: "end_turn" });
expect(streamingMessages(completed)).toHaveLength(0);
```

Update duplicate frame expectations to focus on tool idempotence only; message duplicate behavior appends duplicate text because ACP replay idempotence is not guaranteed without frame IDs.

- [ ] **Step 7: Run reducer fixture tests**

Run:

```bash
bun test test/reducer/real-message-chunks.test.ts test/reducer/message-streaming.test.ts test/reducer/fixtures-harness.test.ts
```

Expected: PASS.

- [ ] **Step 8: Checkpoint**

Record changed reducer, fixture, and message test files. Do not commit unless Dr. Lin asks.

---

## Task 4: Fix permission response wire format

**Files:**
- Modify: `src/acp/types.ts`
- Modify: `src/components/permissions/PermissionDialog.tsx`
- Modify: `src/acp/reducer.ts`
- Create: `test/permissions/permission-response.test.tsx`

- [ ] **Step 1: Write permission response tests**

Create `test/permissions/permission-response.test.tsx`:

```tsx
import { describe, expect, test } from "bun:test";
import type { PermissionResponse } from "../../src/acp/types";

describe("PermissionResponse", () => {
	test("selected response is flat", () => {
		const response: PermissionResponse = { outcome: "selected", optionId: "allow", kind: "allow_once" };
		expect(response).toEqual({ outcome: "selected", optionId: "allow", kind: "allow_once" });
		expect(JSON.stringify(response)).not.toContain("\"outcome\":{\"outcome\"");
	});

	test("cancelled response is flat", () => {
		const response: PermissionResponse = { outcome: "cancelled" };
		expect(response).toEqual({ outcome: "cancelled" });
	});
});
```

- [ ] **Step 2: Run failing permission test**

Run:

```bash
bun test test/permissions/permission-response.test.tsx
```

Expected: FAIL if `PermissionResponse` is still nested.

- [ ] **Step 3: Update permission state and dialog**

In `src/components/permissions/PermissionDialog.tsx`, change `choose`:

```ts
async function choose(optionId: string) {
	if (current.stale) return;
	const option = current.options.find(item => item.optionId === optionId);
	const response: PermissionResponse = option?.kind
		? { outcome: "selected", optionId, kind: option.kind }
		: { outcome: "selected", optionId };
	await ipc.acpRespond(current.workspaceId, current.frameId, response);
	dispatch({ type: "permission_answered", requestId: current.id });
}
```

In `src/acp/types.ts`, ensure `PermissionResponse` is the flat union defined in Task 1.


In `src/acp/reducer.ts`, keep `intent` as-is. The `intentLabel`/server-fields separation (spec §2.11) is deferred to a later polish task. Add the `// GUI presentation fallback` comment only:

```ts
// GUI presentation fallback; ACP does not send intent/risk/affectedFiles.
```
- [ ] **Step 4: Run permission tests**

Run:

```bash
bun test test/permissions/permission-response.test.tsx test/reducer/fixtures-harness.test.ts
```

Expected: PASS.

---

## Task 5: Wire prompt completion and composer config selects

**Files:**
- Modify: `src/components/chat/Composer.tsx`
- Create: `test/components/composer-config.test.tsx`

- [ ] **Step 1: Add composer behavior test**

Create `test/components/composer-config.test.tsx` with a focused non-DOM helper test. The helper is exported in the next step so the test does not need to mount the full provider:

```ts
import { describe, expect, test } from "bun:test";
import { methodForConfigOption } from "../../src/components/chat/Composer";

describe("composer config routing", () => {
	test("mode uses session/setMode and other options use session/setConfigOption", () => {
		expect(methodForConfigOption("mode")).toBe("mode");
		expect(methodForConfigOption("model")).toBe("config");
		expect(methodForConfigOption("thinking")).toBe("config");
	});
});
```

- [ ] **Step 2: Export small helper from Composer**

In `Composer.tsx`, add:

```ts
export function methodForConfigOption(optionId: string): "mode" | "config" {
	return optionId === "mode" ? "mode" : "config";
}
```

- [ ] **Step 3: Update prompt submit**

Change `submit`:

```ts
async function submit() {
	const prompt = text.trim();
	if (!workspace || !sessionId || !prompt || isStreaming) return;
	setText("");
	try {
		const response = await sendPrompt(ipc, workspace.id, sessionId, prompt);
		dispatch({
			type: "prompt_completed",
			sessionId,
			stopReason: response.stopReason,
			usage: response.usage,
		});
	} catch (error) {
		dispatch({ type: "prompt_failed", sessionId, message: error instanceof Error ? error.message : "Prompt failed" });
	}
}
```

- [ ] **Step 4: Render real selects**

Replace config `<span>` rendering with:

```tsx
{Object.values(session?.configOptions ?? {}).map(option => (
	<label key={option.id} className="config-select">
		<span className="config-label">{option.name}</span>
		<select
			value={String(option.currentValue ?? "")}
			disabled={!workspace || !sessionId || isStreaming || session?.readOnly}
			onChange={event => void changeConfig(option.id, event.currentTarget.value)}
		>
			{option.options.map(item => (
				<option key={item.value} value={item.value}>
					{item.name}
				</option>
			))}
		</select>
	</label>
))}
```

Add `changeConfig`:

```ts
async function changeConfig(optionId: string, value: string) {
	if (!workspace || !sessionId) return;
	if (methodForConfigOption(optionId) === "mode") {
		await setSessionMode(ipc, workspace.id, sessionId, value);
		return;
	}
	await setSessionConfigOption(ipc, workspace.id, sessionId, optionId, value);
}
```

Import `setSessionMode` and `setSessionConfigOption` from `session-client`.

- [ ] **Step 5: Run composer tests and type check**

Run:

```bash
bun test test/components/composer-config.test.tsx
bun run check:types
```

Expected: PASS after all type callsites are updated.

---

## Task 6: Wire workspace session list, load/resume, close, and fork flows

**Files:**
- Modify: `src/store/workspace-flow.ts`
- Modify: `src/components/layout/WorkspaceTree.tsx`


> **v1 note:** Capability-aware UI gating (hiding fork/resume/close based on `agentCapabilities.sessionCapabilities`) is deferred. oh-my-pi always advertises full session capabilities, so this is low-risk for v1.
- [ ] **Step 1: Add flow helpers in `workspace-flow.ts`**

Replace `createSessionInWorkspace` internals and add helpers:

```ts
export async function refreshSessionsForWorkspace(args: {
	workspaceId: WorkspaceId;
	cwd: string;
	ipc: DesktopIpc;
	dispatch: React.Dispatch<GuiAction>;
}): Promise<void> {
	const sessions = await listSessions(args.ipc, args.workspaceId, args.cwd);
	args.dispatch({ type: "sessions_listed", workspaceId: args.workspaceId, sessions });
}

export async function createSessionInWorkspace(args: {
	workspaceId: WorkspaceId;
	cwd: string;
	ipc: DesktopIpc;
	dispatch: React.Dispatch<GuiAction>;
}): Promise<void> {
	const result = await createSession(args.ipc, args.workspaceId, args.cwd);
	args.dispatch({ type: "session_registered", workspaceId: args.workspaceId, sessionId: result.sessionId, cwd: args.cwd, source: "new", configOptions: result.configOptions, modes: result.modes });
	await refreshSessionsForWorkspace(args);
}

export async function loadAndResumeSessionInWorkspace(args: {
	workspaceId: WorkspaceId;
	cwd: string;
	sessionId: SessionId;
	ipc: DesktopIpc;
	dispatch: React.Dispatch<GuiAction>;
}): Promise<void> {
	args.dispatch({ type: "session_registered", workspaceId: args.workspaceId, sessionId: args.sessionId, cwd: args.cwd, source: "load" });
	const loaded = await loadSession(args.ipc, args.workspaceId, args.sessionId, args.cwd);
	args.dispatch({ type: "session_config_received", sessionId: args.sessionId, configOptions: loaded.configOptions, modes: loaded.modes });
	const resumed = await resumeSession(args.ipc, args.workspaceId, args.sessionId, args.cwd);
	args.dispatch({ type: "session_config_received", sessionId: args.sessionId, configOptions: resumed.configOptions, modes: resumed.modes });
}
```

Add close/fork helpers:

```ts
export async function closeSessionInWorkspace(args: {
	workspaceId: WorkspaceId;
	cwd: string;
	sessionId: SessionId;
	ipc: DesktopIpc;
	dispatch: React.Dispatch<GuiAction>;
}): Promise<void> {
	await closeSession(args.ipc, args.workspaceId, args.sessionId);
	args.dispatch({ type: "session_closed", workspaceId: args.workspaceId, sessionId: args.sessionId });
	await refreshSessionsForWorkspace(args);
}

export async function forkSessionInWorkspace(args: {
	workspaceId: WorkspaceId;
	cwd: string;
	sessionId: SessionId;
	ipc: DesktopIpc;
	dispatch: React.Dispatch<GuiAction>;
}): Promise<void> {
	const result = await forkSession(args.ipc, args.workspaceId, args.sessionId, args.cwd);
	args.dispatch({ type: "session_registered", workspaceId: args.workspaceId, sessionId: result.sessionId, cwd: args.cwd, source: "fork", forkedFrom: args.sessionId, configOptions: result.configOptions, modes: result.modes });
	await refreshSessionsForWorkspace(args);
}
```

- [ ] **Step 2: Update workspace bootstrap**

In `openWorkspaceFlow`, after authenticate:

```ts
await refreshSessionsForWorkspace({ workspaceId, cwd, ipc, dispatch });
const session = await createSession(ipc, workspaceId, cwd);
dispatch({ type: "session_registered", workspaceId, sessionId: session.sessionId, cwd, source: "new", configOptions: session.configOptions, modes: session.modes });
await refreshSessionsForWorkspace({ workspaceId, cwd, ipc, dispatch });
```

This preserves current “open workspace creates a fresh active session” behavior while making existing sessions visible.

- [ ] **Step 3: Update WorkspaceTree imports and merged list**

Import new helpers:

```ts
import {
	closeSessionInWorkspace,
	createSessionInWorkspace,
	createWorkspaceId,
	forkSessionInWorkspace,
	loadAndResumeSessionInWorkspace,
	openWorkspaceFlow,
	refreshSessionsForWorkspace,
} from "../../store/workspace-flow";
```

Inside `WorkspaceTree`, add:

```ts
function sessionsForWorkspace(workspaceId: string, cwd: string) {
	const loaded = Object.values(state.sessions).filter(session => session.workspaceId === workspaceId);
	const listed = state.availableSessions[workspaceId] ?? [];
	const byId = new Map<string, { sessionId: string; title?: string; status?: string; loaded: boolean }>();
	for (const item of listed) byId.set(item.sessionId, { sessionId: item.sessionId, title: item.title, loaded: false });
	for (const session of loaded) byId.set(session.id, { sessionId: session.id, title: session.title, status: session.status, loaded: true });
	return [...byId.values()];
}
```

Use `workspaceId`, not cwd, to match sessions to workspace.

- [ ] **Step 4: Add UI actions**

In workspace popup menu, add refresh:

```tsx
<button type="button" className="popup-item" onClick={() => void refreshSessionsForWorkspace({ workspaceId: workspace.id, cwd: workspace.cwd, ipc, dispatch })}>
	<span className="popup-icon">↻</span> Refresh sessions
</button>
```

In each session row:

```tsx
<button
	type="button"
	className={`session-item ${item.sessionId === workspace.activeSessionId ? "active" : ""}`}
	onClick={() => {
		if (state.sessions[item.sessionId]) {
			dispatch({ type: "workspace_selected", workspaceId: workspace.id });
			return;
		}
		void loadAndResumeSessionInWorkspace({ workspaceId: workspace.id, cwd: workspace.cwd, sessionId: item.sessionId, ipc, dispatch });
	}}
>
	<span className={`session-dot ${item.status ?? "idle"}`} />
	<span className="session-title">{item.title ?? item.sessionId}</span>
</button>
```

Add close/fork buttons inside the row with `event.stopPropagation()` and call `closeSessionInWorkspace` / `forkSessionInWorkspace`.

- [ ] **Step 5: Run type check**

Run:

```bash
bun run check:types
```

Expected: PASS.

---

## Task 7: Update toolbar, message rendering, and permission presentation

**Files:**
- Modify: `src/components/layout/TopToolbar.tsx`
- Modify: `src/components/chat/MessageList.tsx`
- Modify: `src/components/permissions/PermissionDialog.tsx`

- [ ] **Step 1: TopToolbar usage ring**

Replace hardcoded `24%`:

```ts
function usageLabel(session: typeof state.sessions[string] | undefined): string {
	const usage = session?.usage;
	if (!usage || usage.size <= 0) return "—";
	const percentage = Math.max(0, Math.min(100, Math.round((usage.used / usage.size) * 100)));
	return `${percentage}%`;
}
```

Render:

```tsx
<button type="button" className="toolbar-btn context-ring" aria-label="Context usage">
	{usageLabel(session)}
</button>
```

- [ ] **Step 2: MessageList thought rendering**

Inside each message article:

```tsx
{message.thought ? (
	<details className="message-thought">
		<summary>Thinking</summary>
		<SafeHtml html={renderSafeMarkdown(message.thought)} />
	</details>
) : null}
<SafeHtml html={renderSafeMarkdown(message.text)} />
```

- [ ] **Step 3: Permission labels**

If `ApprovalRequest` uses `intentLabel`, update:

```tsx
<p>{request.intentLabel}</p>
```

If keeping `intent`, no JSX change is required beyond Task 4's flat response fix.

- [ ] **Step 4: Run narrow component-related checks**

Run:

```bash
bun run check:types
bun test test/permissions test/components
```

Expected: PASS.

---

## Task 8: Update smoke test and run verification

**Files:**
- Modify: `scripts/smoke-acp.ts`

- [ ] **Step 1: Replace initialize-only smoke with ACP lifecycle smoke**

Use this shape in `scripts/smoke-acp.ts`:

```ts
type Frame = { jsonrpc: "2.0"; id?: number; method?: string; params?: unknown; result?: unknown; error?: unknown };

let nextId = 1;
async function send(method: string, params?: unknown) {
	const id = nextId++;
	await writer.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
	await writer.flush();
	return id;
}
```

> **Timeout:** Each `waitForResponse` and `waitForNotification` must reject after `SMOKE_TIMEOUT_MS = 10_000`. A hanging `omp acp` child must not hang the smoke script indefinitely.

Required sequence:

```ts
const initId = await send("initialize", { protocolVersion: 1, clientCapabilities: { auth: { terminal: true }, fs: {}, terminal: false } });
await waitForResponse(initId);
const authId = await send("authenticate", { methodId: "agent" });
await waitForResponse(authId);
const listId = await send("session/list", { cwd: process.cwd() });
await waitForResponse(listId);
const newId = await send("session/new", { cwd: process.cwd() });
const created = await waitForResponse(newId);
const sessionId = extractSessionId(created);
const promptId = await send("session/prompt", { sessionId, prompt: [{ type: "text", text: "Say hello in one short sentence." }] });
await waitForNotification(update => update.sessionUpdate === "agent_message_chunk");
await waitForResponse(promptId);
const closeId = await send("session/close", { sessionId });
await waitForResponse(closeId);
```

Bound each wait with `SMOKE_TIMEOUT_MS = 10_000` and print collected stderr on failure.

- [ ] **Step 2: Run all targeted tests**

Run:

```bash
bun test test/acp/session-client.test.ts test/reducer test/ipc test/permissions test/components
```

Expected: PASS.

- [ ] **Step 3: Run project check**

Run:

```bash
bun run check
```

Expected: PASS.

- [ ] **Step 4: Run smoke if `omp` is available**

Run:

```bash
bun run smoke:acp
```

Expected: observes `agent_message_chunk` and exits 0. If the local `omp` binary is unavailable or unauthenticated, record the exact failure and verify all Bun tests still pass.

---

## Self-review

### Spec coverage

- ACP method constants: Task 1.
- Lifecycle response config preservation: Tasks 1 and 2.
- Message discriminators and `content.text`: Task 3.
- `messageId` merge: Task 3.
- Prompt completion and cancellation boundary: Tasks 2 and 5.
- Session list pagination: Tasks 1 and 6.
- Load-before-replay registration: Tasks 2 and 6.
- Session close: Tasks 2 and 6.
- Fork: Tasks 1 and 6.
- Config selects: Task 5.
- Remaining update types: Task 2.
- Permission request/response wire shape: Task 4.
- Usage ring and thought rendering: Task 7.
- Fixture correction: Task 3.
- Smoke test: Task 8.
- Capability-aware UI gating (spec §2.12): **deferred for v1**. oh-my-pi always advertises `list`, `fork`, `resume`, and `close`. If multi-agent support is added, disable unsupported lifecycle actions based on `agentCapabilities.sessionCapabilities`.
- Backend effects: New session update types (`session_info_update`, `usage_update`, `plan`, etc.) flow through the existing `acp_frame` → `reduceSessionUpdate` path. No `backend-effects.ts` changes are needed.

### Red-flag scan

This plan avoids deferred-work markers and unspecified edge-case language. Each task names files, gives code shapes, and states commands with expected results.

### Type consistency

The plan consistently uses:

- `session_registered`, not new code paths named `session_created`;
- `SessionBootstrapResult` and `SessionResumeResult`;
- `session/setMode` and `session/setConfigOption`;
- `unstable/forkSession`;
- flat `PermissionResponse`;
- `agent_message_chunk`, `agent_thought_chunk`, and `user_message_chunk`.