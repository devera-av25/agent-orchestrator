import { expect, test } from "@playwright/test";

// Repro for the titlebar history arrows: navigate home → project → back,
// then the forward arrow must be enabled and actually traverse forward.
test("titlebar back/forward arrows traverse history", async ({ page }) => {
	await page.goto("/");
	await expect(page.getByText("Projects", { exact: true })).toBeVisible();

	// Navigate: home → session view (in-app push).
	const disclosure = page.getByRole("button", { name: "Toggle ao-demo sessions" });
	if (await disclosure.getAttribute("aria-expanded") === "false") await disclosure.click();
	await page.getByRole("button", { name: "Open Build screenshot-ready dashboard data" }).click();
	await expect(page).toHaveURL(/sessions\/demo-working/);

	// History arrows replace the brand when the sidebar is collapsed.
	await page.getByRole("button", { name: "Collapse sidebar", exact: true }).first().click();
	const back = page.getByRole("button", { name: "Go back" });
	const forward = page.getByRole("button", { name: "Go forward" });

	await expect(forward).toBeDisabled();
	await expect(back).toBeEnabled();

	await back.click();
	await expect(page).not.toHaveURL(/sessions\/demo-working/);

	await expect(forward).toBeEnabled();
	await forward.click();
	await expect(page).toHaveURL(/sessions\/demo-working/);
});
