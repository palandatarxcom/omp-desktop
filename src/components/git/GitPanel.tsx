export function GitPanel() {
	return (
		<section className="git-panel">
			<div className="git-header-row">
				<button type="button" className="git-branch-btn">
					main ▼
				</button>
				<span className="git-upstream">origin/main ↑2</span>
				<button type="button" className="git-sync-btn">
					Sync
				</button>
			</div>
			<div className="git-group">
				<header>
					Staged <span>(2)</span>
					<button type="button" aria-label="Unstage all">
						−
					</button>
				</header>
				<button type="button" className="git-file-row">
					<span className="git-badge M">M</span>
					<span>src/acp/workspace-init.ts</span>
					<span>+12 −3</span>
				</button>
			</div>
			<div className="git-group">
				<header>
					Changes <span>(3)</span>
					<button type="button" aria-label="Stage all">
						+
					</button>
				</header>
				<button type="button" className="git-file-row">
					<span className="git-badge M">M</span>
					<span>src/acp/reducer.ts</span>
					<span>+8 −1</span>
				</button>
			</div>
			<div className="git-commit-area">
				<label htmlFor="commit-message">Commit</label>
				<textarea id="commit-message" className="git-commit-input" placeholder="Commit message…" />
				<div className="git-commit-actions">
					<button type="button">Generate</button>
					<button type="button">Commit</button>
					<button type="button" className="primary">
						Commit & Push
					</button>
				</div>
			</div>
		</section>
	);
}
