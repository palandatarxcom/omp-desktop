import { cpp } from "@codemirror/lang-cpp";
import { css } from "@codemirror/lang-css";
import { go } from "@codemirror/lang-go";
import { html } from "@codemirror/lang-html";
import { java } from "@codemirror/lang-java";
import { javascript } from "@codemirror/lang-javascript";
import { json } from "@codemirror/lang-json";
import { markdown } from "@codemirror/lang-markdown";
import { python } from "@codemirror/lang-python";
import { rust } from "@codemirror/lang-rust";
import { sql } from "@codemirror/lang-sql";
import { vue } from "@codemirror/lang-vue";
import { yaml } from "@codemirror/lang-yaml";
import { StreamLanguage } from "@codemirror/language";
import { r } from "@codemirror/legacy-modes/mode/r";
import { shell } from "@codemirror/legacy-modes/mode/shell";
import type { Extension } from "@codemirror/state";

const shellExtension = StreamLanguage.define(shell);
const rExtension = StreamLanguage.define(r);

export function languageByExtension(path: string): Extension[] {
	const lower = path.toLowerCase();
	if (/\.(ts|tsx)$/.test(lower)) return [javascript({ typescript: true, jsx: lower.endsWith(".tsx") })];
	if (/\.(js|jsx|mjs|cjs)$/.test(lower)) return [javascript({ jsx: lower.endsWith(".jsx") })];
	if (lower.endsWith(".json")) return [json()];
	if (lower.endsWith(".css")) return [css()];
	if (/\.(html|htm)$/.test(lower)) return [html()];
	if (/\.(md|markdown)$/.test(lower)) return [markdown()];
	if (lower.endsWith(".py")) return [python()];
	if (lower.endsWith(".rs")) return [rust()];
	if (lower.endsWith(".go")) return [go()];
	if (/\.(sh|bash|zsh|fish)$/.test(lower)) return [shellExtension];
	if (/\.(c|cpp|cxx|cc|h|hpp|hxx)$/.test(lower)) return [cpp()];
	if (lower.endsWith(".java")) return [java()];
	if (lower.endsWith(".vue")) return [vue()];
	if (/\.(r|rmd)$/.test(lower)) return [rExtension];
	if (/\.(yaml|yml)$/.test(lower)) return [yaml()];
	if (lower.endsWith(".sql")) return [sql()];
	return [];
}
