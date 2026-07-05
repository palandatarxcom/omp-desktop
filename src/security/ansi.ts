import { escapeHtml } from "./escape";

const ANSI_PATTERN = /\x1B\[[0-?]*[ -/]*[@-~]/g;

export function renderSafeAnsiText(text: string): string {
	return escapeHtml(text.replace(ANSI_PATTERN, ""));
}
