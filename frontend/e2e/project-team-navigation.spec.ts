import { expect, test } from "@playwright/test";
import type { components } from "../src/api/schema";
import { directAPIUsageFixture } from "../src/renderer/test/direct-api-usage-fixture";
import { agentReadiness } from "../src/renderer/test/agent-readiness-fixtures";
import { executionPolicyFixture } from "../src/renderer/test/execution-policy-fixture";
import { installFakeAgent } from "./support/fake-bridge";

const projectId = "m616-team-navigation";
const sessionId = "m616-team-worker";
const member = { id: "m616-reviewer", name: "Fixture Reviewer", role: "Review" };
const now = "2026-12-31T00:00:00Z";
const project: components["schemas"]["Project"] = {
	id: projectId, name: "Milestone 6.16 team fixture", path: "/demo/m616", repo: "m616",
	defaultBranch: "main", folderMissing: false, kind: "single_repo", config: { teamMembers: [member] },
};
const session: components["schemas"]["ControllersSessionView"] = {
	id: sessionId, projectId, teamMemberId: member.id, displayName: member.name, harness: "codex",
	kind: "worker", mode: "chat", status: "idle", displayStatus: "Idle", statusReadiness: "ready",
	activity: { state: "idle", lastActivityAt: now }, createdAt: now, updatedAt: now, lastEventAt: now,
	kanbanColumn: "building", isPinned: false, isTerminated: false, needsResume: false, outputType: "none",
	autoInjectCI: false, autoInjectReview: false, autoReviewEnabled: false, chatProviderPreserved: false,
	prs: [], terminateOnPrMerge: false, unread: false, workspacePublished: true,
};
const groupMessage = "Fixture group conversation only";
const directMessage = "Fixture direct conversation only";
const snapshot: components["schemas"]["ConversationSnapshotResponse"] = {
	conversationId: "m616-fixture-conversation", sessionId, controller: "ready", harness: "codex", mode: "chat",
	branchedFromEarlierMessage: false, continueTurnId: "", hasMoreBefore: false, latestSequence: 2,
	nativeForkAvailableAfterSequence: 0, oldestSequence: 1, activities: [], settings: { approvalMode: "accept-edits" },
	turns: ["group", "dm"].map(id => ({ id, state: "completed", requestedAt: now })),
	messages: [groupMessage, directMessage].map((text, index) => ({
		id: `message-${index}`, turnId: index === 0 ? "group" : "dm", kind: "message", origin: "human",
		role: "user", text, clientMessageId: index === 0 ? "ao-team-group-fixture" : "ao-team-dm-fixture",
		sequence: index + 1, revision: 0, editAvailable: false, streaming: false, createdAt: now,
	})),
};
const usage: components["schemas"]["UsageReportResponse"] = {
	days: 7, periods: [], resolution: "day", rows: [], sessions: [], since: now, until: now, timeZone: "UTC",
};

test.use({ serviceWorkers: "block" });

test("@P0 project team navigation keeps group, direct messages and usage isolated without sending", async ({ page, baseURL }, testInfo) => {
	const renderer = new URL(baseURL!);
	const teamWrites: string[] = [];
	const importedEfforts: (string|null|undefined)[] = [];
	await installFakeAgent(page, {
		projectId, projectName: project.name, daemonPort: Number(renderer.port),
		workers: [{ id: sessionId, title: member.name, mode: "chat", provider: "codex", status: "idle" }],
	});
	await page.addInitScript(({projectId,member})=>{
        localStorage.setItem("ao.team.execution.v2:"+JSON.stringify([projectId,member.id]),JSON.stringify({effort:"low"}));
    },{projectId,member});
    await page.route("**/*", async route => {
		const request = route.request();
		const url = new URL(request.url());
		if (url.origin !== renderer.origin) return route.abort();
		if (!url.pathname.startsWith("/api/")) {
			return url.pathname.startsWith("/mux") ? route.abort() : route.continue();
		}
		if (url.pathname === "/api/v1/agents/readiness" || url.pathname === "/api/v1/agents/readiness/ensure") {
			return route.fulfill({ json: { agents: [agentReadiness("codex", "Codex")] } });
		}
		if (url.pathname === "/api/v1/settings/execution-policy" && request.method()==="POST") {
            const body=request.postDataJSON();
            if(body.edit)teamWrites.push("execution policy edit");
            if(body.projectId===projectId&&body.memberId===member.id){
                importedEfforts.push(body.legacy.project.effort);
                body.legacy.project={effort:"high"};
            }
            return route.fulfill({json:executionPolicyFixture({body}).data});
        }
        if (request.method() !== "GET") {
			if (/^\/api\/v1\/(projects|sessions|agents|settings\/(workforce|api-providers))(\/|$)/.test(url.pathname)) {
				teamWrites.push(`${request.method()} ${url.pathname}`);
			}
			return route.fulfill({ status: 405, json: { error: { message: "Read-only fixture" } } });
		}
		switch (url.pathname) {
		case `/api/v1/projects/${projectId}`: return route.fulfill({ json: { status: "ok", project } });
		case "/api/v1/projects": return route.fulfill({ json: { projects: [project] } });
		case "/api/v1/sessions": return route.fulfill({ json: { sessions: [session] } });
		case `/api/v1/sessions/${sessionId}/conversation`: return route.fulfill({ json: snapshot });
        case `/api/v1/sessions/${sessionId}/conversation/models`: return route.fulfill({json:{models:[{id:"fixture-model",displayName:"Fixture model",default:true,efforts:["low","high"]}],selected:snapshot.settings}});
		case "/api/v1/usage/report": return route.fulfill({ json: usage });
		case "/api/v1/settings/workforce": return route.fulfill({ json: { members: [], revision: "fixture" } });
		case "/api/v1/settings/api-providers": return route.fulfill({ json: { providers: [] } });
		case "/api/v1/agents/accounts": return route.fulfill({ json: { accounts: [] } });
		case "/api/v1/agents": return route.fulfill({ json: { installed: [], authorized: [] } });
		case "/api/v1/settings": return route.fulfill({ json: { localEnabled: true, cloudEnabled: false, defaultSessionMode: "chat", chatHarnesses: ["codex"] } });
		case `/api/v1/projects/${projectId}/api-team-messages`: return route.fulfill({ json: { receipts: [], usage: directAPIUsageFixture(member.id) } });
		case `/api/v1/projects/${projectId}/team-workflow`: return route.fulfill({ json: { state: "idle", turnIds: [] } });
		default: return route.fulfill({ status: 404, json: { error: { message: "Not part of fixture" } } });
		}
	});

	await page.goto(`/#/projects/${projectId}?view=team`);
	const group = page.getByRole("button", { name: "Group chat", exact: true }).and(page.locator("[aria-pressed]"));
	const direct = page.getByRole("button", { name: "Direct messages", exact: true }).and(page.locator("[aria-pressed]"));
	const tokens = page.getByRole("button", { name: "Token usage", exact: true }).and(page.locator("[aria-pressed]"));
	const composer = page.getByRole("textbox", { name: "Message", exact: true });
	const usagePanel = page.getByRole("region", { name: "Token usage" });
	const groupRow = page.getByText(groupMessage, { exact: true });
	const directRow = page.getByText(directMessage, { exact: true });

	await expect(group).toHaveAttribute("aria-pressed", "true", { timeout: 20_000 });
	await expect(direct).toHaveAttribute("aria-pressed", "false");
	await expect(tokens).toHaveAttribute("aria-pressed", "false");
	await expect(composer).toBeVisible();
	await expect(groupRow).toBeVisible();
	await expect(directRow).toHaveCount(0);

	await composer.fill("Unsaved group task");
 await page.screenshot({ path: testInfo.outputPath("group-composer.png") });
 await direct.click();
 await expect(composer).toHaveValue("");
	await expect(direct).toHaveAttribute("aria-pressed", "true");
	await expect(group).toHaveAttribute("aria-pressed", "false");
	await page.getByRole("combobox", { name: "Recipient conversation", exact: true }).selectOption(sessionId);
	await expect(directRow).toBeVisible();
 await composer.fill("Unsaved private task");
 await page.screenshot({ path: testInfo.outputPath("direct-composer.png") });
	const advanced = page.getByRole("button", { name: "Advanced", exact: true });
	await advanced.click();
	await expect(advanced).toHaveAttribute("aria-expanded", "true");
	await expect(page.getByText("Execution policy", { exact: true })).toBeVisible();
	const effort = page.getByRole("combobox", { name: "Reasoning effort", exact: true });
	await expect(effort).toBeVisible();
	await expect(effort).toHaveValue("high");
	await expect.poll(() => importedEfforts).toContain("low");
	await page.keyboard.press("Escape");
	await expect(advanced).toHaveAttribute("aria-expanded", "false");
    await expect(groupRow).toHaveCount(0);
	await expect(composer).toBeVisible();

	await tokens.click();
	await expect(tokens).toHaveAttribute("aria-pressed", "true");
	await expect(direct).toHaveAttribute("aria-pressed", "false");
	await expect(group).toHaveAttribute("aria-pressed", "false");
	await expect(usagePanel.getByRole("heading", { name: "Token usage" })).toBeVisible();
	await expect(usagePanel.getByText("No recorded usage", { exact: true }).first()).toBeVisible();
	const apiUsage = usagePanel.getByRole("region", { name: "Direct API usage" });
	await expect(apiUsage.getByText("12,060 tokens", { exact: true })).toBeVisible();
	await expect(apiUsage.getByText("Recorded cost estimate: $1.20", { exact: true }).first()).toBeVisible();
	await expect(apiUsage.getByText("Outstanding reservations: $0.25", { exact: true }).first()).toBeVisible();
	await expect(apiUsage.getByText("Receipts with incomplete token usage: 2", { exact: true })).toBeVisible();
	await expect(apiUsage.getByText("retired-member", { exact: true })).toBeVisible();
	await apiUsage.getByRole("heading").scrollIntoViewIfNeeded();
	await page.screenshot({ path: testInfo.outputPath("usage-dashboard.png") });

	await expect(composer).toBeHidden();
	await expect(groupRow).toBeHidden();
	await expect(directRow).toBeHidden();

	await group.click();
	await expect(group).toHaveAttribute("aria-pressed", "true");
	await expect(direct).toHaveAttribute("aria-pressed", "false");
	await expect(tokens).toHaveAttribute("aria-pressed", "false");
	await expect(usagePanel).toBeHidden();
	await expect(composer).toBeVisible();
	await expect(groupRow).toBeVisible();
	await expect(directRow).toHaveCount(0);
	await expect(composer).toHaveValue("Unsaved group task");
 await direct.click();
 await expect(composer).toHaveValue("Unsaved private task");
 expect(teamWrites, "navigation must not mutate a team or launch a model turn").toEqual([]);
});
