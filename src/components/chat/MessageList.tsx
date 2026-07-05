import { memo } from "react";
import { SafeHtml } from "../../security/html";
import { renderSafeMarkdown } from "../../security/markdown";
import { useGuiStore } from "../../store/gui-store";
import { ToolCard } from "../tools/ToolCard";

// MessageList is memoized at the component boundary, but it still re-renders
// when GuiStore state changes. Keep per-message rendering cheap and avoid
// rendering empty assistant bodies for thought-only chunks.
export const MessageList = memo(function MessageList() {
	const { state } = useGuiStore();
	const workspace = state.activeWorkspaceId ? state.workspaces[state.activeWorkspaceId] : undefined;
	const session = workspace?.activeSessionId ? state.sessions[workspace.activeSessionId] : undefined;
	if (!session) return <div className="message-list empty">Open a workspace to start.</div>;
	return (
		<div className="message-list">
			{session.messages.map(message => (
				<article className={`message ${message.role}`} key={message.id}>
					{message.thought ? (
						<details className="message-thought">
							<summary>Thinking</summary>
							<SafeHtml html={renderSafeMarkdown(message.thought)} />
						</details>
					) : null}
					{message.text ? <SafeHtml html={renderSafeMarkdown(message.text)} /> : null}
				</article>
			))}
			{Object.values(session.toolCalls).map(tool => (
				<ToolCard key={tool.id} tool={tool} />
			))}
		</div>
	);
});
