import { describe, expect, test } from "bun:test";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { EditorRuntimeProvider, useEditorRuntime } from "../../src/components/editor/editor-runtime";

function Harness({ onRuntime }: { onRuntime: (runtime: ReturnType<typeof useEditorRuntime>) => void }) {
	const runtime = useEditorRuntime();
	onRuntime(runtime);
	return null;
}

describe("editor runtime", () => {
	test("stores buffer and revision by workspace/path", async () => {
		const container = document.createElement("div");
		document.body.appendChild(container);
		let runtime: ReturnType<typeof useEditorRuntime> | undefined;
		await act(async () => {
			createRoot(container).render(
				<EditorRuntimeProvider>
					<Harness onRuntime={value => (runtime = value)} />
				</EditorRuntimeProvider>,
			);
		});
		await act(async () => {
			runtime!.setBuffer("w1", "a.ts", { content: "hello", savedContent: "hello", revision: "sha256:abc", loading: false, saving: false });
		});
		expect(runtime!.getBuffer("w1", "a.ts")?.content).toBe("hello");
		expect(runtime!.isDirty("w1", "a.ts")).toBe(false);
		await act(async () => runtime!.updateContent("w1", "a.ts", "changed"));
		expect(runtime!.isDirty("w1", "a.ts")).toBe(true);
		container.remove();
	});
});
