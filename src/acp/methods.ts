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

export type AcpMethod = (typeof ACP_METHODS)[keyof typeof ACP_METHODS];

// ACP protocol version negotiation strategy: the GUI advertises the newest
// supported version in initialize.params.protocolVersion and accepts any
// response whose protocolVersion is in SUPPORTED_ACP_PROTOCOL_VERSIONS. If the
// agent returns an unsupported version, the GUI stops the child before
// authenticate and marks the workspace incompatible. Add newer versions to the
// set as they ship; the client always tries newest-first.
export const SUPPORTED_ACP_PROTOCOL_VERSION = 1;
export const SUPPORTED_ACP_PROTOCOL_VERSIONS = new Set<number>([SUPPORTED_ACP_PROTOCOL_VERSION]);
