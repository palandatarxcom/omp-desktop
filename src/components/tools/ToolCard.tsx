import type { GuiToolCall, GuiToolContent } from "../../acp/types";
import { renderSafeAnsiText } from "../../security/ansi";
import { SafeHtml } from "../../security/html";

function renderOutput(output: unknown): string {
	// Stringify objects first so ANSI stripping covers serialized object text
	// (e.g. terminal tool output embedded as JSON). Plain strings pass through.
	const text = typeof output === "string" ? output : JSON.stringify(output, null, 2);
	return renderSafeAnsiText(text);
}

function ToolContent({ content }: { content: GuiToolContent }) {
	if (content.type === "text") return <pre>{content.text}</pre>;
	if (content.type === "terminal") return <pre>{content.text}</pre>;
	if (content.type === "diff") {
		return (
			<details>
				<summary>{content.path ?? "diff"}</summary>
				<pre className="tool-diff">
					<del>{content.oldText}</del>
					<ins>{content.newText}</ins>
				</pre>
			</details>
		);
	}
	return null;
}

export function ToolCard({ tool }: { tool: GuiToolCall }) {
	return (
		<article className={`tool-card ${tool.status}`}>
			<header>
				<strong>{tool.title}</strong>
				<span>{tool.status}</span>
			</header>
			{tool.rawInput !== undefined ? <pre>{JSON.stringify(tool.rawInput, null, 2)}</pre> : null}
			{tool.rawOutput !== undefined ? <SafeHtml as="pre" html={renderOutput(tool.rawOutput)} /> : null}
			{tool.content.length > 0 ? (
				<section className="tool-content">
					{tool.content.map((entry, index) => {
						const key = entry.type === "diff" ? `diff:${entry.path ?? index}` : `${entry.type}:${index}`;
						return <ToolContent key={key} content={entry} />;
					})}
				</section>
			) : null}
			{tool.locations.length > 0 ? (
				<section className="tool-locations">
					{tool.locations.map(loc => (
						<a
							key={`${loc.path}:${loc.line ?? ""}`}
							className="tool-location"
							href={`file://${loc.path}`}
							title={loc.line ? `${loc.path}:${loc.line}` : loc.path}
							rel="noopener noreferrer"
						>
							{loc.path}
							{loc.line ? `:${loc.line}` : ""}
						</a>
					))}
				</section>
			) : null}
		</article>
	);
}
