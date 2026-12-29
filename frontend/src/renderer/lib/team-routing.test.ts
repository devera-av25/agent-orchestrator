// @vitest-environment node
import { describe, expect, it } from "vitest";
import { classifyTeamTask, routeSettingsMatch, safeTeamSettings, suggestTeamRoute } from "./team-routing";

const models = [
	{ id: "current", displayName: "Current", default: true, efforts: ["low", "medium", "high"] },
	{ id: "chosen", displayName: "Chosen", default: false, efforts: ["minimal", "medium"] },
];
const settings = { model: "current", approvalMode: "accept-edits" as const, reasoningEffort: "medium" };

describe("team routing", () => {
	it("does not invent entitlements or force a different model without an explicit choice", () => {
		expect(suggestTeamRoute("Identify the current model", models, settings)).toEqual({ model: "current", effort: "low", complexity: "simple" });
		expect(suggestTeamRoute("Identify the current model", models, settings, "chosen")).toEqual({ model: "chosen", effort: "minimal", complexity: "simple" });
		expect(suggestTeamRoute("Identify the current model", models, settings, "unavailable")?.model).toBe("current");
		expect(suggestTeamRoute("Identify the current model", models, { model: "not-listed" })).toBeUndefined();
	});
	it("keeps the current model for substantial work and escalates effort only to offered values", () => {
		expect(suggestTeamRoute("Review architecture and data loss risk", models, settings, "chosen")).toEqual({ model: "current", effort: "high", complexity: "complex" });
		expect(suggestTeamRoute("Implement a migration", models, { model: "chosen" })?.effort).toBe("medium");
		expect(classifyTeamTask("Unknown task")).toBe("standard");
		expect(suggestTeamRoute("Unknown task", [{ id: "current", displayName: "Current", default: true, efforts: ["unrecognized"] }], settings)).toBeUndefined();
	});
	it("rejects stale settings, unsafe modes, and changed compaction settings", () => {
		expect(routeSettingsMatch(settings, { ...settings, planMode: false })).toBe(true);
		expect(routeSettingsMatch(settings, { ...settings, reasoningEffort: "high" })).toBe(false);
		expect(routeSettingsMatch(settings, { ...settings, autoCompactWindow: "off" })).toBe(false);
		expect(safeTeamSettings(settings)).toBe(true);
		expect(safeTeamSettings({ ...settings, planMode: true })).toBe(false);
		expect(safeTeamSettings({ ...settings, approvalMode: "bypass-permissions" })).toBe(false);
	});
});
