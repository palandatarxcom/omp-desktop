import type { TerminalTabState } from "../../acp/types";

type TerminalTabStripProps = {
	tabs: TerminalTabState[];
	activeTabId: string | null;
	onSelect: (tabId: string) => void;
	onClose: (tabId: string) => void;
};

export function TerminalTabStrip({ tabs, activeTabId, onSelect, onClose }: TerminalTabStripProps) {
	return (
		<div className="terminal-tab-strip" role="tablist" aria-label="Terminal tabs">
			{tabs.map(tab => (
				<button
					key={tab.tabId}
					type="button"
					className={tab.tabId === activeTabId ? "terminal-tab active" : "terminal-tab"}
					onClick={() => onSelect(tab.tabId)}
				>
					<span>{tab.label}</span>
					{tab.status === "exited" ? <span className="terminal-exit">[{tab.code ?? "?"}]</span> : null}
					<span
						className="terminal-tab-close"
						onClick={event => {
							event.stopPropagation();
							onClose(tab.tabId);
						}}
					>
						×
					</span>
				</button>
			))}
		</div>
	);
}
