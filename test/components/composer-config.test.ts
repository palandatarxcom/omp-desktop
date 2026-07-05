import { describe, expect, test } from "bun:test";
import { isSessionBusy, methodForConfigOption } from "../../src/components/chat/Composer";

describe("composer config routing", () => {
	test("mode uses session/setMode and other options use session/setConfigOption", () => {
		expect(methodForConfigOption("mode")).toBe("mode");
		expect(methodForConfigOption("model")).toBe("config");
		expect(methodForConfigOption("thinking")).toBe("config");
	});

	test("streaming and cancelling are busy states", () => {
		expect(isSessionBusy("streaming")).toBe(true);
		expect(isSessionBusy("cancelling")).toBe(true);
		expect(isSessionBusy("idle")).toBe(false);
		expect(isSessionBusy(undefined)).toBe(false);
	});
});
