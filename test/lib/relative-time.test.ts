import { describe, expect, test } from "bun:test";
import { formatRelativeTime } from "../../src/lib/relative-time";

// Anchor the reference clock so the test is deterministic regardless of
// wall-clock drift while the test suite runs.
const NOW = 1_700_000_000_000; // some fixed ms timestamp

describe("formatRelativeTime", () => {
	test("returns undefined for missing timestamp", () => {
		expect(formatRelativeTime(undefined, NOW)).toBeUndefined();
		expect(formatRelativeTime(null, NOW)).toBeUndefined();
	});

	test("returns undefined for unparseable string", () => {
		expect(formatRelativeTime("not a date", NOW)).toBeUndefined();
	});

	test("under one minute renders as 'just now'", () => {
		const thirtySecondsAgo = NOW - 30_000;
		expect(formatRelativeTime(new Date(thirtySecondsAgo).toISOString(), NOW)).toBe("just now");
		expect(formatRelativeTime(thirtySecondsAgo, NOW)).toBe("just now");
	});

	test("between one minute and one hour renders 'Xm ago'", () => {
		// 18 minutes ago
		const ts = NOW - 18 * 60_000;
		expect(formatRelativeTime(new Date(ts).toISOString(), NOW)).toBe("18m ago");
	});

	test("under 24 hours renders 'Xh ago'", () => {
		const ts = NOW - 18 * 3_600_000;
		expect(formatRelativeTime(new Date(ts).toISOString(), NOW)).toBe("18h ago");
	});

	test("at or over 24 hours renders 'Xd ago'", () => {
		// 2 days ago
		const ts = NOW - 2 * 86_400_000;
		expect(formatRelativeTime(new Date(ts).toISOString(), NOW)).toBe("2d ago");
	});

	test("future timestamps collapse to 'just now' (not negative)", () => {
		const future = NOW + 60_000;
		expect(formatRelativeTime(new Date(future).toISOString(), NOW)).toBe("just now");
	});

	test("accepts ISO string, epoch ms, and Date inputs", () => {
		const ts = NOW - 5 * 3_600_000; // 5h ago
		const iso = new Date(ts).toISOString();
		expect(formatRelativeTime(iso, NOW)).toBe("5h ago");
		expect(formatRelativeTime(ts, NOW)).toBe("5h ago");
		expect(formatRelativeTime(new Date(ts), NOW)).toBe("5h ago");
	});
});
