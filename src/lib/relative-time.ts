/**
 * Format a past timestamp as a compact relative-time string.
 *
 * Output rules (mirror the openchamber `AgentManagerSidebar` formatter, with
 * an explicit " ago" suffix so the user knows it is a past timestamp rather
 * than a future schedule):
 *
 *   - < 1 minute  → "just now"
 *   - < 60 minutes → "Xm ago"
 *   - < 24 hours  → "Xh ago"
 *   - otherwise    → "Xd ago"
 *
 * Returns `undefined` for missing/invalid timestamps so the caller can hide the
 * column rather than show "—" or "NaNm".
 */
export function formatRelativeTime(
	timestamp: string | number | Date | undefined | null,
	now: number = Date.now(),
): string | undefined {
	if (timestamp === undefined || timestamp === null) return undefined;
	const ms = typeof timestamp === "number" ? timestamp : new Date(timestamp).getTime();
	if (!Number.isFinite(ms)) return undefined;

	const diff = now - ms;
	if (diff < 0) {
		// Future timestamps (e.g. a scheduled-task fire time) — collapse to "now"
		// rather than "−5m ago".
		return "just now";
	}

	const minutes = Math.floor(diff / 60_000);
	if (minutes < 1) return "just now";
	if (minutes < 60) return `${minutes}m ago`;
	const hours = Math.floor(diff / 3_600_000);
	if (hours < 24) return `${hours}h ago`;
	const days = Math.floor(diff / 86_400_000);
	return `${days}d ago`;
}
