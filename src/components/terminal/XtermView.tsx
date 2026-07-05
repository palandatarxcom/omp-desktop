import { FitAddon } from "@xterm/addon-fit";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { Terminal } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import { useEffect, useRef } from "react";
import { useTerminalRuntime } from "./terminal-runtime";

type XtermViewProps = {
	workspaceId: string;
	tabId: string;
	onInput: (data: string) => void;
	onResize: (cols: number, rows: number) => void;
};

export function XtermView({ workspaceId, tabId, onInput, onResize }: XtermViewProps) {
	const hostRef = useRef<HTMLDivElement | null>(null);
	const runtime = useTerminalRuntime();
	const onInputRef = useRef(onInput);
	const onResizeRef = useRef(onResize);
	onInputRef.current = onInput;
	onResizeRef.current = onResize;

	useEffect(() => {
		const host = hostRef.current;
		if (!host) return;
		const terminal = new Terminal({
			convertEol: true,
			cursorBlink: true,
			scrollback: 1000,
			theme: { background: "#100f0f", foreground: "#cecdc3" },
		});
		const fit = new FitAddon();
		terminal.loadAddon(fit);
		terminal.loadAddon(new WebLinksAddon());
		terminal.open(host);
		fit.fit();
		onResizeRef.current(terminal.cols, terminal.rows);
		const inputDisposable = terminal.onData(data => onInputRef.current(data));
		const unsubscribe = runtime.subscribe(workspaceId, tabId, data => terminal.write(data));
		const observer = new ResizeObserver(() => {
			fit.fit();
			onResizeRef.current(terminal.cols, terminal.rows);
		});
		observer.observe(host);
		return () => {
			observer.disconnect();
			unsubscribe();
			inputDisposable.dispose();
			terminal.dispose();
		};
	}, [runtime, workspaceId, tabId]);

	return <div className="xterm-host" ref={hostRef} />;
}
