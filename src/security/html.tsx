/**
 * Renders an already-sanitized HTML string. Centralizes the single
 * `dangerouslySetInnerHTML` use site so sanitization is auditable and the
 * security lint rule is suppressed in exactly one place.
 *
 * Callers MUST pass output from a `security/` sanitizer
 * (e.g. `renderSafeMarkdown`, `renderSafeAnsiText`, `escapeHtml`).
 */
export function SafeHtml({
	html,
	as: Tag = "div",
	className,
}: {
	html: string;
	as?: "div" | "pre" | "span";
	className?: string;
}) {
	// biome-ignore lint/security/noDangerouslySetInnerHtml: html is produced by a security/ sanitizer before reaching this component
	return <Tag className={className} dangerouslySetInnerHTML={{ __html: html }} />;
}
