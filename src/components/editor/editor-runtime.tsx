import { createContext, type ReactNode, useContext, useMemo, useState } from "react";

export type EditorBuffer = {
	content: string;
	savedContent: string;
	revision: string;
	loading: boolean;
	saving: boolean;
	conflict?: string;
};

export type EditorRuntime = {
	getBuffer: (workspaceId: string, path: string) => EditorBuffer | undefined;
	setBuffer: (workspaceId: string, path: string, buffer: EditorBuffer) => void;
	updateContent: (workspaceId: string, path: string, content: string) => void;
	markSaved: (workspaceId: string, path: string, content: string, revision: string) => void;
	markConflict: (workspaceId: string, path: string, message: string) => void;
	removeBuffer: (workspaceId: string, path: string) => void;
	isDirty: (workspaceId: string, path: string) => boolean;
};

function bufferKey(workspaceId: string, path: string): string {
	return `${workspaceId}\u0000${path}`;
}

const EditorRuntimeContext = createContext<EditorRuntime | null>(null);

export function EditorRuntimeProvider({ children }: { children: ReactNode }) {
	const [buffers, setBuffers] = useState<Record<string, EditorBuffer>>({});

	const runtime = useMemo<EditorRuntime>(() => {
		const getBuffer = (workspaceId: string, path: string): EditorBuffer | undefined =>
			buffers[bufferKey(workspaceId, path)];

		const setBuffer = (workspaceId: string, path: string, buffer: EditorBuffer): void => {
			setBuffers(prev => ({ ...prev, [bufferKey(workspaceId, path)]: buffer }));
		};

		const updateContent = (workspaceId: string, path: string, content: string): void => {
			const key = bufferKey(workspaceId, path);
			setBuffers(prev => {
				const existing = prev[key];
				if (!existing) return prev;
				return { ...prev, [key]: { ...existing, content } };
			});
		};

		const markSaved = (workspaceId: string, path: string, content: string, revision: string): void => {
			const key = bufferKey(workspaceId, path);
			setBuffers(prev => {
				const existing = prev[key];
				if (!existing) return prev;
				return {
					...prev,
					[key]: { ...existing, content, savedContent: content, revision, saving: false, conflict: undefined },
				};
			});
		};

		const markConflict = (workspaceId: string, path: string, message: string): void => {
			const key = bufferKey(workspaceId, path);
			setBuffers(prev => {
				const existing = prev[key];
				if (!existing) return prev;
				return { ...prev, [key]: { ...existing, saving: false, conflict: message } };
			});
		};

		const removeBuffer = (workspaceId: string, path: string): void => {
			const key = bufferKey(workspaceId, path);
			setBuffers(prev => {
				const next = { ...prev };
				delete next[key];
				return next;
			});
		};

		const isDirty = (workspaceId: string, path: string): boolean => {
			const buffer = buffers[bufferKey(workspaceId, path)];
			return Boolean(buffer && buffer.content !== buffer.savedContent);
		};

		return { getBuffer, setBuffer, updateContent, markSaved, markConflict, removeBuffer, isDirty };
	}, [buffers]);

	return <EditorRuntimeContext.Provider value={runtime}>{children}</EditorRuntimeContext.Provider>;
}

export function useEditorRuntime(): EditorRuntime {
	const value = useContext(EditorRuntimeContext);
	if (!value) throw new Error("useEditorRuntime must be used inside EditorRuntimeProvider");
	return value;
}
