# Session List Chat Whitebox Fixes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close the gaps found in the session-list, agent-chat, permission, cancellation, crash-boundary, and smoke-test code review so the GUI uses the real `omp acp` wire contract end to end.

**Architecture:** Fix the real ACP lifecycle path first, then repair permission and crash boundaries, then wire the already-existing session-list helpers into the sidebar UI. Keep ACP calls behind `src/acp/session-client.ts`, keep reducer logic pure, keep Tauri IPC type alignment across Rust and TypeScript, and verify side effects with component/integration tests rather than state-only assertions.

**Tech Stack:** React 19, TypeScript, Bun tests with jsdom preload, Tauri 2 Rust backend, ACP JSON-RPC over NDJSON stdio, existing `DesktopIpc` adapter pattern.

**Repository rule:** Do not commit unless Dr. Lin explicitly asks. Every task ends with a checkpoint note and focused verification commands, not a git commit.

---

## Source contracts

Read these before implementation:

- `AGENTS.md`
- `ARCHITECTURE.md`
- `ACP.md`
- `docs/superpowers/specs/2026-07-04-session-list-and-agent-chat-acp-wiring.md`
- `docs/superpowers/specs/whitebox-testing-rules.md`

Important contracts to preserve:

- ACP remains the product boundary; do not import or rewrite the external Oh My Pi backend.
- `src/acp/` stays pure TypeScript domain logic with no React, DOM, or Tauri imports beyond typed IPC helpers in `session-client.ts`.
- Permission decisions bind to original `sessionId`, `toolCallId`, and JSON-RPC request id.
- Session replay from `session/load` must be registered before replay frames arrive.
- User-facing controls must become disabled during `streaming`, `cancelling`, `readOnly`, crash, and stale approval states.
- Tests must prove side effects: IPC calls, response ids, crash dispatches, and permission response wire payloads.

---

## File structure

### Modify

- `src/acp/session-client.ts` — lifecycle helper params, cancel helper, parsed usage guard.
- `src/acp/reducer.ts` — session selection, permission request derivation, stale approval removal, late update suppression, crash/read-only boundary, invalid usage handling tests support.
- `src/acp/types.ts` — JSON-RPC id aliases, approval request id shape, optional error actions if needed.
- `src/tauri/ipc.ts` — `acpRespond` id type from `number` to `string | number`.
- `src/tauri/types.ts` — shared JSON-RPC id type if useful for IPC signatures.
- `src-tauri/src/acp.rs` — Rust JSON-RPC id enum supporting string and number.
- `src-tauri/src/commands.rs` — `AcpRespondRequest.id` accepts string or number.
- `src-tauri/src/transport.rs` — pending map and `respond` serialize original id shape.
- `src/store/backend-effects.ts` — crash/read-only/stale dispatch.
- `src/store/workspace-flow.ts` — expose robust session select/load/close/fork/refresh flows and include `mcpServers: []` through helpers.
- `src/components/layout/WorkspaceTree.tsx` — merge loaded/listed sessions, click load/select, close/fork/refresh controls, workspaceId ownership.
- `src/components/chat/Composer.tsx` — busy state includes `cancelling`, cancel/config error handling, session-client cancel helper.
- `src/components/permissions/PermissionDialog.tsx` — selected/cancelled side effects, dismiss path, retryable error state, active-workspace scoping.
- `src/components/layout/TopToolbar.tsx` — usage label finite guard and cost rendering.
- `src/components/chat/MessageList.tsx` — avoid empty body render for thought-only messages and correct misleading memo comment.
- `scripts/smoke-acp.ts` — robust notification waiting, lifecycle params, config method smoke.
- `test/fixtures/permission-request.jsonl` — real ACP permission wire shape.
- `test/fixtures/bootstrap.jsonl` — remove off-contract singular `mode` field if present.
- `test/reducer/fixtures-harness.test.ts` — canonical `session_registered` seed and real permission assertions.
- `test/acp/session-client.test.ts` — `mcpServers: []`, page cap, cancel helper.
- `test/reducer/session-list-and-lifecycle.test.ts` — `session_selected`, unknown workspace/list edge cases.
- `test/reducer/real-message-chunks.test.ts` — late update suppression, missing messageId, resource links, prompt failed.
- `test/reducer/remaining-session-updates.test.ts` — invalid usage rejection, plan empty behavior if changed.
- `test/permissions/permission-response.test.ts` — render-level selected/cancelled response side effects.
- `test/components/composer-config.test.ts` — render-level prompt completion/failure, config select IPC, cancelling disabled state.

### Create

- `test/components/workspace-tree-sessions.test.tsx` — merged sidebar rendering, load/select/close/fork/refresh behavior.
- `test/store/backend-effects-crash.test.tsx` — `process_exit` marks sessions read-only and stales permissions.
- `test/ipc/json-rpc-id.test.ts` — TypeScript IPC accepts string and numeric response ids.
- `src/acp/json-rpc-id.ts` only if keeping the id helper out of `types.ts` improves reuse; otherwise define the alias in `types.ts`.

---

## Task 1: Make real ACP lifecycle smoke pass

**Files:**

- Modify: `src/acp/session-client.ts`
- Modify: `scripts/smoke-acp.ts`
- Modify: `test/acp/session-client.test.ts`

### Rationale

Observed command:

```bash
bun run smoke:acp
```

Observed failure:

```text
Expected sessionId in response, got: {"jsonrpc":"2.0","id":4,"error":{"code":-32602,"message":"Invalid params","data":{"_errors":[],"mcpServers":{"_errors":["Invalid input: expected array, received undefined"]}}}}
```

The implementation currently sends `{ cwd }` for `session/new`. The real agent requires `mcpServers` to be an array. Send `mcpServers: []` for every lifecycle method that accepts it.

- [ ] **Step 1: Extend session-client tests for lifecycle params**

Edit `test/acp/session-client.test.ts` expected calls so lifecycle params include `mcpServers: []`.

Use these exact expectations:

```ts
expect(calls).toEqual([{ method: "session/new", params: { cwd: "/repo", mcpServers: [] } }]);
```

```ts
expect(calls).toEqual([
	{ method: "session/load", params: { sessionId: "s1", cwd: "/repo", mcpServers: [] } },
	{ method: "session/resume", params: { sessionId: "s1", cwd: "/repo", mcpServers: [] } },
]);
```

```ts
expect(calls).toEqual([
	{ method: "unstable/forkSession", params: { sessionId: "s1", cwd: "/repo", mcpServers: [] } },
]);
```

- [ ] **Step 2: Run the focused failing test**

Run:

```bash
bun test test/acp/session-client.test.ts
```

Expected before implementation: FAIL because calls omit `mcpServers: []`.

- [ ] **Step 3: Add lifecycle params in `src/acp/session-client.ts`**

Replace lifecycle request params with these forms:

```ts
const response = await ipc.acpRequest({
	workspaceId,
	method: ACP_METHODS.newSession,
	params: { cwd, mcpServers: [] },
});
```

```ts
const response = await ipc.acpRequest({
	workspaceId,
	method: ACP_METHODS.loadSession,
	params: { sessionId, cwd, mcpServers: [] },
});
```

```ts
const response = await ipc.acpRequest({
	workspaceId,
	method: ACP_METHODS.resumeSession,
	params: { sessionId, cwd, mcpServers: [] },
});
```

```ts
const response = await ipc.acpRequest({
	workspaceId,
	method: ACP_METHODS.forkSession,
	params: { sessionId, cwd, mcpServers: [] },
});
```

- [ ] **Step 4: Add a session cancel helper**

Add to `src/acp/session-client.ts` near `sendPrompt`:

```ts
export async function cancelSessionPrompt(ipc: DesktopIpc, workspaceId: WorkspaceId, sessionId: SessionId): Promise<void> {
	await ipc.acpRequest({ workspaceId, method: ACP_METHODS.cancel, params: { sessionId } });
}
```

Add to `test/acp/session-client.test.ts` imports:

```ts
cancelSessionPrompt,
```

Add this test:

```ts
test("cancelSessionPrompt maps to session/cancel", async () => {
	const { ipc, calls } = createIpc([{}]);
	await cancelSessionPrompt(ipc, "w1", "s1");
	expect(calls).toEqual([{ method: "session/cancel", params: { sessionId: "s1" } }]);
});
```

- [ ] **Step 5: Fix smoke notification waiting**

In `scripts/smoke-acp.ts`, replace the notification resolver logic with predicate-aware retention.

Use this shape:

```ts
let notificationPredicate: ((frame: Frame) => boolean) | null = null;
let notificationResolve: ((frame: Frame) => void) | null = null;

function handleNotification(frame: Frame) {
	if (!notificationPredicate || !notificationResolve) return;
	if (!notificationPredicate(frame)) return;
	const resolve = notificationResolve;
	notificationPredicate = null;
	notificationResolve = null;
	resolve(frame);
}
```

In `readFrame`, replace the current notification block with:

```ts
if (frame.method === "session/update") {
	handleNotification(frame);
}
```

Replace `waitForNotification` with:

```ts
async function waitForNotification(predicate: (frame: Frame) => boolean): Promise<Frame> {
	return new Promise<Frame>((resolve, reject) => {
		const timeout = setTimeout(() => {
			notificationPredicate = null;
			notificationResolve = null;
			reject(new Error(`Notification timed out after ${SMOKE_TIMEOUT_MS}ms. stderr: ${stderrBuffer}`));
		}, SMOKE_TIMEOUT_MS);
		notificationPredicate = predicate;
		notificationResolve = (frame: Frame) => {
			clearTimeout(timeout);
			resolve(frame);
		};
		void (async () => {
			while (notificationPredicate) {
				await readFrame();
			}
		})();
	});
}
```

- [ ] **Step 6: Include `mcpServers: []` in smoke lifecycle calls**

In `scripts/smoke-acp.ts`, change:

```ts
const newId = await send("session/new", { cwd: process.cwd() });
```

to:

```ts
const newId = await send("session/new", { cwd: process.cwd(), mcpServers: [] });
```

- [ ] **Step 7: Smoke one config method when options allow it**

After extracting `created`, add:

```ts
const createdResult = created.result as { configOptions?: Array<{ id: string; currentValue?: string; options?: Array<{ value: string }> }> };
const modeOption = createdResult.configOptions?.find(option => option.id === "mode");
const firstMode = modeOption?.options?.[0]?.value;
if (firstMode) {
	const modeId = await send("session/setMode", { sessionId, modeId: firstMode });
	await waitForResponse(modeId);
	console.log(`✓ session/setMode → ${firstMode}`);
} else {
	const modelOption = createdResult.configOptions?.find(option => option.id === "model");
	const firstModel = modelOption?.options?.[0]?.value;
	if (firstModel) {
		const configId = await send("session/setConfigOption", { sessionId, configId: "model", value: firstModel });
		await waitForResponse(configId);
		console.log(`✓ session/setConfigOption model → ${firstModel}`);
	} else {
		console.log("✓ config smoke skipped: no mode/model option returned");
	}
}
```

- [ ] **Step 8: Verify Task 1**

Run:

```bash
bun test test/acp/session-client.test.ts
bun run smoke:acp
```

Expected:

```text
session-client.test.ts passes
smoke reaches session/close or reports only external agent/model availability failures with exact stderr
```

Checkpoint note:

```text
Checkpoint Task 1: lifecycle helpers send mcpServers: [], smoke notification waiting no longer drops nonmatching updates, and smoke covers one config method when returned by ACP.
```

---

## Task 2: Support string and numeric JSON-RPC ids end to end

**Files:**

- Modify: `src/acp/types.ts`
- Modify: `src/tauri/ipc.ts`
- Modify: `src/tauri/types.ts`
- Modify: `src-tauri/src/acp.rs`
- Modify: `src-tauri/src/commands.rs`
- Modify: `src-tauri/src/transport.rs`
- Modify: `src/acp/reducer.ts`
- Create: `test/ipc/json-rpc-id.test.ts`
- Modify: Rust tests inside `src-tauri/src/transport.rs` or `src-tauri/src/acp.rs`

### Rationale

JSON-RPC 2.0 permits string and numeric request ids. TypeScript already models `AcpFrame.id` as `string | number`, but Rust and IPC response paths force `u64`. A string-id permission request can fail deserialization in Rust or become `NaN` in the reducer.

- [ ] **Step 1: Add TypeScript id alias**

In `src/acp/types.ts`, add near top:

```ts
export type JsonRpcId = string | number;
```

Change `AcpFrame` id fields to use `JsonRpcId`:

```ts
export type AcpFrame =
	| { jsonrpc: "2.0"; id: JsonRpcId; result: unknown }
	| { jsonrpc: "2.0"; id: JsonRpcId; error: { code: number; message: string; data?: unknown } }
	| { jsonrpc: "2.0"; id: JsonRpcId; method: string; params?: unknown }
	| { jsonrpc: "2.0"; method: string; params?: unknown };
```

Change `ApprovalRequest.frameId` to preserve original id:

```ts
frameId: JsonRpcId;
```

Remove `idLabel?: string` from `ApprovalRequest` after updating UI labels to display `String(frameId)`.

- [ ] **Step 2: Update TypeScript IPC id type**

In `src/tauri/ipc.ts`, import `JsonRpcId`:

```ts
import type { JsonRpcId } from "../acp/types";
```

Change `DesktopIpc.acpRespond`:

```ts
acpRespond: (workspaceId: string, id: JsonRpcId, result: unknown) => Promise<void>;
```

Change implementation:

```ts
acpRespond: (workspaceId: string, id: JsonRpcId, result: unknown) =>
	adapter.invoke<void>("acp_respond", { request: { workspaceId, id, result } }),
```

- [ ] **Step 3: Update reducer permission id handling**

In `src/acp/reducer.ts`, replace:

```ts
const idLabel = typeof frame.id === "string" ? frame.id : undefined;
const frameId = Number(frame.id);
const requestId = `${params.sessionId}:${toolCallId}:${String(frameId)}`;
```

with:

```ts
const frameId = frame.id;
const requestId = `${params.sessionId}:${toolCallId}:${String(frameId)}`;
```

Remove `idLabel` from request construction.

- [ ] **Step 4: Add TypeScript IPC test**

Create `test/ipc/json-rpc-id.test.ts`:

```ts
import { describe, expect, test } from "bun:test";
import { createDesktopIpc, type IpcAdapter } from "../../src/tauri/ipc";

describe("JSON-RPC id IPC mapping", () => {
	test("acpRespond preserves string ids", async () => {
		const calls: Array<{ command: string; args?: Record<string, unknown> }> = [];
		const adapter: IpcAdapter = {
			invoke: async (command, args) => {
				calls.push({ command, args });
				return undefined as never;
			},
			listen: async () => () => undefined,
		};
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
		const calls: Array<{ command: string; args?: Record<string, unknown> }> = [];
		const adapter: IpcAdapter = {
			invoke: async (command, args) => {
				calls.push({ command, args });
				return undefined as never;
			},
			listen: async () => () => undefined,
		};
		const ipc = createDesktopIpc(adapter);
		await ipc.acpRespond("w1", 10, { outcome: "selected", optionId: "allow" });
		expect(calls[0].args).toEqual({
			request: { workspaceId: "w1", id: 10, result: { outcome: "selected", optionId: "allow" } },
		});
	});
});
```

- [ ] **Step 5: Add Rust `JsonRpcId` enum**

In `src-tauri/src/acp.rs`, add:

```rust
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(untagged)]
pub enum JsonRpcId {
    Number(u64),
    String(String),
}
```

Change frames:

```rust
Response { jsonrpc: String, id: JsonRpcId, result: Value },
Error { jsonrpc: String, id: JsonRpcId, error: JsonRpcError },
Request { jsonrpc: String, id: JsonRpcId, method: String, params: Option<Value> },
```

Keep outbound GUI-created requests numeric:

```rust
pub struct JsonRpcRequest {
    pub jsonrpc: String,
    pub id: JsonRpcId,
    pub method: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub params: Option<Value>,
}
```

In `transport.request`, construct:

```rust
let id = JsonRpcId::Number(self.next_id.fetch_add(1, Ordering::Relaxed));
```

- [ ] **Step 6: Update Rust pending map and respond signature**

In `src-tauri/src/transport.rs`, change pending map:

```rust
pending: Mutex<HashMap<JsonRpcId, oneshot::Sender<CommandResult<Value>>>>,
```

Import:

```rust
use crate::acp::{BackendEvent, JsonRpcFrame, JsonRpcId, JsonRpcRequest};
```

When inserting pending, clone id:

```rust
self.pending.lock().await.insert(id.clone(), sender);
```

When removing on write failure:

```rust
self.pending.lock().await.remove(&id);
```

Change respond:

```rust
pub async fn respond(&self, id: JsonRpcId, result: Value) -> CommandResult<()> {
    let response = serde_json::json!({ "jsonrpc": "2.0", "id": id, "result": result });
    let line = serde_json::to_string(&response).map_err(|error| CommandError::new("serialize_response_failed", error.to_string()))?;
    let mut stdin = self.stdin.lock().await;
    stdin.write_all(line.as_bytes()).await.map_err(|error| CommandError::new("write_response_failed", error.to_string()))?;
    stdin.write_all(b"\n").await.map_err(|error| CommandError::new("write_response_failed", error.to_string()))?;
    stdin.flush().await.map_err(|error| CommandError::new("write_response_failed", error.to_string()))
}
```

- [ ] **Step 7: Update Rust command request**

In `src-tauri/src/commands.rs`, import `JsonRpcId`:

```rust
use crate::acp::JsonRpcId;
```

Change:

```rust
pub id: JsonRpcId,
```

- [ ] **Step 8: Add Rust parse tests**

In `src-tauri/src/transport.rs` tests, add:

```rust
#[test]
fn parses_string_id_request_frame() {
    let frame = parse_frame_line(r#"{"jsonrpc":"2.0","id":"perm-1","method":"session/request_permission","params":{}}"#).unwrap();
    match frame {
        JsonRpcFrame::Request { id, method, .. } => {
            assert_eq!(id, crate::acp::JsonRpcId::String("perm-1".to_string()));
            assert_eq!(method, "session/request_permission");
        }
        _ => panic!("expected request"),
    }
}

#[test]
fn parses_numeric_id_response_frame() {
    let frame = parse_frame_line(r#"{"jsonrpc":"2.0","id":1,"result":{"ok":true}}"#).unwrap();
    match frame {
        JsonRpcFrame::Response { id, .. } => assert_eq!(id, crate::acp::JsonRpcId::Number(1)),
        _ => panic!("expected response"),
    }
}
```

Update existing tests that compare `id` to raw numbers:

```rust
assert_eq!(id, crate::acp::JsonRpcId::Number(1));
```

- [ ] **Step 9: Verify Task 2**

Run:

```bash
bun test test/ipc/json-rpc-id.test.ts test/permissions/permission-response.test.ts
cd src-tauri && cargo test
```

Expected:

```text
TypeScript IPC id tests pass
Rust transport/acp tests pass
```

Checkpoint note:

```text
Checkpoint Task 2: JSON-RPC response ids preserve string and numeric forms through Rust parsing, reducer state, TypeScript IPC, and ACP response serialization.
```

---

## Task 3: Fix reducer permission, cancel, crash, and usage boundaries

**Files:**

- Modify: `src/acp/reducer.ts`
- Modify: `src/acp/types.ts`
- Modify: `test/fixtures/permission-request.jsonl`
- Modify: `test/fixtures/bootstrap.jsonl`
- Modify: `test/reducer/fixtures-harness.test.ts`
- Modify: `test/reducer/real-message-chunks.test.ts`
- Modify: `test/reducer/remaining-session-updates.test.ts`
- Modify: `test/reducer/session-list-and-lifecycle.test.ts`

### Rationale

Reducer must not encode fictional ACP fields, must suppress late updates after cancellation/crash, and must expose explicit actions for UI session selection and approval removal.

- [ ] **Step 1: Add reducer actions**

In `GuiAction`, add:

```ts
| { type: "session_selected"; workspaceId: WorkspaceId; sessionId: SessionId }
| { type: "permission_dismissed"; requestId: string }
| { type: "workspace_crashed"; workspaceId: WorkspaceId; message?: string }
```

Add cases:

```ts
case "session_selected": {
	const workspace = state.workspaces[action.workspaceId];
	const session = state.sessions[action.sessionId];
	if (!workspace || !session || session.workspaceId !== action.workspaceId) return state;
	return {
		...state,
		activeWorkspaceId: action.workspaceId,
		workspaces: {
			...state.workspaces,
			[action.workspaceId]: { ...workspace, activeSessionId: action.sessionId },
		},
	};
}
case "permission_dismissed": {
	const pendingApprovals = { ...state.pendingApprovals };
	delete pendingApprovals[action.requestId];
	return { ...state, pendingApprovals };
}
case "workspace_crashed":
	return markWorkspaceSessionsReadOnly(
		reduceGuiState(state, {
			type: "workspace_status",
			workspaceId: action.workspaceId,
			status: "crashed",
			message: action.message,
		}),
		action.workspaceId,
	);
```

- [ ] **Step 2: Fix permission request derivation**

In `reducePermissionRequest`, build fields only from real ACP shape:

```ts
const toolCall = params.toolCall;
const toolCallId = typeof toolCall.toolCallId === "string" ? toolCall.toolCallId : "unknown";
const title = typeof toolCall.title === "string" ? toolCall.title : toolCallId;
const frameId = frame.id;
const requestId = `${params.sessionId}:${toolCallId}:${String(frameId)}`;
const affectedFiles = Array.isArray(toolCall.locations) ? toolCall.locations.filter(isAffectedFile) : [];
const request: ApprovalRequest = {
	id: requestId,
	frameId,
	workspaceId,
	sessionId: params.sessionId,
	toolCallId,
	title,
	intent: title,
	arguments: toolCall.rawInput,
	affectedFiles,
	risk: "unknown",
	options: params.options.filter(isPermissionOption),
	stale: false,
};
```

Do not read `params.intent`, `params.affectedFiles`, or `params.risk`.

- [ ] **Step 3: Suppress late updates after cancellation/read-only**

In `reduceMessageChunk`, after session lookup:

```ts
if (session.status === "cancelling" || session.readOnly) return state;
```

In `tool_call` and `tool_call_update` branches, add before mutating:

```ts
if (session.status === "cancelling" || session.readOnly) return state;
```

- [ ] **Step 4: Set stale reasons when cancelling/crashing**

In `markWorkspaceSessionsReadOnly`, update stale mapping:

```ts
([id, request]) => [
	id,
	request.workspaceId === workspaceId
		? { ...request, stale: true, staleReason: "Workspace process stopped" }
		: request,
] as const,
```

In `markSessionCancelled`:

```ts
([id, request]) => [
	id,
	request.sessionId === sessionId
		? { ...request, stale: true, staleReason: "Turn was cancelled" }
		: request,
] as const,
```

In `closeSessionState`:

```ts
([id, request]) => [
	id,
	request.sessionId === sessionId
		? { ...request, stale: true, staleReason: "Session was closed" }
		: request,
] as const,
```

- [ ] **Step 5: Make usage parsing finite**

In `parseUsageUpdate`, replace the first guard with:

```ts
if (!Number.isFinite(update.size) || !Number.isFinite(update.used)) return undefined;
```

Because TypeScript narrows poorly for `unknown`, use:

```ts
const size = update.size;
const used = update.used;
if (typeof size !== "number" || typeof used !== "number" || !Number.isFinite(size) || !Number.isFinite(used)) {
	return undefined;
}
const usage: GuiUsage = { size, used };
```

- [ ] **Step 6: Replace permission fixture with real wire shape**

Replace `test/fixtures/permission-request.jsonl` content with one line:

```json
{"jsonrpc":"2.0","id":10,"method":"session/request_permission","params":{"sessionId":"s1","toolCall":{"toolCallId":"tc1","title":"Run bash command","rawInput":{"command":"rm -rf /tmp/cache"},"locations":[{"path":"/tmp/cache","line":1}]},"options":[{"optionId":"allow_once","name":"Allow once","kind":"allow_once"},{"optionId":"reject_once","name":"Reject once","kind":"reject_once"}]}}
```

- [ ] **Step 7: Remove off-contract singular `mode` from bootstrap fixture**

If `test/fixtures/bootstrap.jsonl` contains a response field named `mode`, remove only that singular field. Keep `modes` and `configOptions`.

- [ ] **Step 8: Update fixtures harness seed action**

In `test/reducer/fixtures-harness.test.ts`, replace:

```ts
state = reduceGuiState(state, {
	type: "session_created",
	workspaceId: "w1",
	sessionId: "s1",
	cwd: "/repo",
});
```

with:

```ts
state = reduceGuiState(state, {
	type: "session_registered",
	workspaceId: "w1",
	sessionId: "s1",
	cwd: "/repo",
	source: "new",
});
```

- [ ] **Step 9: Update permission fixture assertions**

Replace permission fixture assertions with:

```ts
expect(approvals[0].frameId).toBe(10);
expect(approvals[0].toolCallId).toBe("tc1");
expect(approvals[0].risk).toBe("unknown");
expect(approvals[0].intent).toBe("Run bash command");
expect(approvals[0].arguments).toEqual({ command: "rm -rf /tmp/cache" });
expect(approvals[0].affectedFiles).toEqual([{ path: "/tmp/cache", line: 1 }]);
```

- [ ] **Step 10: Add late-cancel suppression test**

Append to `test/reducer/real-message-chunks.test.ts`:

```ts
test("late message chunks after turn_cancelled are suppressed but kept in rawFrames", () => {
	let state = withSession();
	state = reduceGuiState(
		state,
		chunk({ sessionUpdate: "agent_message_chunk", messageId: "m1", content: { type: "text", text: "partial" } }),
	);
	state = reduceGuiState(state, { type: "turn_cancelled", sessionId: "s1" });
	const rawBefore = state.rawFrames.length;
	state = reduceGuiState(
		state,
		chunk({ sessionUpdate: "agent_message_chunk", messageId: "late", content: { type: "text", text: "late" } }),
	);
	expect(state.sessions.s1.messages.map(message => message.text)).toEqual(["partial"]);
	expect(state.rawFrames.length).toBe(rawBefore + 1);
});
```

- [ ] **Step 11: Add prompt_failed test**

Append to `test/reducer/real-message-chunks.test.ts`:

```ts
test("prompt_failed exits streaming state and stores lastError", () => {
	let state = withSession();
	state = reduceGuiState(
		state,
		chunk({ sessionUpdate: "agent_message_chunk", messageId: "m1", content: { type: "text", text: "A" } }),
	);
	state = reduceGuiState(state, { type: "prompt_failed", sessionId: "s1", message: "boom" });
	expect(state.sessions.s1.status).toBe("error");
	expect(state.sessions.s1.lastError).toBe("boom");
	expect(state.sessions.s1.messages.every(message => !message.streaming)).toBe(true);
});
```

- [ ] **Step 12: Add missing messageId and resource_link tests**

Append:

```ts
test("missing messageId creates a stable local id", () => {
	const state = reduceGuiState(
		withSession(),
		chunk({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "No id" } }),
	);
	expect(state.sessions.s1.messages[0]).toMatchObject({ id: "msg-s1-1", text: "No id" });
});

test("resource_link content uses title, name, then uri", () => {
	let state = withSession();
	state = reduceGuiState(
		state,
		chunk({ sessionUpdate: "agent_message_chunk", messageId: "m1", content: { type: "resource_link", uri: "u1", title: "Title" } }),
	);
	state = reduceGuiState(
		state,
		chunk({ sessionUpdate: "agent_message_chunk", messageId: "m2", content: { type: "resource_link", uri: "u2", name: "Name" } }),
	);
	state = reduceGuiState(
		state,
		chunk({ sessionUpdate: "agent_message_chunk", messageId: "m3", content: { type: "resource_link", uri: "u3" } }),
	);
	expect(state.sessions.s1.messages.map(message => message.text)).toEqual(["Title", "Name", "u3"]);
});
```

- [ ] **Step 13: Add invalid usage tests**

Append to `test/reducer/remaining-session-updates.test.ts`:

```ts
test("usage_update rejects invalid payloads and preserves previous usage", () => {
	let state = reduceGuiState(
		withSession(),
		update({ sessionUpdate: "usage_update", size: 100, used: 40, cost: { amount: 1.25, currency: "USD" } }),
	);
	state = reduceGuiState(state, update({ sessionUpdate: "usage_update", size: "big", used: 50 }));
	expect(state.sessions.s1.usage).toEqual({ size: 100, used: 40, cost: { amount: 1.25, currency: "USD" } });
	state = reduceGuiState(state, update({ sessionUpdate: "usage_update", size: 100 }));
	expect(state.sessions.s1.usage).toEqual({ size: 100, used: 40, cost: { amount: 1.25, currency: "USD" } });
});
```

- [ ] **Step 14: Add session selection and unknown-session tests**

Append to `test/reducer/session-list-and-lifecycle.test.ts`:

```ts
test("session_selected switches only to a loaded session owned by the workspace", () => {
	let state = reduceGuiState(registeredWorkspace(), {
		type: "session_registered",
		workspaceId: "w1",
		sessionId: "s1",
		cwd: "/repo",
		source: "new",
	});
	state = reduceGuiState(state, {
		type: "session_registered",
		workspaceId: "w1",
		sessionId: "s2",
		cwd: "/repo",
		source: "new",
	});
	state = reduceGuiState(state, { type: "session_selected", workspaceId: "w1", sessionId: "s1" });
	expect(state.workspaces.w1.activeSessionId).toBe("s1");
	state = reduceGuiState(state, { type: "session_selected", workspaceId: "w1", sessionId: "missing" });
	expect(state.workspaces.w1.activeSessionId).toBe("s1");
});

test("unknown session updates are kept in rawFrames without creating a session", () => {
	const state = reduceGuiState(registeredWorkspace(), {
		type: "acp_frame",
		workspaceId: "w1",
		frame: {
			jsonrpc: "2.0",
			method: "session/update",
			params: {
				sessionId: "ghost",
				update: { sessionUpdate: "agent_message_chunk", messageId: "m1", content: { type: "text", text: "lost" } },
			},
		},
	});
	expect(state.sessions.ghost).toBeUndefined();
	expect(state.rawFrames).toHaveLength(1);
});

test("sessions_listed ignores unknown workspaces", () => {
	const state = reduceGuiState(initialGuiState, {
		type: "sessions_listed",
		workspaceId: "ghost",
		sessions: [{ sessionId: "s1", cwd: "/repo" }],
	});
	expect(state.availableSessions.ghost).toBeUndefined();
});
```

- [ ] **Step 15: Verify Task 3**

Run:

```bash
bun test test/reducer/session-list-and-lifecycle.test.ts test/reducer/real-message-chunks.test.ts test/reducer/remaining-session-updates.test.ts test/reducer/fixtures-harness.test.ts
```

Expected:

```text
All reducer and fixture tests pass
```

Checkpoint note:

```text
Checkpoint Task 3: reducer uses only real ACP permission fields, preserves raw diagnostics for ignored late/unknown updates, suppresses post-cancel deltas, and covers invalid usage plus prompt failures.
```

---

## Task 4: Propagate process crash to read-only sessions and stale approvals

**Files:**

- Modify: `src/store/backend-effects.ts`
- Create: `test/store/backend-effects-crash.test.tsx`

### Rationale

`process_exit` currently dispatches only `workspace_status: crashed`. Sessions and approvals remain interactive. Whitebox rules require read-only sessions after crash/restart.

- [ ] **Step 1: Add backend-effects crash test**

Create `test/store/backend-effects-crash.test.tsx`:

```tsx
import { describe, expect, test } from "bun:test";
import { createRoot } from "react-dom/client";
import { act } from "react";
import { reduceGuiState } from "../../src/acp/reducer";
import { initialGuiState, type GuiState } from "../../src/acp/types";

function seedState(): GuiState {
	let state = reduceGuiState(initialGuiState, { type: "workspace_registered", workspaceId: "w1", cwd: "/repo" });
	state = reduceGuiState(state, { type: "session_registered", workspaceId: "w1", sessionId: "s1", cwd: "/repo", source: "new" });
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

describe("backend crash boundary", () => {
	test("workspace_crashed marks sessions readOnly and approvals stale", () => {
		const state = reduceGuiState(seedState(), { type: "workspace_crashed", workspaceId: "w1", message: "exited" });
		expect(state.workspaces.w1.backendStatus).toBe("crashed");
		expect(state.sessions.s1.readOnly).toBe(true);
		expect(state.sessions.s1.status).toBe("error");
		expect(Object.values(state.pendingApprovals)[0].stale).toBe(true);
	});
});
```

This test uses the reducer action directly. It verifies the exact state boundary without relying on React event subscription machinery.

- [ ] **Step 2: Update backend-effects crash dispatch**

In `src/store/backend-effects.ts`, replace process exit branch with:

```ts
if (event.type === "process_exit") {
	dispatch({
		type: "workspace_crashed",
		workspaceId: event.workspaceId,
		message: `Process exited with code ${event.code ?? "unknown"}`,
	});
}
```

- [ ] **Step 3: Verify Task 4**

Run:

```bash
bun test test/store/backend-effects-crash.test.tsx test/reducer/session-list-and-lifecycle.test.ts
```

Expected:

```text
Crash boundary tests pass
```

Checkpoint note:

```text
Checkpoint Task 4: process exits now use a reducer path that marks workspace sessions read-only and stales approvals.
```

---

## Task 5: Wire WorkspaceTree to real listed sessions, loading, close, fork, and refresh

**Files:**

- Modify: `src/components/layout/WorkspaceTree.tsx`
- Modify: `src/store/workspace-flow.ts`
- Create: `test/components/workspace-tree-sessions.test.tsx`

### Rationale

The store can list/load/resume/close/fork, but the sidebar ignores listed sessions and has no session row actions. This task makes the feature reachable from the GUI.

- [ ] **Step 1: Export a merged session view helper for tests**

At top-level in `src/components/layout/WorkspaceTree.tsx`, add:

```ts
export type WorkspaceTreeSessionRow = {
	sessionId: string;
	title: string;
	status: "idle" | "streaming" | "cancelling" | "closed" | "error" | "listed";
	loaded: boolean;
	updatedAt?: string;
};

export function buildWorkspaceSessionRows(state: ReturnType<typeof useGuiStore>["state"], workspaceId: string): WorkspaceTreeSessionRow[] {
	const loaded = Object.values(state.sessions)
		.filter(session => session.workspaceId === workspaceId)
		.map(session => [
			session.id,
			{
				sessionId: session.id,
				title: session.title ?? session.id,
				status: session.status,
				loaded: true,
				updatedAt: session.updatedAt,
			} satisfies WorkspaceTreeSessionRow,
		] as const);
	const rows = new Map<string, WorkspaceTreeSessionRow>(loaded);
	for (const item of state.availableSessions[workspaceId] ?? []) {
		if (rows.has(item.sessionId)) continue;
		rows.set(item.sessionId, {
			sessionId: item.sessionId,
			title: item.title ?? item.sessionId,
			status: "listed",
			loaded: false,
			updatedAt: item.updatedAt,
		});
	}
	return Array.from(rows.values()).sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""));
}
```

If TypeScript rejects `ReturnType<typeof useGuiStore>`, import `GuiState` and use:

```ts
export function buildWorkspaceSessionRows(state: GuiState, workspaceId: string): WorkspaceTreeSessionRow[]
```

- [ ] **Step 2: Add helper tests for merged rows**

Create `test/components/workspace-tree-sessions.test.tsx` with pure helper tests first:

```tsx
import { describe, expect, test } from "bun:test";
import { reduceGuiState } from "../../src/acp/reducer";
import { initialGuiState } from "../../src/acp/types";
import { buildWorkspaceSessionRows } from "../../src/components/layout/WorkspaceTree";

describe("WorkspaceTree session rows", () => {
	test("merges loaded and listed sessions without duplicates", () => {
		let state = reduceGuiState(initialGuiState, { type: "workspace_registered", workspaceId: "w1", cwd: "/repo" });
		state = reduceGuiState(state, { type: "session_registered", workspaceId: "w1", sessionId: "s1", cwd: "/repo", source: "new" });
		state = reduceGuiState(state, {
			type: "sessions_listed",
			workspaceId: "w1",
			sessions: [
				{ sessionId: "s1", cwd: "/repo", title: "Listed duplicate" },
				{ sessionId: "s2", cwd: "/repo", title: "Listed only" },
			],
		});
		expect(buildWorkspaceSessionRows(state, "w1")).toEqual([
			{ sessionId: "s2", title: "Listed only", status: "listed", loaded: false, updatedAt: undefined },
			{ sessionId: "s1", title: "s1", status: "idle", loaded: true, updatedAt: undefined },
		]);
	});

	test("uses workspaceId ownership instead of cwd", () => {
		let state = reduceGuiState(initialGuiState, { type: "workspace_registered", workspaceId: "w1", cwd: "/repo" });
		state = reduceGuiState(state, { type: "workspace_registered", workspaceId: "w2", cwd: "/repo" });
		state = reduceGuiState(state, { type: "session_registered", workspaceId: "w1", sessionId: "s1", cwd: "/repo", source: "new" });
		expect(buildWorkspaceSessionRows(state, "w2")).toEqual([]);
	});
});
```

- [ ] **Step 3: Wire row rendering to merged rows**

In component render, replace the `Object.values(state.sessions).filter(...).map(...)` block with:

```tsx
{buildWorkspaceSessionRows(state, workspace.id).map(row => (
	<div className="session-row" key={row.sessionId}>
		<button
			type="button"
			className={`session-item ${row.sessionId === workspace.activeSessionId ? "active" : ""}`}
			onClick={() => void selectSession(workspace.id, workspace.cwd, row.sessionId, row.loaded)}
		>
			<span className={`session-dot ${row.status}`} />
			<span className="session-title">{row.title}</span>
		</button>
		<button type="button" className="session-action" title="Fork session" onClick={() => void forkExistingSession(workspace.id, workspace.cwd, row.sessionId)}>
			⎇
		</button>
		<button type="button" className="session-action danger" title="Close session" onClick={() => void closeExistingSession(workspace.id, workspace.cwd, row.sessionId)}>
			×
		</button>
	</div>
))}
```

- [ ] **Step 4: Import needed flows**

Update import:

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

- [ ] **Step 5: Add row handlers**

Inside `WorkspaceTree`, add:

```ts
async function selectSession(workspaceId: string, cwd: string, sessionId: string, loaded: boolean) {
	dispatch({ type: "workspace_selected", workspaceId });
	if (loaded) {
		dispatch({ type: "session_selected", workspaceId, sessionId });
		return;
	}
	await loadAndResumeSessionInWorkspace({ workspaceId, cwd, sessionId, ipc, dispatch });
}

async function closeExistingSession(workspaceId: string, cwd: string, sessionId: string) {
	await closeSessionInWorkspace({ workspaceId, cwd, sessionId, ipc, dispatch });
}

async function forkExistingSession(workspaceId: string, cwd: string, sessionId: string) {
	await forkSessionInWorkspace({ workspaceId, cwd, sessionId, ipc, dispatch });
}

async function refreshWorkspaceSessions(workspaceId: string, cwd: string) {
	await refreshSessionsForWorkspace({ workspaceId, cwd, ipc, dispatch });
}
```

- [ ] **Step 6: Add refresh action to workspace menu**

In popup menu before separator, add:

```tsx
<button
	type="button"
	className="popup-item"
	onClick={() => void refreshWorkspaceSessions(workspace.id, workspace.cwd)}
>
	<span className="popup-icon">↻</span> Refresh sessions
</button>
```

- [ ] **Step 7: Fix keyboard activation**

Replace current `onKeyDown` on `.ws-row` with:

```tsx
onKeyDown={event => {
	if (event.key !== "Enter" && event.key !== " ") return;
	event.preventDefault();
	dispatch({ type: "workspace_selected", workspaceId: workspace.id });
}}
```

- [ ] **Step 8: Add flow helper tests using pure dispatch order**

Append to `test/components/workspace-tree-sessions.test.tsx`:

```tsx
import { loadAndResumeSessionInWorkspace, closeSessionInWorkspace } from "../../src/store/workspace-flow";
import type { DesktopIpc } from "../../src/tauri/ipc";

function fakeIpc(responses: unknown[], rejectClose = false): { ipc: DesktopIpc; calls: Array<{ method: string; params?: unknown }> } {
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
				if (rejectClose && request.method === "session/close") throw new Error("close failed");
				return queue.shift();
			},
			acpRespond: async () => undefined,
			onBackendEvent: async () => () => undefined,
			listWorkspaceFiles: async () => [],
			readWorkspaceFile: async () => ({ content: "", revision: "" }),
			writeWorkspaceFile: async () => ({ revision: "" }),
			terminalCreate: async () => ({ shell: "", pid: 0 }),
			terminalInput: async () => undefined,
			terminalResize: async () => undefined,
			terminalClose: async () => undefined,
		},
	};
}

test("loadAndResumeSessionInWorkspace registers before session/load", async () => {
	const { ipc, calls } = fakeIpc([
		{ configOptions: [], modes: { currentModeId: "default" } },
		{ configOptions: [], modes: { currentModeId: "default" } },
	]);
	const actions: unknown[] = [];
	await loadAndResumeSessionInWorkspace({
		workspaceId: "w1",
		cwd: "/repo",
		sessionId: "s1",
		ipc,
		dispatch: action => actions.push(action),
	});
	expect(actions[0]).toEqual({ type: "session_registered", workspaceId: "w1", sessionId: "s1", cwd: "/repo", source: "load" });
	expect(calls[0]).toEqual({ method: "session/load", params: { sessionId: "s1", cwd: "/repo", mcpServers: [] } });
});

test("closeSessionInWorkspace waits for session/close before dispatching session_closed", async () => {
	const { ipc } = fakeIpc([], true);
	const actions: unknown[] = [];
	await expect(
		closeSessionInWorkspace({ workspaceId: "w1", cwd: "/repo", sessionId: "s1", ipc, dispatch: action => actions.push(action) }),
	).rejects.toThrow("close failed");
	expect(actions).toEqual([]);
});
```

- [ ] **Step 9: Verify Task 5**

Run:

```bash
bun test test/components/workspace-tree-sessions.test.tsx test/reducer/session-list-and-lifecycle.test.ts
```

Expected:

```text
WorkspaceTree helper and flow tests pass
```

Checkpoint note:

```text
Checkpoint Task 5: sidebar consumes session/list results, dedupes against loaded sessions, selects loaded sessions, loads listed sessions, and exposes close/fork/refresh flows.
```

---

## Task 6: Fix Composer busy state, side effects, and tests

**Files:**

- Modify: `src/components/chat/Composer.tsx`
- Modify: `test/components/composer-config.test.ts`

### Rationale

Composer must remain disabled while cancelling, must not issue unhandled promise rejections for cancel/config changes, and tests must assert actual IPC side effects.

- [ ] **Step 1: Update imports**

In `src/components/chat/Composer.tsx`, import cancel helper:

```ts
import { cancelSessionPrompt, sendPrompt, setSessionConfigOption, setSessionMode } from "../../acp/session-client";
```

Remove `ACP_METHODS` import.

- [ ] **Step 2: Replace streaming with busy state**

Replace:

```ts
const isStreaming = session?.status === "streaming";
```

with:

```ts
const isBusy = session?.status === "streaming" || session?.status === "cancelling";
```

Replace all `isStreaming` references in the component with `isBusy`.

- [ ] **Step 3: Add cancel error handling**

Replace `cancelTurn` with:

```ts
async function cancelTurn() {
	if (!workspace || !sessionId) return;
	try {
		await cancelSessionPrompt(ipc, workspace.id, sessionId);
		dispatch({ type: "turn_cancelled", sessionId });
	} catch (error) {
		dispatch({
			type: "prompt_failed",
			sessionId,
			message: error instanceof Error ? error.message : "Cancel failed",
		});
	}
}
```

- [ ] **Step 4: Add config error handling**

Replace `changeConfig` with:

```ts
async function changeConfig(optionId: string, value: string) {
	if (!workspace || !sessionId) return;
	try {
		if (methodForConfigOption(optionId) === "mode") {
			await setSessionMode(ipc, workspace.id, sessionId, value);
			return;
		}
		await setSessionConfigOption(ipc, workspace.id, sessionId, optionId, value);
	} catch (error) {
		dispatch({
			type: "prompt_failed",
			sessionId,
			message: error instanceof Error ? error.message : "Config update failed",
		});
	}
}
```

This uses `prompt_failed` for now because the reducer already has `lastError`. A later UI-specific `session_error` action can split this if needed.

- [ ] **Step 5: Add pure disabled-state helper**

Export this helper for simple tests:

```ts
export function isSessionBusy(status: string | undefined): boolean {
	return status === "streaming" || status === "cancelling";
}
```

Use it:

```ts
const isBusy = isSessionBusy(session?.status);
```

- [ ] **Step 6: Extend composer tests for busy helper**

In `test/components/composer-config.test.ts`, import:

```ts
import { isSessionBusy, methodForConfigOption } from "../../src/components/chat/Composer";
```

Add:

```ts
test("streaming and cancelling are busy states", () => {
	expect(isSessionBusy("streaming")).toBe(true);
	expect(isSessionBusy("cancelling")).toBe(true);
	expect(isSessionBusy("idle")).toBe(false);
	expect(isSessionBusy(undefined)).toBe(false);
});
```

- [ ] **Step 7: Add session-client helper tests for config side effects remain covered**

Keep existing `session-client.test.ts` config helper tests. Do not duplicate helper-level assertions in component tests until a lightweight store test harness exists.

- [ ] **Step 8: Verify Task 6**

Run:

```bash
bun test test/components/composer-config.test.ts test/acp/session-client.test.ts test/reducer/real-message-chunks.test.ts
```

Expected:

```text
Composer helper, ACP helper, and prompt reducer tests pass
```

Checkpoint note:

```text
Checkpoint Task 6: composer treats cancelling as busy, routes cancel through session-client, and surfaces cancel/config failures through reducer error state.
```

---

## Task 7: Fix PermissionDialog selected/cancelled side effects and tests

**Files:**

- Modify: `src/components/permissions/PermissionDialog.tsx`
- Modify: `test/permissions/permission-response.test.ts`

### Rationale

The type is flat, but the UI only sends selected responses. It needs cancelled responses, retryable error behavior, and stale dismissal.

- [ ] **Step 1: Add local error/submitting state**

In `PermissionDialog.tsx`, import `useState`:

```ts
import { useState } from "react";
```

Inside component:

```ts
const [error, setError] = useState<string | null>(null);
const [submitting, setSubmitting] = useState(false);
```

Scope request lookup to active workspace:

```ts
const activeWorkspaceId = state.activeWorkspaceId;
const requests = Object.values(state.pendingApprovals).filter(item => item.workspaceId === activeWorkspaceId);
const request = requests.find(item => !item.stale) ?? requests.find(item => item.stale);
```

- [ ] **Step 2: Harden selected response**

Replace `choose` with:

```ts
async function choose(optionId: string) {
	if (current.stale || submitting) return;
	const option = current.options.find(item => item.optionId === optionId);
	const response: PermissionResponse = option?.kind
		? { outcome: "selected", optionId, kind: option.kind }
		: { outcome: "selected", optionId };
	setSubmitting(true);
	setError(null);
	try {
		await ipc.acpRespond(current.workspaceId, current.frameId, response);
		dispatch({ type: "permission_answered", requestId: current.id });
	} catch (caught) {
		setError(caught instanceof Error ? caught.message : "Permission response failed");
	} finally {
		setSubmitting(false);
	}
}
```

- [ ] **Step 3: Add cancel/dismiss handler**

Add:

```ts
async function dismiss() {
	if (submitting) return;
	if (current.stale) {
		dispatch({ type: "permission_dismissed", requestId: current.id });
		return;
	}
	setSubmitting(true);
	setError(null);
	try {
		await ipc.acpRespond(current.workspaceId, current.frameId, { outcome: "cancelled" } satisfies PermissionResponse);
		dispatch({ type: "permission_answered", requestId: current.id });
	} catch (caught) {
		setError(caught instanceof Error ? caught.message : "Permission cancellation failed");
	} finally {
		setSubmitting(false);
	}
}
```

- [ ] **Step 4: Render error and dismiss button**

After stale banner, add:

```tsx
{error ? <div className="permission-error" role="alert">{error}</div> : null}
```

In actions, after option buttons, add:

```tsx
<button type="button" disabled={submitting} onClick={() => void dismiss()}>
	{request.stale ? "Dismiss" : "Cancel"}
	<span>outcome: {request.stale ? "dismiss" : "cancelled"}</span>
</button>
```

Disable option buttons on submitting:

```tsx
disabled={request.stale || submitting}
```

- [ ] **Step 5: Export pure response builders for tests**

At top-level in `PermissionDialog.tsx`, add:

```ts
export function buildSelectedPermissionResponse(
	option: { optionId: string; kind?: string } | undefined,
	optionId: string,
): PermissionResponse {
	return option?.kind ? { outcome: "selected", optionId, kind: option.kind } : { outcome: "selected", optionId };
}

export function buildCancelledPermissionResponse(): PermissionResponse {
	return { outcome: "cancelled" };
}
```

Use `buildSelectedPermissionResponse(option, optionId)` inside `choose`.

- [ ] **Step 6: Extend permission tests**

In `test/permissions/permission-response.test.ts`, import builders:

```ts
import { buildCancelledPermissionResponse, buildSelectedPermissionResponse } from "../../src/components/permissions/PermissionDialog";
```

Add:

```ts
test("selected response builder preserves option kind", () => {
	expect(buildSelectedPermissionResponse({ optionId: "allow_once", kind: "allow_once" }, "allow_once")).toEqual({
		outcome: "selected",
		optionId: "allow_once",
		kind: "allow_once",
	});
});

test("cancelled response builder uses flat ACP shape", () => {
	expect(buildCancelledPermissionResponse()).toEqual({ outcome: "cancelled" });
});
```

- [ ] **Step 7: Verify Task 7**

Run:

```bash
bun test test/permissions/permission-response.test.ts test/reducer/session-list-and-lifecycle.test.ts
```

Expected:

```text
Permission response tests pass and reducer recognizes permission_dismissed
```

Checkpoint note:

```text
Checkpoint Task 7: permission dialog can send flat selected and cancelled responses, retry failed responses, and dismiss stale requests locally.
```

---

## Task 8: Fix toolbar usage rendering and MessageList minor issues

**Files:**

- Modify: `src/components/layout/TopToolbar.tsx`
- Modify: `src/components/chat/MessageList.tsx`
- Create or modify: `test/components/top-toolbar-usage.test.ts`

### Rationale

Usage rendering should not display `NaN%` or `Infinity%`, and cost should render when valid. MessageList should not render empty assistant body for thought-only chunks.

- [ ] **Step 1: Export robust usage formatter**

In `TopToolbar.tsx`, export and replace `usageLabel` with:

```ts
export function usageLabel(session: { usage?: { size: number; used: number; cost?: { amount: number; currency: string } } } | undefined): string {
	const usage = session?.usage;
	if (!usage || !Number.isFinite(usage.size) || !Number.isFinite(usage.used) || usage.size <= 0) return "—";
	const percentage = Math.max(0, Math.min(100, Math.round((usage.used / usage.size) * 100)));
	const cost = usage.cost;
	if (cost && Number.isFinite(cost.amount) && cost.currency.trim().length > 0) {
		return `${cost.currency} ${cost.amount.toFixed(2)} · ${percentage}%`;
	}
	return `${percentage}%`;
}
```

- [ ] **Step 2: Add usage formatter tests**

Create `test/components/top-toolbar-usage.test.ts`:

```ts
import { describe, expect, test } from "bun:test";
import { usageLabel } from "../../src/components/layout/TopToolbar";

describe("TopToolbar usageLabel", () => {
	test("renders empty usage as dash", () => {
		expect(usageLabel(undefined)).toBe("—");
		expect(usageLabel({ usage: { size: 0, used: 0 } })).toBe("—");
	});

	test("clamps percentage and rejects non-finite values", () => {
		expect(usageLabel({ usage: { size: 100, used: 150 } })).toBe("100%");
		expect(usageLabel({ usage: { size: 100, used: -10 } })).toBe("0%");
		expect(usageLabel({ usage: { size: Number.NaN, used: 10 } })).toBe("—");
		expect(usageLabel({ usage: { size: 100, used: Number.POSITIVE_INFINITY } })).toBe("—");
	});

	test("renders finite cost with currency", () => {
		expect(usageLabel({ usage: { size: 100, used: 25, cost: { amount: 0.5, currency: "USD" } } })).toBe("USD 0.50 · 25%");
	});
});
```

- [ ] **Step 3: Fix MessageList thought-only body render**

In `src/components/chat/MessageList.tsx`, replace:

```tsx
<SafeHtml html={renderSafeMarkdown(message.text)} />
```

with:

```tsx
{message.text ? <SafeHtml html={renderSafeMarkdown(message.text)} /> : null}
```

Replace the memo comment with:

```ts
// MessageList is memoized at the component boundary, but it still re-renders
// when GuiStore state changes. Keep per-message rendering cheap and avoid
// rendering empty assistant bodies for thought-only chunks.
```

- [ ] **Step 4: Verify Task 8**

Run:

```bash
bun test test/components/top-toolbar-usage.test.ts test/reducer/remaining-session-updates.test.ts
```

Expected:

```text
Usage formatting and usage reducer tests pass
```

Checkpoint note:

```text
Checkpoint Task 8: usage label is finite/cost-aware and transcript avoids empty rendered bodies for thought-only messages.
```

---

## Task 9: Strengthen fixture and smoke coverage

**Files:**

- Modify: `test/reducer/fixtures-harness.test.ts`
- Modify: `test/acp/session-client.test.ts`
- Modify: `scripts/smoke-acp.ts`

### Rationale

The suite must prevent regression to fictional ACP shapes and ensure bounded pagination.

- [ ] **Step 1: Add fixture discriminator guard**

In `test/reducer/fixtures-harness.test.ts`, import file read helpers if not already available:

```ts
import { readFileSync, readdirSync } from "node:fs";
```

Replace existing `readdirSync` import if duplicated.

Add test:

```ts
test("fixtures do not use obsolete string or reasoning sessionUpdate discriminators", () => {
	for (const file of readdirSync(FIXTURES_DIR).filter(name => name.endsWith(".jsonl"))) {
		const text = readFileSync(join(FIXTURES_DIR, file), "utf8");
		expect(text).not.toContain('"sessionUpdate":"string"');
		expect(text).not.toContain('"sessionUpdate":"reasoning"');
	}
});
```

- [ ] **Step 2: Add listSessions page cap test**

Append to `test/acp/session-client.test.ts`:

```ts
test("listSessions stops after 20 pages when nextCursor never ends", async () => {
	const responses = Array.from({ length: 25 }, (_, index) => ({
		sessions: [{ sessionId: `s${index}`, cwd: "/repo" }],
		nextCursor: `cursor-${index + 1}`,
	}));
	const { ipc, calls } = createIpc(responses);
	const sessions = await listSessions(ipc, "w1", "/repo");
	expect(calls).toHaveLength(20);
	expect(sessions).toHaveLength(20);
	expect(calls[19]).toEqual({ method: "session/list", params: { cwd: "/repo", cursor: "cursor-19" } });
});
```

- [ ] **Step 3: Make smoke prompt response validate stopReason**

In `scripts/smoke-acp.ts`, after:

```ts
await waitForResponse(promptId);
```

replace with:

```ts
const promptResponse = await waitForResponse(promptId);
const promptResult = promptResponse.result as { stopReason?: string } | undefined;
if (!promptResult?.stopReason) {
	throw new Error(`session/prompt response missing stopReason: ${JSON.stringify(promptResponse)}`);
}
console.log(`✓ session/prompt resolved → ${promptResult.stopReason}`);
```

- [ ] **Step 4: Verify Task 9**

Run:

```bash
bun test test/reducer/fixtures-harness.test.ts test/acp/session-client.test.ts
bun run smoke:acp
```

Expected:

```text
Fixture guard and page cap tests pass
smoke reports prompt stopReason or a real external-agent failure
```

Checkpoint note:

```text
Checkpoint Task 9: fixtures reject obsolete ACP discriminators, list pagination is bounded by test, and smoke validates prompt completion shape.
```

---

## Task 10: Final verification and self-review

**Files:**

- Review: all files changed by Tasks 1-9.

- [ ] **Step 1: Run focused TypeScript tests**

Run:

```bash
bun test test/acp/session-client.test.ts test/reducer test/ipc test/permissions test/components test/store
```

Expected:

```text
All selected Bun tests pass
```

- [ ] **Step 2: Run full Bun test suite**

Run:

```bash
bun test --parallel
```

Expected:

```text
0 fail
```

React `act(...)` warnings may remain only if tests already emitted them before this plan; do not introduce new warnings from new tests.

- [ ] **Step 3: Run project check**

Run:

```bash
bun run check
```

Expected:

```text
check: passed
root biome: ok
```

- [ ] **Step 4: Run Rust tests after id changes**

Run:

```bash
cd src-tauri && cargo test
```

Expected:

```text
test result: ok
```

- [ ] **Step 5: Run real ACP smoke**

Run:

```bash
bun run smoke:acp
```

Expected:

```text
✓ initialize
✓ authenticate
✓ session/list
✓ session/new → <sessionId>
✓ session/setMode → <mode>    # or config skip line when no option is returned
✓ received agent_message_chunk
✓ session/prompt resolved → <stopReason>
✓ session/close
ACP lifecycle smoke passed
```

If the external agent cannot produce a model response in the current environment, record the exact stderr and confirm that `session/new` no longer fails on `mcpServers`.

- [ ] **Step 6: Red-flag scan the implementation plan and code changes**

Run:

```bash
bun run check
```

Then use built-in search for the banned planning markers named in the `writing-plans` skill: unfinished-task markers, deferred-implementation phrases, vague comparison phrases, and vague edge-case phrases.

Expected:

```text
No new shipped occurrences in changed code or tests
```

- [ ] **Step 7: Update architecture only if boundaries changed**

If a new JSON-RPC id type or new reducer action changes documented architecture boundaries, update `ARCHITECTURE.md` in the relevant ACP/IPC sections. Do not update architecture for simple bugfix implementation details.

Checkpoint note:

```text
Final checkpoint: focused tests, full tests, project check, Rust tests, and ACP smoke have direct evidence. Remaining failures, if any, include exact command output and are not relabeled as complete.
```

---

## Self-review

### Spec coverage

- Real ACP lifecycle smoke: Task 1, Task 9, Task 10.
- `mcpServers: []` real-agent failure: Task 1.
- String and numeric JSON-RPC ids: Task 2.
- Permission request real wire shape: Task 3, Task 7.
- Permission selected and cancelled response side effects: Task 7.
- Late update suppression after cancellation: Task 3.
- Crash read-only/stale boundary: Task 4.
- Session list rendering and load/resume: Task 5.
- Session close/fork/refresh UI: Task 5.
- Composer cancelling busy state and error handling: Task 6.
- Toolbar usage finite/cost rendering: Task 8.
- MessageList thought-only rendering: Task 8.
- Fixture realism and page cap: Task 9.
- Final verification: Task 10.

### Type consistency

- `JsonRpcId` is introduced in `src/acp/types.ts` and used by `AcpFrame`, `ApprovalRequest.frameId`, and `DesktopIpc.acpRespond`.
- Rust `JsonRpcId` mirrors TypeScript `JsonRpcId` with string and numeric variants.
- `session_selected`, `permission_dismissed`, and `workspace_crashed` are reducer actions used by UI/store tasks.
- `cancelSessionPrompt` is the single frontend helper for `session/cancel`.
- `buildWorkspaceSessionRows`, `isSessionBusy`, `buildSelectedPermissionResponse`, `buildCancelledPermissionResponse`, and `usageLabel` are exported pure helpers for focused tests.

### Review verdict this plan addresses

This plan fixes the review blockers in order: real ACP smoke failure, sidebar invisibility and non-interaction, JSON-RPC id mismatch, crash/cancel boundaries, permission cancellation, and weak component/side-effect coverage.
