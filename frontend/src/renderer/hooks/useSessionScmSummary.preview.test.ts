import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchSessionScmSummary } from "./useSessionScmSummary";
import { mockWorkspaces } from "../lib/mock-data";

const { get, remoteGet, mode } = vi.hoisted(() => ({
	get: vi.fn(async () => ({ data: { prs: [], linkedPrs: [] } })),
	remoteGet: vi.fn(async () => ({ data: { prs: [], linkedPrs: [] } })),
	mode: { preview: true },
}));
vi.mock("../lib/preview-mode", () => ({ get usesPreviewWorkspaceData() { return mode.preview; } }));
vi.mock("../lib/api-client", () => ({ apiClient: { GET: get } }));
vi.mock("../lib/host-clients", () => ({ clientForHost: () => ({ GET: remoteGet }) }));

describe("static browser preview SCM data", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
		vi.clearAllMocks();
		mode.preview = true;
	});

	it("loads rich fixture details without contacting the daemon", async () => {
		vi.stubGlobal("ao", undefined);
		const stack = await fetchSessionScmSummary("demo-review-stack");
		expect(stack.prs.map(pr => pr.number).sort()).toEqual([317, 319, 320, 321]);
		const review = await fetchSessionScmSummary("demo-needs-input");
		expect(review.prs[0].review.unresolvedBy[0].reviewerId).toBe("prateek");
		expect(get).not.toHaveBeenCalled();
	});

	it("agrees with the workspace CI policy and PR states", async () => {
		vi.stubGlobal("ao", undefined);
		const sessions = mockWorkspaces.flatMap(workspace => workspace.sessions);
		const failed = sessions.find(session => session.id === "demo-ci-failed");
		const result = await fetchSessionScmSummary("demo-ci-failed");
		expect(failed?.autoInjectCI).toBe(false);
		expect(result.prs[0].ci.autoInjectCI).toBe(false);
		const stack = sessions.find(session => session.id === "demo-review-stack");
		const details = await fetchSessionScmSummary("demo-review-stack");
		expect(stack?.prs?.map(pr => [pr.number, pr.state]).sort()).toEqual(details.prs.map(pr => [pr.number, pr.state]).sort());
	});

	it("does not substitute fixtures for desktop, bridge, remote or unknown sessions", async () => {
		vi.stubGlobal("ao", undefined);
		await fetchSessionScmSummary("unknown");
		expect(get).toHaveBeenCalledTimes(1);
		await fetchSessionScmSummary("demo-needs-input", "remote-host");
		expect(remoteGet).toHaveBeenCalledTimes(1);
		vi.stubGlobal("ao", {});
		await fetchSessionScmSummary("demo-needs-input");
		expect(get).toHaveBeenCalledTimes(2);
		vi.stubGlobal("ao", undefined);
		mode.preview = false;
		await fetchSessionScmSummary("demo-needs-input");
		expect(get).toHaveBeenCalledTimes(3);
	});
});
