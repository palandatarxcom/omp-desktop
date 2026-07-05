import { describe, expect, test } from "bun:test";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { TerminalRuntimeProvider, useTerminalRuntime } from "../../src/components/terminal/terminal-runtime";

function Harness({ onRuntime }: { onRuntime: (runtime: ReturnType<typeof useTerminalRuntime>) => void }) {
	const runtime = useTerminalRuntime();
	onRuntime(runtime);
	return null;
}

describe("terminal runtime", () => {
	test("coalesces output chunks", async () => {
		const container = document.createElement("div");
		document.body.appendChild(container);
		let runtime: ReturnType<typeof useTerminalRuntime> | undefined;
		const chunks: string[] = [];
		await act(async () => {
			createRoot(container).render(
				<TerminalRuntimeProvider>
					<Harness onRuntime={value => (runtime = value)} />
				</TerminalRuntimeProvider>,
			);
		});
		const unsubscribe = runtime!.subscribe("w1", "tab-1", data => chunks.push(data));
		runtime!.appendOutput({ workspaceId: "w1", tabId: "tab-1", data: "hel" });
		runtime!.appendOutput({ workspaceId: "w1", tabId: "tab-1", data: "lo" });
		await new Promise(requestAnimationFrame);
		expect(chunks).toEqual(["hello"]);
		unsubscribe();
		container.remove();
	});
});
