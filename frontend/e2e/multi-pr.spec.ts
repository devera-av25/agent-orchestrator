import { expect, test } from "@playwright/test";
import { openInspector } from "./support/open-inspector";

// The current preview fixture carries an active PR stack on demo-review-stack.
// The inspector now exposes one focused card plus pills (earlier PRs are folded).
test("the inspector rail stacks every PR a session owns, actionable-first", async ({ page }) => {
	await page.goto("/#/projects/ao-demo/sessions/demo-review-stack");
	await expect(page.getByTestId("session-detail")).toBeVisible();
	const inspector = await openInspector(page);
	const pills = inspector.getByTestId("pr-pills");
	await expect(pills).toBeVisible();
	const active = pills.locator("button[aria-pressed]");
	// 320 and 319 are open, newest first; the earlier merged/closed PRs are folded.
	await expect(active.nth(0)).toContainText("#320");
	await expect(active.nth(1)).toContainText("#319");
	await expect(inspector.getByTestId("pr-card")).toHaveCount(1);
	await active.nth(1).click();
	await expect(active.nth(1)).toHaveAttribute("aria-pressed", "true");
	await expect(inspector.getByTestId("pr-card").getByText("PR #319", { exact: true })).toBeVisible();
	await pills.getByTestId("pr-pills-earlier").click();
	await expect(page.getByRole("menuitem", { name: /#321/ })).toBeVisible();
	await expect(page.getByRole("menuitem", { name: /#317/ })).toBeVisible();
});
