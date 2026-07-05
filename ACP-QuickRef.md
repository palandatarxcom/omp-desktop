# ACP Quick Reference (cheatsheet)

> **Audience**: GUI reducer/maintainer who needs the wire schema in 5 minutes.
> **Full reference**: `ACP.md` at the repo root — annotated source, gap analysis, line index, reducer recommendations.
> **SDK**: `@agentclientprotocol/sdk@0.25.0`. **Agent implementation**: `../oh-my-pi/packages/coding-agent/src/modes/acp/`.
> **CLI**: `omp acp` over NDJSON stdio (`acp-mode.ts:1-23`). Agent owns `send`; client owns `receive`.

---

## 1. Protocol version

| Field | Value |
| --- | --- |
| `PROTOCOL_VERSION` (agent) | `1` |
| GUI supported set | `{1}` |
| Wire shape | scalar, **no** `protocolVersions[]` array |

Reject any return value not in `{1}` before `authenticate`.

---

## 2. `initialize`

### Request

```ts
{
  protocolVersion: 1,                                 // required
  clientCapabilities?: {
    fs?:        { readTextFile?: boolean, writeTextFile?: boolean },
    terminal?:  boolean,
    auth?:      { terminal?: boolean },              // toggles terminal auth method advertisement
    elicitation?: { form?: object },                 // enables unstable_createElicitation
  },
}
```

### Response

```ts
{
  protocolVersion: 1,
  agentInfo:       { name: "oh-my-pi", title: "Oh My Pi", version: VERSION },
  authMethods: [
    { id: "agent", name: "Use existing local credentials",
      description: "Authenticate via the provider keys/OAuth state already configured under ~/.omp." },
    // Only when clientCapabilities.auth.terminal === true:
    { id: "terminal", type: "terminal", name: "Set up Oh My Pi in terminal",
      description: "Launch the omp TUI to add provider keys and select models.",
      args: ["--acp-terminal-auth"] },
  ],
  agentCapabilities: {
    loadSession: true,
    mcpCapabilities:        { http: true, sse: true },
    promptCapabilities:     { embeddedContext: true, image: true },
    sessionCapabilities:    { list: {}, fork: {}, resume: {}, close: {} },
  },
}
```

---

## 3. `authenticate`

```ts
{ methodId: "agent" | "terminal" }   // "terminal" only valid when client advertised auth.terminal
// → {}
```

Failure: throws `Error("Unknown ACP auth method: …")`.

---

## 4. Session lifecycle

All `cwd` must be **absolute** (`acp-agent.ts:1334-1338`).

| Method | Request | Response |
| --- | --- | --- |
| `session/new` | `{ cwd, mcpServers? }` | `{ sessionId, configOptions: SessionConfigOption[], modes: SessionModeState }` |
| `session/load` | `{ sessionId, cwd, mcpServers? }` (replays history) | `{ configOptions, modes }` |
| `session/resume` | `{ sessionId, cwd, mcpServers? }` | `{ configOptions, modes }` |
| `session/list` | `{ cwd?, cursor? }` — 50/page, cursor is integer string | `{ sessions: SessionInfo[], nextCursor? }` |
| `unstable/forkSession` | `{ sessionId, cwd, mcpServers? }` | `{ sessionId, configOptions, modes }` |
| `session/close` | `{ sessionId }` | `{}` |
| `session/setMode` | `{ sessionId, modeId }` | `{}` |
| `session/setConfigOption` | `{ sessionId, configId, value: string \| number }` | `{ configOptions: SessionConfigOption[] }` |
| `session/cancel` | `{ sessionId }` — bounded 5 s cleanup | `{}` |
| `session/prompt` | `{ sessionId, prompt: ContentBlock[] }` | `{ stopReason, usage? }` |

`session/prompt.stopReason` ∈ `"end_turn" \| "max_tokens" \| "max_turn_requests" \| "refusal" \| "cancelled"`.

`session/prompt.prompt` block types: `text` `{ text }`, `image` `{ data, mimeType }`, `resource` `{ resource: { text \| blob, uri, mimeType? } }`, `resource_link` `{ title?\|name?\|uri }`, `audio` (placeholder).

---

## 5. `session_update` discriminators (12 total)

Discriminator: `update.sessionUpdate`. Full field sets in `ACP.md §5` and the spec's `## ACP Wire Types`. Discriminator names:

`message`, `tool_call`, `tool_call_update`, `plan`, `config_option_update`, `current_mode_update`, `available_commands_update`, `session_info_update`, `usage_update`, `agent_message_chunk`, `agent_thought_chunk`, `user_message_chunk`.

The current GUI reducer handles only `tool_call`, `tool_call_update`, `config_option_update`, and the string-content message/thought variants; the other **6** (`plan`, `current_mode_update`, `available_commands_update`, `session_info_update`, `usage_update`, `message`) are dropped to diagnostics today.

---

## 6. Config options

`configOptions` is a **full snapshot** (not a delta). Refresh on every `config_option_update`. Boolean values rejected.

| `id` | `name` | `category` | `type` | values |
| --- | --- | --- | --- | --- |
| `"mode"` | `"Mode"` | `"mode"` | `"select"` | always present |
| `"model"` | `"Model"` | `"model"` | `"select"` | only when `getAvailableModels()` non-empty |
| `"thinking"` | `"Thinking"` | `"thought_level"` | `"select"` | always present |

`value` format: mode `"default"`/`"plan"`; model `"<provider>/<model>"`; thinking `"off"`/`"auto"` or a level.

---

## 7. Tool call payloads

`tool_call` and `tool_call_update` share the `ToolCallUpdate` anchor type:

```ts
{
  toolCallId: string,
  title:      string,
  kind:       "read" | "edit" | "delete" | "move" | "execute" | "search" | "fetch" | "think" | "other",
  status:     "pending" | "in_progress" | "completed" | "failed",
  rawInput?:   unknown,
  rawOutput?:  unknown,
  content?:    ToolCallContent[],      // text | diff | terminal | embedded | image
  locations?:  { path: string, line?: number }[],
}
```

### ToolKind map (oh-my-pi tool name → ACP kind)

| oh-my-pi tool | ACP kind |
| --- | --- |
| `read` | `"read"` |
| `write`, `edit` | `"edit"` |
| `delete` | `"delete"` |
| `move` | `"move"` |
| `bash`, `shell`, `exec`, `eval` | `"execute"` |
| `grep`, `glob`, `ast_grep` | `"search"` |
| `web_search` | `"fetch"` |
| `todo` | `"think"` |
| anything else | `"other"` |

---

## 8. `session/request_permission`

Request **only** carries `sessionId`, `toolCall` (a `ToolCallUpdate`), `options`. The wire does **not** carry `intent`, `risk`, or `affected_files` — derive them GUI-side.

```ts
RequestPermissionRequest = {
  sessionId: string,
  toolCall:  ToolCallUpdate,                                 // see §7
  options:   Array<{
    optionId: string,
    name:     string,
    kind:     "allow_once" | "allow_always" | "reject_once" | "reject_always",
  }>,
}

RequestPermissionResponse =
  | { outcome: "cancelled" }
  | { outcome: "selected"; optionId: string; kind?: ClientBridgePermissionOptionKind }
```

GUI must echo back the **server-supplied** `optionId`, not a GUI-derived one.

---

## 9. Client bridges (`fs/*`, `terminal/*`)

Adopted only when the matching capability flag is `true` in `initialize`.

| Capability | Methods routed through bridge | Excluded paths |
| --- | --- | --- |
| `fs.readTextFile` | `fs/read_text_file` | internal artifacts under `.omp/` |
| `fs.writeTextFile` | `fs/write_text_file` | plan files in active plan mode, `local://PLAN.md` |
| `terminal` | `terminal/create`, `terminal/output`, `terminal/wait_for_exit`, `terminal/kill`, `terminal/release` | — |

The bridge always sets `deferAgentInitiatedTurns: true`. ACP v1 SDK enforces it; GUI need not.

---

## 10. Slash commands

`ACP_BUILTIN_SLASH_COMMANDS`: `AvailableCommand[]` filtered to entries with a text-mode `handle`.

Shape:

```ts
{ name: string, description?: string, input?: { hint?: string } }
```

Reserved names: `ACP_BUILTIN_RESERVED_NAMES` = primary names + aliases. Colon-namespaced names like `model:foo` are auto-captured by `/model`'s dispatch — clients must not advertise them as extension commands.

---

## 11. Vendor extensions (`_omp/*`)

Wire method: `extMethod(method, params) → { [k]: unknown }`. Server accepts anything with `_omp/*` (lowercase underscore prefix) plus `speech.models.list`. Unknown methods throw.

| Method | Params | Returns |
| --- | --- | --- |
| `speech.models.list` | — | `buildAcpSpeechModelsCatalog()` payload |
| `_omp/sessions/listAll` | `limit?: number` (1–5000, default 1000) | `{ sessions: SessionInfo[], total: number }` |
| `_omp/projects/list` | — | `{ projects: Array<{ cwd, sessionCount, lastActivityAt, lastTitle }>, totalSessions }` |
| `_omp/chats/byCwd` | `cwd: string, limit?: number` (1–500, default 100) | `{ sessions: SessionInfo[] }` |
| `_omp/usage` | — | `{ reports: unknown[] }` |
| `_omp/extensions` | `cwd?: string` | `{ extensions: unknown[] }` |
| `_omp/extensions/toggle` | `providerId: string, enabled: boolean` | `{ enabled: boolean }` |

`extNotification`: server accepts any method and **silently discards**.

---

## 12. CLI

```bash
omp acp                         # ACP server, NDJSON over stdio
omp acp --acp-terminal-auth     # also serves ACP, but `"terminal"` auth launches the omp TUI for setup
                                # --mode and --mode= are stripped from argv in this mode
```

`prepareAcpTerminalAuthArgs` is the single source of truth for auth-flag argument stripping.

---

## 13. Cancellation timing

- `session/cancel` triggers a bounded cleanup: `ACP_CANCEL_CLEANUP_TIMEOUT_MS = 5000`.
- The in-flight `prompt` resolves immediately with `stopReason: "cancelled"`; cleanup races the bound.
- Late `session_update` notifications emitted during the cleanup window or after must be filtered/quarantined by the **GUI** reducer — the agent does not filter them.

---

## 14. Bootstrap race

The agent delays the first `session_update` notifications by `ACP_BOOTSTRAP_RACE_GUARD_MS = 50` (post `session/new`/`load`/`resume`/`fork`) to avoid the symmetric "unknown session" race on the Zed side. GUI must mirror this — record per-session `readyAt` on `session_created` and reject early notifications.

---

**When this cheatsheet and `ACP.md` disagree, `ACP.md` wins.** This file is the curated subset for reducer design; `ACP.md` is the field-by-field source.
