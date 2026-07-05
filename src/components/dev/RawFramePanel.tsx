import { useGuiStore } from "../../store/gui-store";

export function RawFramePanel() {
	const { state } = useGuiStore();
	// JSON.stringify throws on circular references (and BigInt). The raw frame
	// inspector must never crash the dev panel over malformed state, so guard it.
	let formatted: string;
	try {
		formatted = JSON.stringify(state.rawFrames.slice(-20), null, 2);
	} catch (error) {
		const reason = error instanceof Error ? error.message : String(error);
		formatted = `<could not serialize frames: ${reason}>`;
	}
	return (
		<section>
			<h2>Raw ACP</h2>
			<pre className="raw-frame-panel">{formatted}</pre>
		</section>
	);
}
