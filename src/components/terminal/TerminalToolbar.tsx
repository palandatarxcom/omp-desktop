type TerminalToolbarProps = {
	expanded: boolean;
	onNewTab: () => void;
	onToggleExpanded: () => void;
	onCloseAll: () => void;
};

export function TerminalToolbar({ expanded, onNewTab, onToggleExpanded, onCloseAll }: TerminalToolbarProps) {
	return (
		<div className="terminal-toolbar">
			<button type="button" className="panel-btn" onClick={onNewTab}>
				+
			</button>
			<button type="button" className="panel-btn" onClick={onToggleExpanded}>
				{expanded ? "Restore" : "Expand"}
			</button>
			<button type="button" className="panel-btn" onClick={onCloseAll}>
				×
			</button>
		</div>
	);
}
