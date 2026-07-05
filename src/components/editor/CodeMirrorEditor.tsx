import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import {
	bracketMatching,
	defaultHighlightStyle,
	foldGutter,
	indentOnInput,
	syntaxHighlighting,
} from "@codemirror/language";
import { lintGutter } from "@codemirror/lint";
import { highlightSelectionMatches, searchKeymap } from "@codemirror/search";
import { EditorState, type Extension } from "@codemirror/state";
import {
	crosshairCursor,
	drawSelection,
	dropCursor,
	EditorView,
	highlightActiveLine,
	highlightActiveLineGutter,
	highlightSpecialChars,
	keymap,
	lineNumbers,
	rectangularSelection,
} from "@codemirror/view";
import { useEffect, useRef } from "react";
import { flexokiEditorTheme, flexokiHighlighting } from "./extensions/flexokiTheme";
import { languageByExtension } from "./extensions/languageByExtension";
import { saveKeymap } from "./extensions/saveKeymap";

function editorBaseExtensions(): Extension[] {
	return [
		lineNumbers(),
		highlightActiveLineGutter(),
		highlightSpecialChars(),
		history(),
		foldGutter(),
		drawSelection(),
		dropCursor(),
		EditorState.allowMultipleSelections.of(true),
		indentOnInput(),
		syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
		bracketMatching(),
		rectangularSelection(),
		crosshairCursor(),
		highlightActiveLine(),
		highlightSelectionMatches(),
		lintGutter(),
		keymap.of([...defaultKeymap, ...historyKeymap, ...searchKeymap]),
	];
}

type CodeMirrorEditorProps = {
	path: string;
	content: string;
	onChange: (content: string) => void;
	onSave: () => void;
};

export function CodeMirrorEditor({ path, content, onChange, onSave }: CodeMirrorEditorProps) {
	const hostRef = useRef<HTMLDivElement | null>(null);
	const viewRef = useRef<EditorView | null>(null);
	const onChangeRef = useRef(onChange);
	const onSaveRef = useRef(onSave);
	onChangeRef.current = onChange;
	onSaveRef.current = onSave;

	// Re-create the view only when the path changes; content updates are handled by the
	// separate content-sync effect below. Seeding `doc: content` only reads the first
	// render's value, so `content` is intentionally excluded from the deps array.
	// biome-ignore lint/correctness/useExhaustiveDependencies: path is the only re-create trigger; content is synced via dispatch in the effect below
	useEffect(() => {
		const host = hostRef.current;
		if (!host) return;
		const view = new EditorView({
			parent: host,
			state: EditorState.create({
				doc: content,
				extensions: [
					...editorBaseExtensions(),
					flexokiEditorTheme,
					flexokiHighlighting,
					...languageByExtension(path),
					saveKeymap(() => onSaveRef.current()),
					EditorView.updateListener.of(update => {
						if (update.docChanged) onChangeRef.current(update.state.doc.toString());
					}),
				],
			}),
		});
		viewRef.current = view;
		return () => {
			view.destroy();
			viewRef.current = null;
		};
	}, [path]);

	useEffect(() => {
		const view = viewRef.current;
		if (!view) return;
		const current = view.state.doc.toString();
		if (current === content) return;
		view.dispatch({ changes: { from: 0, to: current.length, insert: content } });
	}, [content]);

	return <div className="code-editor-host" ref={hostRef} />;
}
