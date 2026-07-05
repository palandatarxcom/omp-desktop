import { describe, expect, test } from "bun:test";
import type { PermissionResponse } from "../../src/acp/types";
import {
	buildCancelledPermissionResponse,
	buildSelectedPermissionResponse,
} from "../../src/components/permissions/PermissionDialog";

describe("PermissionResponse", () => {
	test("selected response is flat", () => {
		const response: PermissionResponse = { outcome: "selected", optionId: "allow", kind: "allow_once" };
		expect(response).toEqual({ outcome: "selected", optionId: "allow", kind: "allow_once" });
		expect(JSON.stringify(response)).not.toContain('"outcome":{"outcome"');
	});

	test("cancelled response is flat", () => {
		const response: PermissionResponse = { outcome: "cancelled" };
		expect(response).toEqual({ outcome: "cancelled" });
	});

	test("selected without kind is valid", () => {
		const response: PermissionResponse = { outcome: "selected", optionId: "deny" };
		expect(response.outcome).toBe("selected");
		expect("kind" in response).toBe(false);
	});

	test("selected response builder preserves option kind", () => {
		expect(buildSelectedPermissionResponse({ optionId: "allow_once", kind: "allow_once" }, "allow_once")).toEqual({
			outcome: "selected",
			optionId: "allow_once",
			kind: "allow_once",
		});
	});

	test("selected response builder omits kind when option has none", () => {
		const response = buildSelectedPermissionResponse({ optionId: "allow" }, "allow");
		expect(response).toEqual({ outcome: "selected", optionId: "allow" });
		expect("kind" in response).toBe(false);
	});

	test("selected response builder handles missing option", () => {
		expect(buildSelectedPermissionResponse(undefined, "allow")).toEqual({
			outcome: "selected",
			optionId: "allow",
		});
	});

	test("cancelled response builder uses flat ACP shape", () => {
		expect(buildCancelledPermissionResponse()).toEqual({ outcome: "cancelled" });
	});
});
