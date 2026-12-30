import { expect, test } from "@playwright/test";
import { openInspector } from "./support/open-inspector";

// Current preview fixture: ao-demo, project-local worker sessions, and a
// collapsed-by-default inspector. Keep the historical titles for last-failed IDs.
test("renders the orchestrator-first workbench shell", async ({ page }) => {
	await page.goto("/");
	await expect(page.getByRole("button", { name: "Projects", exact: true })).toBeVisible();
	await expect(page.getByRole("button", { name: /Open ao-demo orchestrator/ })).toBeVisible();
	const disclosure = page.getByRole("button", { name: "Toggle ao-demo sessions" });
	if (await disclosure.getAttribute("aria-expanded") === "false") await disclosure.click();
	await expect(page.getByRole("button", { name: "Open Resolve reviewer feedback on terminal polish" })).toBeVisible();
});

test("deep-links into a worker session", async ({ page }) => {
	await page.goto("/#/projects/ao-demo/sessions/demo-needs-input");
	await expect(page.getByTestId("session-detail")).toBeVisible();
	const inspector = await openInspector(page);
	await expect(inspector.getByTestId("pr-card")).toBeVisible();
	await expect(inspector.getByText("PR #318", { exact: true })).toBeVisible();
});

test("drilling into a worker opens its Git review rail", async ({ page }) => {
	await page.goto("/");
	const disclosure = page.getByRole("button", { name: "Toggle ao-demo sessions" });
	if (await disclosure.getAttribute("aria-expanded") === "false") await disclosure.click();
	await page.getByRole("button", { name: "Open Resolve reviewer feedback on terminal polish" }).click();
	await expect(page).toHaveURL(/sessions\/demo-needs-input/);
	const inspector = await openInspector(page);
	await expect(inspector.getByTestId("pr-card")).toBeVisible();
	await expect(inspector.getByText("PR #318", { exact: true })).toBeVisible();
});
