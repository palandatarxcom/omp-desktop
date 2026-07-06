import { useState } from "react";
import type { PermissionResponse } from "../../acp/types";
import { useGuiStore } from "../../store/gui-store";

const riskLabel = {
	low: "Low risk",
	medium: "Medium risk",
	high: "High risk",
	unknown: "Risk unknown",
} as const;

export function buildSelectedPermissionResponse(
	option: { optionId: string; kind?: string } | undefined,
	optionId: string,
): PermissionResponse {
	return option?.kind ? { outcome: "selected", optionId, kind: option.kind } : { outcome: "selected", optionId };
}

export function buildCancelledPermissionResponse(): PermissionResponse {
	return { outcome: "cancelled" };
}

export function PermissionDialog() {
	const { state, dispatch, ipc } = useGuiStore();
	const [error, setError] = useState<string | null>(null);
	const [submitting, setSubmitting] = useState(false);
	const activeWorkspaceId = state.activeWorkspaceId;
	const requests = Object.values(state.pendingApprovals).filter(item => item.workspaceId === activeWorkspaceId);
	const request = requests.find(item => !item.stale) ?? requests.find(item => item.stale);
	if (!request) return null;
	const current = request;

	async function choose(optionId: string) {
		if (current.stale || submitting) return;
		const option = current.options.find(item => item.optionId === optionId);
		const response = buildSelectedPermissionResponse(option, optionId);
		setSubmitting(true);
		setError(null);
		try {
			await ipc.acpRespond(current.workspaceId, current.frameId, response);
			dispatch({ type: "permission_answered", requestId: current.id });
		} catch (caught) {
			const msg = caught instanceof Error ? caught.message : "Permission response failed";
			setError(`${msg}. The agent may be unresponsive — try again or check the workspace status.`);
		} finally {
			setSubmitting(false);
		}
	}

	async function dismiss() {
		if (submitting) return;
		if (current.stale) {
			dispatch({ type: "permission_dismissed", requestId: current.id });
			return;
		}
		setSubmitting(true);
		setError(null);
		try {
			await ipc.acpRespond(current.workspaceId, current.frameId, buildCancelledPermissionResponse());
			dispatch({ type: "permission_answered", requestId: current.id });
		} catch (caught) {
			setError(caught instanceof Error ? caught.message : "Permission cancellation failed");
		} finally {
			setSubmitting(false);
		}
	}

	return (
		<div className="permission-backdrop" role="presentation">
			<section
				className={`permission-dialog ${request.stale ? "stale" : ""}`}
				role="dialog"
				aria-modal="true"
				aria-labelledby="permission-title"
			>
				{request.stale ? (
					<div className="stale-banner">
						{request.staleReason ?? "Stale — turn was cancelled, controls disabled"}
					</div>
				) : null}
				{error ? (
					<div className="permission-error" role="alert">
						{error}
					</div>
				) : null}
				<header className="permission-header">
					<div>
						<h2 id="permission-title">{request.title}</h2>
						<p>{request.subtitle ?? `Tool request · ${request.sessionId} · ${request.toolCallId}`}</p>
					</div>
					<span className={`permission-risk ${request.risk}`}>{riskLabel[request.risk]}</span>
				</header>
				<section>
					<h3>Intent</h3>
					<p>{request.intent}</p>
				</section>
				{request.arguments !== undefined ? (
					<section>
						<h3>Arguments</h3>
						<pre>{JSON.stringify(request.arguments, null, 2)}</pre>
					</section>
				) : null}
				<section>
					<h3>Affected files</h3>
					{request.affectedFiles.length === 0 ? <p>No file paths supplied.</p> : null}
					{request.affectedFiles.map(file => (
						<div className="permission-file" key={`${file.access ?? "unknown"}:${file.path}`}>
							<span>{file.path}</span>
							<span className="access-badge">{(file.access ?? "unknown").toUpperCase()}</span>
						</div>
					))}
				</section>
				<p className="permission-session">
					sessionId: {request.sessionId} · toolCallId: {request.toolCallId} · frame #{request.frameId}
				</p>
				<div className="permission-actions">
					{request.options.map(option => (
						<button
							key={option.optionId}
							type="button"
							disabled={request.stale || submitting}
							onClick={() => void choose(option.optionId)}
						>
							{option.name}
							<span>optionId: {option.optionId}</span>
						</button>
					))}
					<button type="button" disabled={submitting} onClick={() => void dismiss()}>
						{request.stale ? "Dismiss" : "Cancel"}
						<span>outcome: {request.stale ? "dismiss" : "cancelled"}</span>
					</button>
				</div>
			</section>
		</div>
	);
}
