import { describe, expect, test } from "bun:test";
import { usageLabel } from "../../src/components/layout/TopToolbar";

describe("TopToolbar usageLabel", () => {
	test("renders empty usage as dash", () => {
		expect(usageLabel(undefined)).toBe("—");
		expect(usageLabel({ usage: { size: 0, used: 0 } })).toBe("—");
	});

	test("clamps percentage and rejects non-finite values", () => {
		expect(usageLabel({ usage: { size: 100, used: 150 } })).toBe("100%");
		expect(usageLabel({ usage: { size: 100, used: -10 } })).toBe("0%");
		expect(usageLabel({ usage: { size: Number.NaN, used: 10 } })).toBe("—");
		expect(usageLabel({ usage: { size: 100, used: Number.POSITIVE_INFINITY } })).toBe("—");
	});

	test("renders finite cost with currency", () => {
		expect(usageLabel({ usage: { size: 100, used: 25, cost: { amount: 0.5, currency: "USD" } } })).toBe(
			"USD 0.50 · 25%",
		);
	});
});
