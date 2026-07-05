import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { EditorView } from "@codemirror/view";
import { tags } from "@lezer/highlight";

export const flexokiEditorTheme = EditorView.theme(
	{
		"&": { backgroundColor: "var(--surface, #100f0f)", color: "var(--text, #cecdc3)", height: "100%" },
		".cm-content": {
			fontFamily: "var(--font-mono, ui-monospace, SFMono-Regular, Menlo, monospace)",
			fontSize: "13px",
		},
		".cm-gutters": { backgroundColor: "var(--surface, #100f0f)", color: "var(--muted, #878580)", border: "none" },
		".cm-activeLine": { backgroundColor: "rgba(255, 255, 255, 0.04)" },
		".cm-selectionBackground": { backgroundColor: "rgba(218, 170, 57, 0.25) !important" },
	},
	{ dark: true },
);

const highlight = HighlightStyle.define([
	{ tag: tags.keyword, color: "#d14d41" },
	{ tag: tags.string, color: "#879a39" },
	{ tag: tags.number, color: "#3aa99f" },
	{ tag: tags.comment, color: "#878580", fontStyle: "italic" },
	{ tag: tags.function(tags.variableName), color: "#4385be" },
	{ tag: tags.typeName, color: "#ce5d97" },
]);

export const flexokiHighlighting = syntaxHighlighting(highlight);
