// Mark the test environment as React Act so @testing-library/react's act()
// warnings (and the resulting noise from async dispatches during tests) are
// silenced. Must run before any React/testing-library code loads.
(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

import { JSDOM } from "jsdom";

const dom = new JSDOM("<!DOCTYPE html><html><body></body></html>", {
	url: "http://localhost/",
	pretendToBeVisual: true,
});

const window = dom.window;

// Expose the DOM globals DOMPurify, marked, and DOMParser-based tests need.
const keys = [
	"window",
	"document",
	"Document",
	"Node",
	"Element",
	"HTMLElement",
	"HTMLAnchorElement",
	"HTMLTemplateElement",
	"DOMParser",
	"NamedNodeMap",
	"Event",
	"CustomEvent",
	"NodeFilter",
	"TreeWalker",
	"DocumentFragment",
	"Text",
	"Comment",
	"navigator",
];

for (const key of keys) {
	const trimmed = key.trim();
	const value = (window as unknown as Record<string, unknown>)[trimmed];
	if (value !== undefined && (globalThis as Record<string, unknown>)[trimmed] === undefined) {
		Object.defineProperty(globalThis, trimmed, { value, writable: true, configurable: true });
	}
}

if ((globalThis as Record<string, unknown>).window === undefined) {
	Object.defineProperty(globalThis, "window", { value: window, writable: true, configurable: true });
}
if ((globalThis as Record<string, unknown>).requestAnimationFrame === undefined) {
	Object.defineProperty(globalThis, "requestAnimationFrame", {
		value: (callback: FrameRequestCallback) => setTimeout(() => callback(Date.now()), 0),
		writable: true,
		configurable: true,
	});
}

if ((globalThis as Record<string, unknown>).cancelAnimationFrame === undefined) {
	Object.defineProperty(globalThis, "cancelAnimationFrame", {
		value: (handle: number) => clearTimeout(handle),
		writable: true,
		configurable: true,
	});
}
