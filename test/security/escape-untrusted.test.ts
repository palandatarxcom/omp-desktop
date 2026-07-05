import { describe, expect, test } from "bun:test";
import { renderSafeAnsiText } from "../../src/security/ansi";
import { escapeAttribute, escapeHtml } from "../../src/security/escape";
import { renderSafeMarkdown } from "../../src/security/markdown";

function parseHtml(html: string): Document {
	return new DOMParser().parseFromString(html, "text/html");
}

describe("safe rendering", () => {
	test("escapes raw HTML text", () => {
		expect(escapeHtml(`<img src=x onerror="window.__pwned=1">`)).toBe(
			"&lt;img src=x onerror=&quot;window.__pwned=1&quot;&gt;",
		);
	});

	test("escapeHtml neutralizes script invocation attempts", () => {
		const rendered = escapeHtml(`<script>window.__TAURI__.invoke("quit")</script>`);
		expect(rendered).not.toContain("<script>");
		expect(rendered).toContain("&lt;script&gt;");
	});

	test("escapeAttribute escapes backticks so attribute context cannot break out", () => {
		expect(escapeAttribute("a`b")).toBe("a&#96;b");
		expect(escapeAttribute(`<x onerror="a">`)).toBe("&lt;x onerror=&quot;a&quot;&gt;");
	});

	test("strips dangerous attributes from allowed Markdown HTML", () => {
		const html = renderSafeMarkdown(`hello <img src=x onerror="window.__pwned=1"><script>window.__pwned=1</script>`);
		expect(html).toContain("hello");
		expect(html.toLowerCase()).not.toContain("script");
		expect(html.toLowerCase()).not.toContain("onerror");
		expect(html.toLowerCase()).not.toContain("window.__pwned");
	});

	test("Markdown allowlist strips iframe and object/embed", () => {
		const html = renderSafeMarkdown(`text <iframe src="x"></iframe><object data="y"></object><embed src="z">`);
		const doc = parseHtml(html);
		expect(doc.querySelectorAll("iframe")).toHaveLength(0);
		expect(doc.querySelectorAll("object")).toHaveLength(0);
		expect(doc.querySelectorAll("embed")).toHaveLength(0);
		expect(html).toContain("text");
	});

	test("Markdown keeps HTTPS links and never emits javascript: anchors", () => {
		const html = renderSafeMarkdown(`[ok](https://example.com) [bad](javascript:evil())`);
		const doc = parseHtml(html);
		const anchors = Array.from(doc.querySelectorAll("a"));
		const hrefs = anchors.map(a => a.getAttribute("href") ?? "").filter(h => h.length > 0);
		expect(hrefs).toContain("https://example.com");
		expect(hrefs.some(h => h.toLowerCase().startsWith("javascript:"))).toBe(false);
		expect(anchors.some(a => (a.getAttribute("rel") ?? "").includes("noopener"))).toBe(true);
	});

	test("Markdown strips inline event handlers from kept tags", () => {
		const html = renderSafeMarkdown(`<p onclick="evil()">hi</p>`);
		const doc = parseHtml(html);
		expect(doc.querySelectorAll("[onclick]")).toHaveLength(0);
	});

	test("removes ANSI escape sequences before HTML rendering", () => {
		expect(renderSafeAnsiText("\u001b[31m<red>\u001b[0m")).toBe("&lt;red&gt;");
	});

	test("ANSI sanitizer strips color codes and renders onload payload inert", () => {
		const rendered = renderSafeAnsiText("\u001b[31m<svg/onload=alert(1)>\u001b[0m");
		expect(rendered).not.toContain("\u001b");
		const doc = parseHtml(rendered);
		expect(doc.querySelectorAll("[onload]")).toHaveLength(0);
		expect(doc.querySelectorAll("svg")).toHaveLength(0);
	});

	test("ANSI sanitizer handles empty and no-op inputs", () => {
		expect(renderSafeAnsiText("")).toBe("");
		expect(renderSafeAnsiText("plain text")).toBe("plain text");
	});

	test("diff-like javascript link is neutralized, not rendered as a live link", () => {
		const html = renderSafeMarkdown("+<a href=javascript:evil>x</a>");
		expect(html.toLowerCase()).not.toContain("javascript:");
		const doc = parseHtml(html);
		for (const anchor of Array.from(doc.querySelectorAll("a"))) {
			expect(anchor.getAttribute("href") ?? "").not.toMatch(/^javascript:/i);
		}
	});
});
