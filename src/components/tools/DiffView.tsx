import { escapeHtml } from "../../security/escape";
import { SafeHtml } from "../../security/html";

export function DiffView({ oldText, newText }: { oldText: string; newText: string }) {
	return (
		<div className="diff-view">
			<SafeHtml as="pre" className="diff-old" html={escapeHtml(oldText)} />
			<SafeHtml as="pre" className="diff-new" html={escapeHtml(newText)} />
		</div>
	);
}
