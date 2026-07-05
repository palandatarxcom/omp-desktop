export type FirstRunState =
	| { kind: "checking" }
	| { kind: "found"; path: string; version: string; protocolVersion: number }
	| { kind: "missing"; searchedPaths: string[] }
	| {
			kind: "incompatible";
			path: string;
			version: string;
			supported: number;
			returned: number;
	  }
	| { kind: "workspace_error"; message: string };

export function FirstRunScreen({
	state,
	onOpenWorkspace,
	onSelectBinary,
}: {
	state: FirstRunState;
	onOpenWorkspace: () => void;
	onSelectBinary: () => void;
}) {
	if (state.kind === "checking") {
		return (
			<main className="first-run">
				<p>Locating omp…</p>
			</main>
		);
	}

	if (state.kind === "missing") {
		return (
			<main className="first-run">
				<h1>Welcome to Oh My Pi Desktop</h1>
				<p>
					Could not find <code>omp</code> on your PATH.
				</p>
				<p>PATH searched: {state.searchedPaths.join(", ") || "system PATH"}</p>
				<div className="first-run-actions">
					<button type="button" className="primary" onClick={onSelectBinary}>
						Choose binary…
					</button>
				</div>
			</main>
		);
	}

	if (state.kind === "incompatible") {
		return (
			<main className="first-run">
				<h1>Incompatible ACP protocol</h1>
				<p>The handshake was stopped before authentication. No session was created.</p>
				<dl className="version-grid">
					<div>
						<dt>GUI supports</dt>
						<dd>ACP v{state.supported}</dd>
					</div>
					<div>
						<dt>Agent returned</dt>
						<dd>ACP v{state.returned}</dd>
					</div>
					<div>
						<dt>Detected omp</dt>
						<dd>{state.version}</dd>
					</div>
				</dl>
				<p>
					<code>{state.path}</code>
				</p>
				<div className="first-run-actions">
					<button type="button" className="primary" onClick={onSelectBinary}>
						Choose different binary…
					</button>
				</div>
			</main>
		);
	}
	if (state.kind === "workspace_error") {
		return (
			<main className="first-run">
				<h1>Workspace error</h1>
				<p>{state.message}</p>
				<div className="first-run-actions">
					<button type="button" className="primary" onClick={onSelectBinary}>
						Choose different binary…
					</button>
				</div>
			</main>
		);
	}

	return (
		<main className="first-run">
			<h1>Welcome to Oh My Pi Desktop</h1>
			<p>A desktop shell for observing and controlling Oh My Pi agent sessions, tool calls, and approvals.</p>
			<div className="omp-card found">
				<strong>omp {state.version}</strong>
				<span>
					{state.path} · ACP protocol v{state.protocolVersion}
				</span>
			</div>
			<button type="button" className="primary" onClick={onOpenWorkspace}>
				Open workspace
			</button>
		</main>
	);
}
