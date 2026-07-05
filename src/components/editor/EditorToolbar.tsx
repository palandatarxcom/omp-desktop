type EditorToolbarProps = {
	canSave: boolean;
	expanded: boolean;
	onSave: () => void;
	onToggleExpanded: () => void;
	onHide: () => void;
};

export function EditorToolbar({ canSave, expanded, onSave, onToggleExpanded, onHide }: EditorToolbarProps) {
	return (
		<div className="editor-toolbar">
			<button type="button" className="panel-btn" disabled={!canSave} onClick={onSave}>
				Save
			</button>
			<button type="button" className="panel-btn" onClick={onToggleExpanded}>
				{expanded ? "Restore" : "Expand"}
			</button>
			<button type="button" className="panel-btn" onClick={onHide}>
				×
			</button>
		</div>
	);
}
