import { expect, test } from "@playwright/test";
import { openInspector } from "./support/open-inspector";

test("CI auto-injection policy is hidden until a PR exists", async ({ page }) => {
	await page.goto("/#/projects/ao-demo/sessions/demo-working");
	const inspector = await openInspector(page);
	await expect(inspector.getByRole("button", { name: "Branch", exact: true })).toBeVisible();
	await expect(inspector.getByRole("switch", { name: "Automatically fix CI failures" })).toHaveCount(0);
});

test("a failing PR captured with injection disabled keeps its checks visible", async ({ page }) => {
	await page.goto("/#/projects/ao-demo/sessions/demo-ci-failed");
	const inspector = await openInspector(page);
	const toggle = inspector.getByRole("switch", { name: "Automatically fix CI failures" });
	await expect(toggle).toBeVisible();
	await expect(toggle).not.toBeChecked();
	await inspector.getByRole("button", { name: "Checks failing" }).click();
	await expect(inspector.getByText("renderer smoke", { exact: true })).toBeVisible();
});
