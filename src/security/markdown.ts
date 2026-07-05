import DOMPurify from "dompurify";
import { marked } from "marked";

const ALLOWED_TAGS = [
	"a",
	"blockquote",
	"br",
	"code",
	"em",
	"li",
	"ol",
	"p",
	"pre",
	"strong",
	"ul",
	"h1",
	"h2",
	"h3",
	"h4",
	"h5",
	"h6",
	"hr",
	"img",
	"table",
	"thead",
	"tbody",
	"tr",
	"th",
	"td",
	"del",
	"ins",
	"sup",
	"sub",
	"dl",
	"dt",
	"dd",
];
const ALLOWED_ATTR = ["href", "title", "rel", "src", "alt", "colspan", "rowspan"];

// DOMPurify's default export binds to `globalThis` at module load; in non-browser
// test runtimes that yields a no-op instance. Explicitly bind to the live window
// so the same module works in the browser and under test DOMs (jsdom/happy-dom).
const purify = DOMPurify(globalThis.window);

// Global, unconditional DOMPurify hook: every call to `purify.sanitize` in this
// process (including future render paths) inherits this anchor-hardening rule.
// The hook is intentional — anchor safety must not depend on each caller
// remembering to opt in. Every retained anchor must carry rel="noopener
// noreferrer" so untrusted link targets cannot reach the renderer's window
// object via `opener`.
purify.addHook("afterSanitizeAttributes", node => {
	if (node instanceof globalThis.window.Element && node.tagName.toLowerCase() === "a") {
		const href = node.getAttribute("href");
		if (href !== null) {
			node.setAttribute("rel", "noopener noreferrer");
		}
	}
});

export function renderSafeMarkdown(markdown: string): string {
	const raw = marked.parse(markdown, { async: false, gfm: true, breaks: true });
	return purify.sanitize(raw, {
		ALLOWED_TAGS,
		ALLOWED_ATTR,
		ALLOW_DATA_ATTR: false,
		FORBID_TAGS: ["script", "style", "iframe", "object", "embed", "form", "input", "button"],
		FORBID_ATTR: ["onclick", "onerror", "onload", "style"],
	});
}
