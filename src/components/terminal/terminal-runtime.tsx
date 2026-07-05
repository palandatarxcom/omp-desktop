import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef } from "react";

type TerminalOutputEvent = { workspaceId: string; tabId: string; data: string };

type TerminalRuntime = {
	subscribe: (workspaceId: string, tabId: string, handler: (data: string) => void) => () => void;
	appendOutput: (event: TerminalOutputEvent) => void;
};

const TerminalRuntimeContext = createContext<TerminalRuntime | null>(null);

const entryKey = (workspaceId: string, tabId: string): string => `${workspaceId}\u0000${tabId}`;

export function TerminalRuntimeProvider({ children }: { children: ReactNode }) {
	const subscribers = useRef(new Map<string, Set<(data: string) => void>>());
	const queued = useRef(new Map<string, string[]>());
	const raf = useRef<number | null>(null);

	const flush = useCallback(() => {
		raf.current = null;
		for (const [key, chunks] of queued.current) {
			queued.current.delete(key);
			const text = chunks.join("");
			const set = subscribers.current.get(key);
			if (set) {
				for (const handler of set) handler(text);
			}
		}
	}, []);

	const appendOutput = useCallback(
		(event: TerminalOutputEvent) => {
			const key = entryKey(event.workspaceId, event.tabId);
			const chunks = queued.current.get(key) ?? [];
			chunks.push(event.data);
			queued.current.set(key, chunks);
			if (raf.current === null) raf.current = requestAnimationFrame(flush);
		},
		[flush],
	);

	const runtime = useMemo<TerminalRuntime>(
		() => ({
			subscribe(workspaceId, tabId, handler) {
				const key = entryKey(workspaceId, tabId);
				const set = subscribers.current.get(key) ?? new Set();
				set.add(handler);
				subscribers.current.set(key, set);
				return () => {
					set.delete(handler);
					if (set.size === 0) subscribers.current.delete(key);
				};
			},
			appendOutput,
		}),
		[appendOutput],
	);

	useEffect(() => {
		const handler = (event: Event) => {
			const detail = (event as CustomEvent).detail;
			if (detail?.type !== "terminal_output") return;
			appendOutput({ workspaceId: detail.workspaceId, tabId: detail.tabId, data: detail.data });
		};
		window.addEventListener("omp-terminal-output", handler);
		return () => window.removeEventListener("omp-terminal-output", handler);
	}, [appendOutput]);

	return <TerminalRuntimeContext.Provider value={runtime}>{children}</TerminalRuntimeContext.Provider>;
}

export function useTerminalRuntime(): TerminalRuntime {
	const value = useContext(TerminalRuntimeContext);
	if (!value) throw new Error("useTerminalRuntime must be used inside TerminalRuntimeProvider");
	return value;
}
