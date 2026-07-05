type EditorTabStripProps = {
	paths: string[];
	selectedPath: string | null;
	dirtyPaths: string[];
	changedPaths: string[];
	onSelect: (path: string) => void;
	onClose: (path: string) => void;
};

export function EditorTabStrip({
	paths,
	selectedPath,
	dirtyPaths,
	changedPaths,
	onSelect,
	onClose,
}: EditorTabStripProps) {
	return (
		<div className="editor-tab-strip" role="tablist" aria-label="Open editor tabs">
			{paths.map(path => {
				const dirty = dirtyPaths.includes(path);
				const changed = changedPaths.includes(path);
				return (
					<button
						key={path}
						type="button"
						role="tab"
						aria-selected={path === selectedPath}
						className={path === selectedPath ? "editor-tab active" : "editor-tab"}
						onClick={() => onSelect(path)}
					>
						<span className="editor-tab-label">{path}</span>
						{dirty ? <span className="dirty-dot" aria-label="Unsaved changes" /> : null}
						{changed ? <span className="changed-dot" aria-label="Changed on disk" /> : null}
						<span
							className="editor-tab-close"
							onClick={event => {
								event.stopPropagation();
								onClose(path);
							}}
						>
							×
						</span>
					</button>
				);
			})}
		</div>
	);
}
