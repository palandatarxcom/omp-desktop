export type FileTreeEntry = { path: string; isDir: boolean };

type FileTreeNodeProps = {
	entry: FileTreeEntry;
	depth: number;
	expanded: boolean;
	onToggle: (path: string) => void;
	onOpenFile: (path: string) => void;
};

export function FileTreeNode({ entry, depth, expanded, onToggle, onOpenFile }: FileTreeNodeProps) {
	const padding = { paddingLeft: `${depth * 12 + 8}px` };
	if (entry.isDir) {
		return (
			<button type="button" className="file-tree-row" style={padding} onClick={() => onToggle(entry.path)}>
				<span className="file-tree-icon">{expanded ? "▾" : "▸"}</span>
				<span className="file-tree-name">{entry.path.split("/").pop()}</span>
			</button>
		);
	}
	return (
		<button type="button" className="file-tree-row" style={padding} onClick={() => onOpenFile(entry.path)}>
			<span className="file-tree-icon">•</span>
			<span className="file-tree-name">{entry.path.split("/").pop()}</span>
		</button>
	);
}
