# Session List and Agent Chat — ACP Wiring Design Spec

**Date**: 2026-07-04
**Status**: Draft, revised after protocol/code review
**Depends on**: `ACP.md` (ACP surface reference), `docs/superpowers/specs/2026-07-03-desktop-gui-design.md`
**Scope**: Fix the gap between the implemented GUI and the real ACP protocol surface. Make the session list, agent chat panel, composer configuration controls, and permission responses work against `omp acp`.

---

## 1. Problem

The current implementation has five protocol-level failures.

### 1.1 Session list does not exist

- `session/list` is defined in `src/acp/methods.ts` but never called.
- `session/load`, `session/resume`, and `session/close` are defined but never called.
- `unstable/forkSession` is missing from `src/acp/methods.ts`.
- The left sidebar shows only sessions created during the current app run through `session_created`.
- Existing oh-my-pi sessions stored on disk are invisible.
- Switching between sessions, resuming past sessions, closing sessions, and forking sessions are not implemented.
- The `_omp/sessions/listAll` and `_omp/chats/byCwd` extension methods documented in `ACP.md` §10 are not used. They remain out of scope for v1 unless the sidebar later needs cross-workspace/project discovery; this spec uses `session/list` for the active workspace.

### 1.2 Agent chat panel drops assistant output

The reducer checks for these obsolete discriminators:

```ts
update.sessionUpdate === "string"
update.sessionUpdate === "reasoning"
```

The real agent emits these ACP discriminators (`ACP.md` §5):

```ts
"agent_message_chunk"
"agent_thought_chunk"
```

The reducer also reads delta text from `update.text`; ACP message chunks carry text in `update.content.text`.

Result: assistant messages and thinking chunks are silently dropped. The chat panel can show user prompts only because the frontend adds them optimistically.

Fixture files that contain message chunks also use the obsolete discriminator and field shapes, so tests currently pass against a fictional protocol.

### 1.3 Session lifecycle responses discard initial configuration

ACP lifecycle methods return session configuration state:

| Method | Response |
|---|---|
| `session/new` | `{ sessionId, configOptions, modes }` |
| `session/load` | `{ configOptions, modes }` |
| `session/resume` | `{ configOptions, modes }` |
| `unstable/forkSession` | `{ sessionId, configOptions, modes }` |

Current `createSession` returns only `sessionId`, and `session_created` initializes:

```ts
modes: []
configOptions: {}
```

This loses the authoritative initial config returned by ACP. Composer selects can stay empty even after a valid session is created or loaded.

### 1.4 Seven ACP update types are unhandled or incomplete

| Discriminator | Source | Current status |
|---|---|---|
| `agent_message_chunk` | `ACP.md` §5 | dropped |
| `agent_thought_chunk` | `ACP.md` §5 | dropped |
| `user_message_chunk` | `ACP.md` §5/§13 | dropped; required for `session/load` replay |
| `session_info_update` | `ACP.md` §5 | dropped; title stays as session ID |
| `plan` | `ACP.md` §5 | dropped |
| `current_mode_update` | `ACP.md` §5 | dropped |
| `available_commands_update` | `ACP.md` §5 | dropped |
| `usage_update` | `ACP.md` §5 | dropped; toolbar context ring is hardcoded |

### 1.5 Session lifecycle and config method constants are wrong or missing

| Method | Correct ACP name | Current status |
|---|---|---|
| List sessions | `session/list` | defined, never called |
| Load session | `session/load` | defined, never called |
| Resume session | `session/resume` | defined, never called |
| Close session | `session/close` | defined, never called |
| Fork session | `unstable/forkSession` | missing from `ACP_METHODS` |
| Change mode | `session/setMode` | current code uses wrong `session/set_mode` |
| Change config option | `session/setConfigOption` | current code uses wrong `session/set_config_option` |

### 1.6 Permission responses use the wrong wire shape

ACP permission responses are flat (`ACP.md` §7):

```ts
{ outcome: "selected", optionId: string }
{ outcome: "cancelled" }
```

Current GUI type and dialog send a nested shape:

```ts
{ outcome: { outcome: "selected", optionId } }
```

That response does not match the ACP wire contract.

---

## 2. Design

### 2.1 Fix ACP method constants first

Update `src/acp/methods.ts` before wiring UI calls:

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

Tests must assert the camelCase ACP names exactly. Do not use `session/set_mode` or `session/set_config_option`.

### 2.2 Represent lifecycle responses

Add a reusable lifecycle response type:

```ts
type SessionBootstrapResult = {
  sessionId: SessionId;
  cwd: string;
  configOptions: GuiConfigOption[];
  modes: unknown;
};

type SessionResumeResult = {
  configOptions: GuiConfigOption[];
  modes: unknown;
};
```

`createSession`, `loadSession`, `resumeSession`, and `forkSession` must validate and return these values rather than discarding them.

Reducer action:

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
| {
    type: "session_config_received";
    sessionId: SessionId;
    configOptions?: GuiConfigOption[];
    modes?: unknown;
  }
```

`session_registered` replaces the current `session_created` action. Existing callsites may keep the old action only as a temporary compatibility wrapper, but new code must use `session_registered` so loaded and forked sessions are not mislabeled as newly created.

Reducer behavior:

- create the session if missing;
- set `workspace.activeSessionId` to `sessionId`;
- initialize `configOptions` from the lifecycle response;
- initialize `modes` from the lifecycle response;
- preserve existing messages/tool calls if the session already exists;
- set `readOnly: false` unless the workspace process is stopped or crashed.

### 2.3 Fix message chunk handling by `messageId`

Handle real ACP message discriminators:

| ACP discriminator | GUI behavior |
|---|---|
| `agent_message_chunk` | append `content.text` into assistant message text |
| `agent_thought_chunk` | append `content.text` into assistant message thought |
| `user_message_chunk` | add replay message from `content` as non-streaming |

Text extraction:

```ts
function textFromContentBlock(content: unknown): string {
  if (!isRecord(content)) return "";
  if (content.type === "text" && typeof content.text === "string") return content.text;
  if (content.type === "resource_link" && typeof content.uri === "string") return content.title ?? content.name ?? content.uri;
  return "";
}
```

Message identity:

- Use `update.messageId` as `GuiMessage.id` when present.
- If `messageId` is absent or invalid, generate a local ID and keep the frame in raw diagnostics.
- Merge chunks by `messageId`, not by “last message”.
- Preserve message order by first arrival.
- If an existing message with that `messageId` is found, append into that message even when it is not the last array element.

Assistant message behavior:

```ts
if (update.sessionUpdate === "agent_message_chunk") {
  return upsertAssistantMessageChunk(state, session.id, update.messageId, textFromContentBlock(update.content), "text");
}

if (update.sessionUpdate === "agent_thought_chunk") {
  return upsertAssistantMessageChunk(state, session.id, update.messageId, textFromContentBlock(update.content), "thought");
}
```

User replay behavior:

```ts
if (update.sessionUpdate === "user_message_chunk") {
  return upsertReplayUserMessage(state, session.id, update.messageId, textFromContentBlock(update.content));
}
```

`user_message_chunk` is an ACP replay bucket that can include historical user, developer, custom, shell, Python, and compaction messages. ACP does not expose the original internal role in this chunk. V1 maps it to `role: "user"` and marks it as replayed through a future optional display field if needed. Unsupported non-text content is ignored in the transcript and remains visible in raw ACP diagnostics.

### 2.4 Prompt completion finalizes streaming messages

ACP does not send a final message chunk with `status: "complete"`. Completion is the `session/prompt` response:

```ts
{ stopReason: "end_turn" | "max_tokens" | "max_turn_requests" | "refusal" | "cancelled", usage?: Usage }
```

New reducer action:

```ts
| { type: "prompt_completed"; sessionId: SessionId; stopReason?: string; usage?: GuiUsage }
| { type: "prompt_failed"; sessionId: SessionId; message: string }
```

Reducer behavior:

- finalize every streaming message in that session, not only the last one;
- if `usage` is valid, update `session.usage`;
- if `stopReason === "cancelled"`, keep cancellation semantics: approvals stale, late updates suppressed, and do not silently revert a `cancelling`/read-only session to normal idle;
- otherwise set session status to `"idle"`.

`Composer.submit` must await `sendPrompt` and dispatch completion or failure:

```ts
try {
  const response = await sendPrompt(ipc, workspace.id, sessionId, prompt);
  dispatch({
    type: "prompt_completed",
    sessionId,
    stopReason: isRecord(response) && typeof response.stopReason === "string" ? response.stopReason : undefined,
    usage: parseUsage(response),
  });
} catch (error) {
  dispatch({ type: "prompt_failed", sessionId, message: error instanceof Error ? error.message : "Prompt failed" });
}
```

`cancelTurn` should still dispatch `turn_cancelled` immediately for responsive UI, then the eventual `prompt_completed` with `stopReason: "cancelled"` confirms finalization.

### 2.5 Session list with real pagination

Add state:

```ts
export type SessionListItem = {
  sessionId: SessionId;
  cwd: string;
  title?: string;
  updatedAt?: string;
  raw?: unknown;
};

// In GuiState
availableSessions: Record<WorkspaceId, SessionListItem[]>;
```

Reducer action:

```ts
| { type: "sessions_listed"; workspaceId: WorkspaceId; sessions: SessionListItem[] }
```

`listSessions` must follow `nextCursor`:

```ts
export async function listSessions(
  ipc: DesktopIpc,
  workspaceId: WorkspaceId,
  cwd: string,
): Promise<SessionListItem[]> {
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
```

The 20-page cap bounds a bad cursor loop to 1,000 sessions at the current ACP page size.

Sidebar rendering:

- render loaded sessions from `state.sessions` and listed sessions from `availableSessions` as a single merged list keyed by `sessionId`;
- loaded session state wins for status/read-only/active markers;
- `availableSessions` title and `updatedAt` can enrich loaded sessions;
- do not show duplicate rows for the same `sessionId`.

Refresh policy:

- call `listSessions` after workspace authentication;
- call it after creating/forking/closing a session;
- call it when the user selects manual refresh in the workspace row popup;
- do not poll automatically in v1.

Workspace open behavior for v1:

1. initialize;
2. authenticate;
3. call `session/list` and dispatch `sessions_listed`;
4. create a fresh `session/new` only if the product keeps the current “open workspace starts a fresh active session” behavior;
5. otherwise show the session list and wait for user selection.

The implementation must choose one behavior explicitly. Do not create an implicit fresh session if the intended UX is “resume an existing session first”.

### 2.6 Session load and resume

Clicking an existing listed session must not lose replay frames.

Correct sequence:

```ts
dispatch({
  type: "session_registered",
  workspaceId,
  sessionId,
  cwd,
  source: "load",
});

const loadResult = await loadSession(ipc, workspaceId, sessionId, cwd);
dispatch({
  type: "session_config_received",
  sessionId,
  configOptions: loadResult.configOptions,
  modes: loadResult.modes,
});

const resumeResult = await resumeSession(ipc, workspaceId, sessionId, cwd);
dispatch({
  type: "session_config_received",
  sessionId,
  configOptions: resumeResult.configOptions,
  modes: resumeResult.modes,
});
```

Reason: `session/load` replays history by emitting `session/update` notifications. The reducer must already know the `sessionId` before those notifications arrive.

IPC helpers:

```ts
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
```

### 2.7 Session close

Closing a session tab is distinct from closing a workspace.

Recommended UI flow:

1. Disable close controls for that row or mark the session `closing` locally.
2. Call `session/close` with `{ sessionId }`.
3. On success, dispatch `session_closed`.
4. On failure, keep the session in state and surface the error.

Reducer action:

```ts
| { type: "session_closed"; workspaceId: WorkspaceId; sessionId: SessionId }
```

Reducer behavior:

- remove the session from `state.sessions`;
- remove matching item from `state.availableSessions[workspaceId]`;
- mark pending approvals for that session stale;
- if it was active, select the next loaded session in the workspace;
- if no loaded session remains, clear `workspace.activeSessionId` and show empty chat state;
- do not auto-load a merely available session as a side effect of close.

IPC helper:

```ts
export async function closeSession(ipc: DesktopIpc, workspaceId: WorkspaceId, sessionId: SessionId): Promise<void> {
  await ipc.acpRequest({ workspaceId, method: ACP_METHODS.closeSession, params: { sessionId } });
}
```

### 2.8 Fork session

Add `forkSession` to `ACP_METHODS` as `"unstable/forkSession"`.

IPC helper:

```ts
export async function forkSession(
  ipc: DesktopIpc,
  workspaceId: WorkspaceId,
  sessionId: SessionId,
  cwd: string,
): Promise<SessionBootstrapResult> {
  const response = await ipc.acpRequest({ workspaceId, method: ACP_METHODS.forkSession, params: { sessionId, cwd } });
  return parseSessionBootstrapResult(response, cwd);
}
```

On success:

```ts
dispatch({
  type: "session_registered",
  workspaceId,
  sessionId: result.sessionId,
  cwd,
  source: "fork",
  forkedFrom: sessionId,
  configOptions: result.configOptions,
  modes: result.modes,
});
```

Refresh `session/list` after fork succeeds.

### 2.9 Config option changes

Wire composer controls to ACP methods:

```ts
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
```

Composer behavior:

- render `configOptions` as real `<select>` controls;
- if `option.id === "mode"`, call `setSessionMode` with the selected value;
- otherwise call `setSessionConfigOption`;
- disable controls while session is streaming/cancelling/read-only;
- do not hard-code the set of mode/model/thinking controls;
- update UI from `config_option_update` and lifecycle responses, not from optimistic assumptions.

### 2.10 Handle remaining ACP update types

#### `session_info_update`

Update title and `updatedAt`:

```ts
if (update.sessionUpdate === "session_info_update") {
  return updateSession(state, session.id, {
    title: typeof update.title === "string" ? update.title : session.title,
    updatedAt: typeof update.updatedAt === "string" ? update.updatedAt : session.updatedAt,
  });
}
```

Add `updatedAt?: string` to `GuiSession`.

#### `plan`

Add to `GuiSession`:

```ts
plan?: {
  entries: Array<{
    content: string;
    priority: "high" | "medium" | "low";
    status: "pending" | "in_progress" | "completed";
  }>;
};
```

Reducer replaces the whole `session.plan` with the new snapshot after validating entries.

#### `current_mode_update`

Add to `GuiSession`:

```ts
currentModeId?: string;
```

Update it from `{ currentModeId }`. Composer may read this as display state, but config selects remain driven by `configOptions`.

#### `available_commands_update`

Add to `GuiSession`:

```ts
availableCommands?: Array<{ name: string; description?: string; input?: { hint?: string } }>;
```

V1 stores this for future slash-command autocomplete but does not render it.

#### `usage_update`

Add:

```ts
export type GuiUsage = {
  size: number;
  used: number;
  cost?: { amount: number; currency: string };
};
```

TopToolbar context ring reads from the active session. Rendering rules:

- if no valid usage or `size <= 0`, show `—`;
- percentage is `Math.round((used / size) * 100)` clamped to `0..100`;
- cost renders only when `amount` is finite and `currency` is a non-empty string.

### 2.11 Permission request and response wire fixes

Request shape from ACP contains only:

```ts
{
  sessionId: string,
  toolCall: {
    toolCallId: string,
    title: string,
    kind?: string,
    status?: string,
    rawInput?: unknown,
    content?: unknown[],
    locations?: { path: string, line?: number }[],
  },
  options: Array<{ optionId: string, name: string, kind: string }>,
}
```

State should separate server-authored fields from GUI-derived presentation fields.

Recommended `ApprovalRequest` changes:

```ts
type ApprovalRequest = {
  id: PermissionRequestId;
  frameId: number;
  idLabel?: string;
  workspaceId: WorkspaceId;
  sessionId: SessionId;
  toolCallId: ToolCallId;
  title: string;
  toolCall: unknown;
  intentLabel: string;
  affectedFiles: ApprovalAffectedFile[];
  risk: ApprovalRisk;
  options: Array<{ optionId: string; name: string; kind?: string; description?: string }>;
  stale: boolean;
  staleReason?: string;
};
```

Fallback behavior:

- `intentLabel` defaults to `toolCall.title` or `toolCallId`;
- `risk` defaults to `"unknown"` unless a renderer-side heuristic derives a label;
- `affectedFiles` defaults to `toolCall.locations` when present, otherwise `[]`;
- do not imply `intent`, `risk`, or `affectedFiles` came from the ACP wire.

Fix permission response type:

```ts
export type PermissionResponse =
  | { outcome: "selected"; optionId: string; kind?: string }
  | { outcome: "cancelled" };
```

Fix `PermissionDialog.choose`:

```ts
const option = current.options.find(item => item.optionId === optionId);
const response: PermissionResponse = option?.kind
  ? { outcome: "selected", optionId, kind: option.kind }
  : { outcome: "selected", optionId };
await ipc.acpRespond(current.workspaceId, current.frameId, response);
```

Add a cancellation path for stale dialog dismissal or session close if the request has not been answered:

```ts
await ipc.acpRespond(current.workspaceId, current.frameId, { outcome: "cancelled" });
```

Do not send nested `{ outcome: { ... } }`.

### 2.12 Capability awareness

`initialize` returns `agentCapabilities.sessionCapabilities`. V1 may assume oh-my-pi exposes list/fork/resume/close, but the GUI should still keep the initialize response available for diagnostics and disable unsupported actions when capabilities are absent.

Recommended minimal behavior:

- if `list` is absent, skip sidebar session refresh and show an unsupported-capability note;
- if `fork` is absent, hide fork;
- if `resume` is absent, disable clicking unloaded sessions;
- if `close` is absent, hide session close controls.

---

## 3. State changes summary

### 3.1 New or changed `GuiState` fields

```ts
availableSessions: Record<WorkspaceId, SessionListItem[]>;
```

### 3.2 New or changed `GuiSession` fields

```ts
title?: string;
updatedAt?: string;
plan?: GuiPlanState;
usage?: GuiUsage;
currentModeId?: string;
availableCommands?: GuiAvailableCommand[];
forkedFrom?: SessionId;
```

### 3.3 New or changed `GuiAction` variants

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
| { type: "session_config_received"; sessionId: SessionId; configOptions?: GuiConfigOption[]; modes?: unknown }
| { type: "sessions_listed"; workspaceId: WorkspaceId; sessions: SessionListItem[] }
| { type: "session_closed"; workspaceId: WorkspaceId; sessionId: SessionId }
| { type: "prompt_completed"; sessionId: SessionId; stopReason?: string; usage?: GuiUsage }
| { type: "prompt_failed"; sessionId: SessionId; message: string }
```

### 3.4 New IPC/session-client helpers

- `listSessions(workspaceId, cwd)`
- `loadSession(workspaceId, sessionId, cwd)`
- `resumeSession(workspaceId, sessionId, cwd)`
- `closeSession(workspaceId, sessionId)`
- `forkSession(workspaceId, sessionId, cwd)`
- `setSessionMode(workspaceId, sessionId, modeId)`
- `setSessionConfigOption(workspaceId, sessionId, configId, value)`

---

## 4. Fixture corrections

Rewrite every fixture that contains obsolete message discriminators:

- `"string"` becomes `"agent_message_chunk"`;
- `"reasoning"` becomes `"agent_thought_chunk"`;
- delta text moves from `text` to `content: { type: "text", text: "..." }`;
- every message chunk gets a stable `messageId`;
- completion frames with `status: "complete"` are removed because prompt completion comes from `session/prompt` response;
- add at least one replay fixture with `user_message_chunk`;
- add at least one fixture with `session_info_update`;
- add at least one fixture with `usage_update`;
- add at least one fixture proving `prompt_completed` finalizes streaming messages;
- add or update permission fixture coverage for flat permission responses.

Do not rewrite fixtures that do not contain message chunks unless their wire shape is otherwise wrong. The current fixture set contains more than message-streaming fixtures; the implementation task is to correct affected fixtures, not to churn every `.jsonl` file.

Example assistant chunk:

```json
{"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"s1","update":{"sessionUpdate":"agent_message_chunk","messageId":"m1","content":{"type":"text","text":"Hello"}}}}
```

Example thought chunk:

```json
{"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"s1","update":{"sessionUpdate":"agent_thought_chunk","messageId":"m1","content":{"type":"text","text":"Thinking"}}}}
```

Example replay user chunk:

```json
{"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"s1","update":{"sessionUpdate":"user_message_chunk","messageId":"u1","content":{"type":"text","text":"Previous prompt"}}}}
```

---

## 5. Testing

### 5.1 Reducer tests

Required reducer tests:

- `agent_message_chunk` creates an assistant message when `messageId` is new.
- `agent_message_chunk` appends to the existing message with the same `messageId`.
- `agent_thought_chunk` appends to `thought` on the existing message with the same `messageId`.
- `agent_thought_chunk` can arrive before visible answer text and still creates the message.
- `user_message_chunk` adds a non-streaming replay message.
- `prompt_completed` finalizes all streaming messages for the session.
- `prompt_completed` with `stopReason: "cancelled"` preserves cancellation semantics and marks approvals stale.
- `prompt_failed` exits streaming state and surfaces an error state.
- `sessions_listed` stores listed sessions by workspace.
- sidebar merge logic does not duplicate a session that exists in both `state.sessions` and `availableSessions`.
- `session_registered` initializes config options and modes from lifecycle responses.
- `session_config_received` replaces config options from load/resume responses.
- `session_closed` removes the session, clears active session when needed, and stales approvals.
- `session_info_update` updates title and `updatedAt`.
- `usage_update` updates usage and rejects invalid usage payloads.
- `plan` replaces plan entries with a validated full snapshot.
- `current_mode_update` updates `currentModeId`.
- `available_commands_update` stores validated commands.
- `tool_call` and `tool_call_update` still merge by `toolCallId`.
- unknown session updates are still routed to diagnostics or dropped by the existing unknown-session boundary.

### 5.2 IPC/session-client tests

Required IPC/session-client tests:

- `listSessions` calls `session/list` with `{ cwd }`.
- `listSessions` follows `nextCursor`.
- `listSessions` stops after the page cap.
- `loadSession` calls `session/load` with `{ sessionId, cwd }` and returns config state.
- `resumeSession` calls `session/resume` with `{ sessionId, cwd }` and returns config state.
- `closeSession` calls `session/close` with `{ sessionId }`.
- `forkSession` calls `unstable/forkSession`, not `session/fork`.
- `setSessionMode` calls `session/setMode`, not `session/set_mode`.
- `setSessionConfigOption` calls `session/setConfigOption`, not `session/set_config_option`.
- `sendPrompt` returns `stopReason` and `usage` to the caller.

### 5.3 Permission tests

Required permission tests:

- `PermissionResponse` type is flat: `{ outcome: "selected", optionId }`.
- option `kind` is forwarded when present.
- cancellation sends `{ outcome: "cancelled" }`.
- no code path sends nested `{ outcome: { ... } }`.
- permission request state defaults `intentLabel`, `risk`, and `affectedFiles` without implying these fields came from ACP wire.

### 5.4 Component/integration tests

Required component/integration tests:

- `Composer` dispatches `prompt_completed` after `sendPrompt` resolves.
- `Composer` dispatches `prompt_failed` when `sendPrompt` rejects.
- composer config selects call `session/setMode` for `mode`.
- composer config selects call `session/setConfigOption` for non-mode options.
- `WorkspaceTree` renders merged loaded/listed sessions without duplicates.
- clicking an unloaded listed session registers the session before `session/load` replay starts.
- closing a session waits for `session/close` success before removing UI state.
- manual refresh updates `availableSessions`.

### 5.5 Smoke test

Extend `scripts/smoke-acp.ts` to exercise:

1. initialize;
2. authenticate;
3. `session/list`;
4. `session/new`;
5. prompt;
6. observe at least one `agent_message_chunk`;
7. receive prompt response and dispatch-equivalent completion in the smoke harness;
8. `session/setMode` or `session/setConfigOption` when a compatible option exists;
9. `session/close`.

Smoke test acceptance: `bun run smoke:acp` observes real `agent_message_chunk` on the wire and no longer relies on `"string"` or `"reasoning"`.

---

## 6. Implementation order

1. **Fix ACP method constants** — `forkSession`, `session/setMode`, `session/setConfigOption`.
2. **Fix permission response wire shape** — flat selected/cancelled responses.
3. **Add lifecycle response parsing** — keep config options and modes from session/new/load/resume/fork.
4. **Replace `session_created` with `session_registered` path** — support new/load/resume/fork without replay loss.
5. **Fix message discriminators and content extraction** — `agent_message_chunk`, `agent_thought_chunk`, `user_message_chunk`.
6. **Merge messages by `messageId`** — not by last streaming message.
7. **Fix fixtures** — update affected `.jsonl` files to real ACP shapes.
8. **Add prompt completion/failure flow** — dispatch from `Composer.submit`.
9. **Add session list with pagination** — `session/list`, `availableSessions`, manual refresh.
10. **Add load/resume flow** — register before load, then apply load/resume config.
11. **Add session close flow** — close command, successful removal, stale approvals.
12. **Add remaining update handlers** — session info, usage, plan, mode, available commands.
13. **Wire composer config selects** — real selects and ACP calls.
14. **Add fork flow** — `unstable/forkSession`, config state, list refresh.
15. **Add capability-aware UI gating** — disable unsupported lifecycle actions.
16. **Run smoke and full narrow test set**.

Do not start sidebar polish before steps 1–8 pass; chat output and permission responses are protocol blockers.

---

## 7. Acceptance criteria

1. Sending a prompt produces visible assistant output in the chat panel from `agent_message_chunk`.
2. Thinking/reasoning blocks render from `agent_thought_chunk`.
3. Message chunks append by `messageId`, not by array tail position.
4. `user_message_chunk` replay renders prior prompt text during `session/load`.
5. Prompt response dispatches `prompt_completed` and finalizes streaming messages.
6. Cancelled prompt completion does not reopen a cancelled/read-only turn.
7. Permission decisions are sent as flat ACP responses.
8. No permission response sends nested `{ outcome: { ... } }`.
9. `session/new`, `session/load`, `session/resume`, and `unstable/forkSession` preserve returned `configOptions` and `modes`.
10. The left sidebar lists existing sessions for the workspace through paginated `session/list`.
11. Clicking an existing session registers state before replay, loads history, then resumes.
12. Closing a session calls `session/close` and removes UI state only after success.
13. Forking uses `unstable/forkSession` and registers the forked session with config state.
14. Changing mode sends `session/setMode`.
15. Changing model/thinking or other config sends `session/setConfigOption`.
16. The context ring shows real `usage_update` data and never renders `NaN%` or `Infinity%`.
17. The session title updates from `session_info_update`.
18. `plan`, `current_mode_update`, and `available_commands_update` are not silently dropped.
19. All affected reducer and IPC tests use real ACP discriminator names and field shapes.
20. No fixture file uses `"string"` or `"reasoning"` as a `sessionUpdate` discriminator.
21. `bun run smoke:acp` exercises initialize → authenticate → session/list → session/new → prompt → `agent_message_chunk` → prompt completion → session close.

---

## 8. Source-of-truth notes

- ACP method names and wire shapes come from `ACP.md`.
- This GUI remains ACP-boundary-first. Do not import or vendor oh-my-pi agent internals into this repo.
- `_omp/*` extension methods are private vendor extension surface; they are not needed for the v1 workspace session list unless cross-workspace project discovery enters scope.
- The old `"string"` and `"reasoning"` discriminators are invalid for current `omp acp`.