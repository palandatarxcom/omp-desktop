import { spawn } from "bun";

const SMOKE_TIMEOUT_MS = 10_000;
const ompPath = process.env.OMP_PATH ?? "omp";

type Frame = { jsonrpc: "2.0"; id?: number; method?: string; params?: unknown; result?: unknown; error?: unknown };

const child = spawn({
	cmd: [ompPath, "acp"],
	stdin: "pipe",
	stdout: "pipe",
	stderr: "pipe",
});

const writer = child.stdin;
const reader = child.stdout.pipeThrough(new TextDecoderStream()).getReader();
const stderrReader = child.stderr.pipeThrough(new TextDecoderStream()).getReader();

let nextId = 1;
const pending = new Map<number, (frame: Frame) => void>();
let stderrBuffer = "";

async function drainStderr() {
	try {
		const { value } = await stderrReader.read();
		if (value) stderrBuffer += value;
	} catch {
		// ignore
	}
}

async function readFrame(): Promise<Frame | null> {
	const timeout = new Promise<null>(resolve => setTimeout(() => resolve(null), SMOKE_TIMEOUT_MS));
	const readPromise = reader.read();
	const result = await Promise.race([readPromise, timeout]);
	if (result === null) return null;
	const { value, done } = result as { value?: string; done?: boolean };
	if (done || !value) return null;
	const lines = value.split("\n").filter(l => l.trim().length > 0);
	for (const line of lines) {
		try {
			const frame = JSON.parse(line) as Frame;
			if (typeof frame.id === "number" && pending.has(frame.id)) {
				const resolver = pending.get(frame.id)!;
				pending.delete(frame.id);
				resolver(frame);
			}
			// Check for notification we're waiting for
			if (frame.method === "session/update" && notificationPredicate && notificationResolve) {
				if (notificationPredicate(frame)) {
					const resolve = notificationResolve;
					notificationPredicate = null;
					notificationResolve = null;
					resolve(frame);
				}
			}
		} catch {
			// non-JSON line, skip
		}
	}
	return null;
}

let notificationPredicate: ((frame: Frame) => boolean) | null = null;
let notificationResolve: ((frame: Frame) => void) | null = null;

async function waitForResponse(id: number): Promise<Frame> {
	void drainStderr();
	return new Promise<Frame>((resolve, reject) => {
		pending.set(id, resolve);
		const timeout = setTimeout(() => {
			pending.delete(id);
			reject(new Error(`Response ${id} timed out after ${SMOKE_TIMEOUT_MS}ms. stderr: ${stderrBuffer}`));
		}, SMOKE_TIMEOUT_MS);
		const original = pending.get(id);
		if (original) {
			pending.set(id, (frame: Frame) => {
				clearTimeout(timeout);
				original(frame);
			});
		}
		// Start reading in background
		void (async () => {
			while (pending.has(id)) {
				const frame = await readFrame();
				if (frame === null && !pending.has(id)) break;
			}
		})();
	});
}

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

async function send(method: string, params?: unknown): Promise<number> {
	const id = nextId++;
	await writer.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
	await writer.flush();
	return id;
}

function extractSessionId(frame: Frame): string {
	const result = frame.result as { sessionId?: string } | undefined;
	if (!result || typeof result.sessionId !== "string") {
		throw new Error(`Expected sessionId in response, got: ${JSON.stringify(frame)}`);
	}
	return result.sessionId;
}

try {
	// 1. Initialize
	const initId = await send("initialize", {
		protocolVersion: 1,
		clientCapabilities: { auth: { terminal: true }, fs: {}, terminal: false },
	});
	await waitForResponse(initId);
	console.log("✓ initialize");

	// 2. Authenticate
	const authId = await send("authenticate", { methodId: "agent" });
	await waitForResponse(authId);
	console.log("✓ authenticate");

	// 3. List sessions
	const listId = await send("session/list", { cwd: process.cwd() });
	await waitForResponse(listId);
	console.log("✓ session/list");

	// 4. New session
	const newId = await send("session/new", { cwd: process.cwd(), mcpServers: [] });
	const created = await waitForResponse(newId);
	const sessionId = extractSessionId(created);
	console.log(`✓ session/new → ${sessionId}`);

	// 4b. Config smoke — try setMode or setConfigOption if options returned
	const createdResult = created.result as
		| { configOptions?: Array<{ id: string; currentValue?: string; options?: Array<{ value: string }> }> }
		| undefined;
	const modeOption = createdResult?.configOptions?.find(option => option.id === "mode");
	const firstMode = modeOption?.options?.[0]?.value;
	if (firstMode) {
		const modeChangeId = await send("session/setMode", { sessionId, modeId: firstMode });
		await waitForResponse(modeChangeId);
		console.log(`✓ session/setMode → ${firstMode}`);
	} else {
		const modelOption = createdResult?.configOptions?.find(option => option.id === "model");
		const firstModel = modelOption?.options?.[0]?.value;
		if (firstModel) {
			const configChangeId = await send("session/setConfigOption", {
				sessionId,
				configId: "model",
				value: firstModel,
			});
			await waitForResponse(configChangeId);
			console.log(`✓ session/setConfigOption model → ${firstModel}`);
		} else {
			console.log("✓ config smoke skipped: no mode/model option returned");
		}
	}

	// 5. Prompt + wait for message chunk
	const promptId = await send("session/prompt", {
		sessionId,
		prompt: [{ type: "text", text: "Say hello in one short sentence." }],
	});
	await waitForNotification(frame => {
		const params = frame.params as { update?: { sessionUpdate?: string } } | undefined;
		return params?.update?.sessionUpdate === "agent_message_chunk";
	});
	console.log("✓ received agent_message_chunk");

	const promptResponse = await waitForResponse(promptId);
	const promptResult = promptResponse.result as { stopReason?: string } | undefined;
	if (!promptResult?.stopReason) {
		throw new Error(`session/prompt response missing stopReason: ${JSON.stringify(promptResponse)}`);
	}
	console.log(`✓ session/prompt resolved → ${promptResult.stopReason}`);

	// 6. Close
	const closeId = await send("session/close", { sessionId });
	await waitForResponse(closeId);
	console.log("✓ session/close");

	console.log("\nACP lifecycle smoke passed");
} catch (error) {
	console.error(error instanceof Error ? error.message : String(error));
	try {
		child.kill();
	} catch {
		// best-effort
	}
	process.exit(1);
}

try {
	child.kill();
} catch {
	// best-effort
}
