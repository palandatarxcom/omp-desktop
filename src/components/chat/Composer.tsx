import { useState } from "react";
import { cancelSessionPrompt, sendPrompt, setSessionConfigOption, setSessionMode } from "../../acp/session-client";
import { useGuiStore } from "../../store/gui-store";

/** Routes config option changes to the correct ACP method. */
export function methodForConfigOption(optionId: string): "mode" | "config" {
	return optionId === "mode" ? "mode" : "config";
}

/** True when the session status should block new prompts and config changes. */
export function isSessionBusy(status: string | undefined): boolean {
	return status === "streaming" || status === "cancelling";
}

export function Composer() {
	const { state, dispatch, ipc } = useGuiStore();
	const [text, setText] = useState("");
	const [submitting, setSubmitting] = useState(false);
	const workspace = state.activeWorkspaceId ? state.workspaces[state.activeWorkspaceId] : undefined;
	const sessionId = workspace?.activeSessionId;
	const session = sessionId ? state.sessions[sessionId] : undefined;
	const isBusy = isSessionBusy(session?.status);

	async function submit() {
		const prompt = text.trim();
		if (!workspace || !sessionId || !prompt || isBusy || submitting) return;
		setSubmitting(true);
		try {
			const response = await sendPrompt(ipc, workspace.id, sessionId, prompt);
			setText("");
			dispatch({
				type: "prompt_completed",
				sessionId,
				stopReason: response.stopReason,
				usage: response.usage,
			});
		} catch (error) {
			dispatch({
				type: "prompt_failed",
				sessionId,
				message: error instanceof Error ? error.message : "Prompt failed",
			});
		} finally {
			setSubmitting(false);
		}
	}

	async function cancelTurn() {
		if (!workspace || !sessionId) return;
		try {
			await cancelSessionPrompt(ipc, workspace.id, sessionId);
			dispatch({ type: "turn_cancelled", sessionId });
		} catch (error) {
			dispatch({
				type: "prompt_failed",
				sessionId,
				message: error instanceof Error ? error.message : "Cancel failed",
			});
		}
	}

	async function changeConfig(optionId: string, value: string) {
		if (!workspace || !sessionId) return;
		try {
			if (methodForConfigOption(optionId) === "mode") {
				await setSessionMode(ipc, workspace.id, sessionId, value);
				return;
			}
			await setSessionConfigOption(ipc, workspace.id, sessionId, optionId, value);
		} catch (error) {
			dispatch({
				type: "prompt_failed",
				sessionId,
				message: error instanceof Error ? error.message : "Config update failed",
			});
		}
	}

	return (
		<form
			className="composer"
			onSubmit={event => {
				event.preventDefault();
				void submit();
			}}
		>
			<textarea
				aria-label="Prompt"
				value={text}
				onChange={event => setText(event.currentTarget.value)}
				disabled={isBusy}
				onKeyDown={event => {
					if (event.key === "Enter" && !event.shiftKey && !isBusy) {
						event.preventDefault();
						void submit();
					}
				}}
			/>
			<div className="composer-bar">
				{Object.values(session?.configOptions ?? {}).map(option => (
					<label key={option.id} className="config-select">
						<span className="config-label">{option.name}</span>
						<select
							value={String(option.currentValue ?? "")}
							disabled={!workspace || !sessionId || isBusy || session?.readOnly}
							onChange={event => void changeConfig(option.id, event.currentTarget.value)}
						>
							{option.options.map(item => (
								<option key={item.value} value={item.value}>
									{item.name}
								</option>
							))}
						</select>
					</label>
				))}
				<div className="composer-spacer" />
				<span className="composer-hint">
					<kbd>⏎</kbd> send · <kbd>⇧⏎</kbd> newline
				</span>
				{isBusy ? (
					<button type="button" className="send-btn stop" onClick={() => void cancelTurn()} title="Stop">
						<span className="stop-icon">■</span>
					</button>
				) : (
					<button
						type="submit"
						className="send-btn"
						disabled={!sessionId || text.trim().length === 0 || session?.readOnly}
						title="Send"
					>
						<span className="send-icon">↑</span>
					</button>
				)}
			</div>
		</form>
	);
}
