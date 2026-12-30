import { expect, test, type Page } from "@playwright/test";
import { installFakeAgent } from "./support/fake-bridge";

// An account machine whose tunnel no longer reaches anything: the desktop's
// connect fails at once with "host … is offline". Renderer fixture only: the
// main-process connect and Orchestrator Cloud are stood in for by the bridge below.
const CLOUD = "https://cloud.e2e.test";
const DEAD = { hostId: "h_dead", label: "Old Mac", url: "https://h-dead.e2e.test:443" };

type Lab = { connects: number; removed: string[]; deleted: string[]; deleteStatus: number };

async function openWithDeadHost(page: Page, deleteStatus = 204) {
	await page.emulateMedia({ reducedMotion: "reduce" });
	await installFakeAgent(page, { projectId: "local-proj", projectName: "local-proj" });
	await page.addInitScript(({ dead, deleteStatus }) => {
		const lab: Lab = { connects: 0, removed: [], deleted: [], deleteStatus };
		(window as unknown as { __lab: Lab }).__lab = lab;
		let listed = [dead];
		type Bridge = Record<string, Record<string, unknown>>;
		const target = window as unknown as { ao?: Bridge; aoBridge?: Bridge };
		const configure = (ao: Bridge) => {
			ao.cloud.getSession = async () => ({ user: { id: "user_e2e", email: "e2e@example.test", displayName: "E2E" }, organizations: [] });
			ao.cloud.onSessionChanged = () => () => undefined;
			Object.assign(ao.remotes, {
				list: async () => listed,
				syncAccountHosts: async () => undefined,
				// What Electron hands the renderer when remotes:connect rejects.
				connect: async (url: string) => {
					lab.connects += 1;
					throw new Error(`Error invoking remote method 'remotes:connect': Error: host ${url} is offline`);
				},
				remove: async (url: string) => {
					lab.removed.push(url);
					listed = listed.filter((host) => host.url !== url);
				},
			});
			ao.cloudCp = {
				...(ao.cloudCp ?? {}),
				request: async (request: { method: string; path: string }) => {
					const match = request.path.match(/^\/api\/cloud\/v1\/me\/hosts\/([^/?]+)/);
					if (request.method === "DELETE" && match) {
						lab.deleted.push(decodeURIComponent(match[1]));
						return { status: lab.deleteStatus, headers: { "content-type": "application/json" }, body: lab.deleteStatus === 204 ? "" : JSON.stringify({ error: "unavailable" }) };
					}
					if (request.method === "GET" && request.path === "/api/cloud/v1/me/hosts") {
						return { status: 200, headers: { "content-type": "application/json" }, body: JSON.stringify({ hosts: listed }) };
					}
					return { status: 404, headers: { "content-type": "application/json" }, body: "{}" };
				},
			};
			// cloudCpFetch checks aoBridge before ao. Both names must resolve to
			// the same fixture, regardless of the order of Playwright init scripts.
			target.aoBridge = ao;
			return ao;
		};
		let bridge = target.ao ? configure(target.ao) : undefined;
		Object.defineProperty(target, "ao", {
			configurable: true,
			get: () => bridge,
			set: (value: Bridge) => { bridge = configure(value); },
		});
	}, { dead: DEAD, deleteStatus });
	// Also intercept the browser fallback, so a missing preload bridge cannot
	// accidentally reach a real cloud service during this renderer fixture.
	await page.route(`${CLOUD}/api/cloud/v1/me/hosts**`, async route => {
		const method = route.request().method();
		const headers = { "access-control-allow-origin": "*", "access-control-allow-methods": "GET, DELETE, OPTIONS", "access-control-allow-headers": "authorization, content-type" };
		if (method === "OPTIONS") return route.fulfill({ status: 204, headers });
		if (method === "DELETE") {
			await page.evaluate(id => (window as unknown as { __lab: Lab }).__lab.deleted.push(id), DEAD.hostId);
			return route.fulfill({ status: deleteStatus, headers, ...(deleteStatus === 204 ? {} : { json: { error: "unavailable" } }) });
		}
		return route.fulfill({ status: 200, headers, json: { hosts: [DEAD] } });
	});
	await page.route("http://127.0.0.1:8080/api/v1/settings", (route) => route.fulfill({ json: { cloudControlPlaneUrl: CLOUD } }));
	await page.goto("/");
	await expect(page.getByRole("button", { name: `Retry ${DEAD.label}` })).toBeVisible();
}

const lab = (page: Page) => page.evaluate(() => (window as unknown as { __lab: Lab }).__lab);

test("Retry on an unreachable account host shows it tried and why it failed @T0", async ({ page }, testInfo) => {
	await openWithDeadHost(page);
	const sidebar = page.locator('[data-host-id="h_dead"]');
	await expect(page.getByTestId("remote-host-failure")).toHaveCount(0);
	await page.screenshot({ path: testInfo.outputPath("1-offline-row.png") });
	const before = (await lab(page)).connects;

	await page.getByRole("button", { name: `Retry ${DEAD.label}` }).click();
	// The connect failed at once, but the click visibly registers.
	await expect(sidebar.getByRole("button", { name: /Connecting/ })).toBeVisible();
	await page.screenshot({ path: testInfo.outputPath("2-connecting.png") });

	await expect(page.getByTestId("remote-host-failure")).toHaveText(`Couldn't reach ${DEAD.label}. It isn't answering at its address. Check that the machine is on and Orchestrator is running there.`);
	await expect(page.getByRole("button", { name: `Retry ${DEAD.label}` })).toBeEnabled();
	expect((await lab(page)).connects).toBeGreaterThan(before);
	await page.screenshot({ path: testInfo.outputPath("3-failure-reason.png") });

	// A second Retry tries again and says so again.
	const afterFirst = (await lab(page)).connects;
	await page.getByRole("button", { name: `Retry ${DEAD.label}` }).click();
	await expect(page.getByTestId("remote-host-failure")).toHaveCount(0);
	await expect(page.getByTestId("remote-host-failure")).toBeVisible();
	expect((await lab(page)).connects).toBeGreaterThan(afterFirst);
});

test("an unreachable account host can be removed from its row, from the account too @T0", async ({ page }, testInfo) => {
	await openWithDeadHost(page);
	await page.locator('[data-host-id="h_dead"]').hover();
	await page.getByRole("button", { name: `Actions for ${DEAD.label}` }).click();
	await expect(page.getByRole("menuitem", { name: "Remote hosts" })).toBeVisible();
	await page.screenshot({ path: testInfo.outputPath("4-row-menu.png") });
	await page.getByRole("menuitem", { name: `Remove ${DEAD.label}` }).click();
	const dialog = page.getByRole("dialog", { name: `Remove ${DEAD.label}?` });
	await expect(dialog).toContainText(`This removes ${DEAD.label} from your account`);
	await page.screenshot({ path: testInfo.outputPath("5-remove-confirm.png") });
	await dialog.getByRole("button", { name: "Remove" }).click();
	await expect(dialog).toHaveCount(0);
	await expect(page.getByRole("button", { name: `Retry ${DEAD.label}` })).toHaveCount(0);
	expect(await lab(page)).toMatchObject({ deleted: [DEAD.hostId], removed: [DEAD.url] });
	await page.screenshot({ path: testInfo.outputPath("6-removed.png") });
});

test("a removal Orchestrator Cloud refuses keeps the host and says why @T0", async ({ page }) => {
	await openWithDeadHost(page, 503);
	await page.locator('[data-host-id="h_dead"]').hover();
	await page.getByRole("button", { name: `Actions for ${DEAD.label}` }).click();
	await page.getByRole("menuitem", { name: `Remove ${DEAD.label}` }).click();
	const dialog = page.getByRole("dialog", { name: `Remove ${DEAD.label}?` });
	await expect(dialog).toContainText(`This removes ${DEAD.label} from your account`);
	await dialog.getByRole("button", { name: "Remove" }).click();
	await expect.poll(async () => (await lab(page)).deleted).toEqual([DEAD.hostId]);
	await expect(dialog.getByRole("alert")).toContainText("(503)");
	expect(await lab(page)).toMatchObject({ deleted: [DEAD.hostId], removed: [] });
	await dialog.getByRole("button", { name: "Cancel" }).click();
	await expect(page.getByRole("button", { name: `Retry ${DEAD.label}` })).toBeVisible();
});
