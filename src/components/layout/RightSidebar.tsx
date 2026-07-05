import { useState } from "react";
import { FilePanel } from "../files/FilePanel";
import { GitPanel } from "../git/GitPanel";

// Prototype behavior: the active tab (git/files) lives in component state and
// therefore resets to "git" whenever this sidebar unmounts — e.g. on workspace
// switch when the layout toggles. Accepted for the prototype; persisting tab
// choice across workspace switches would lift this into the store.
export function RightSidebar() {
	const [tab, setTab] = useState<"git" | "files">("git");
	return (
		<aside className="right-sidebar" aria-label="Repository and files">
			<div className="right-tabs" role="tablist">
				<button type="button" className={tab === "git" ? "active" : ""} onClick={() => setTab("git")}>
					Git
				</button>
				<button type="button" className={tab === "files" ? "active" : ""} onClick={() => setTab("files")}>
					Files
				</button>
			</div>
			{tab === "git" ? <GitPanel /> : <FilePanel />}
		</aside>
	);
}
