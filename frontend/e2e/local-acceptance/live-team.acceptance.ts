import { expect, test, type Page, type APIRequestContext } from "@playwright/test";
import { installFakeBridge } from "../support/fake-bridge";
import type { components } from "../../src/api/schema";

type History = components["schemas"]["ConversationSnapshotResponse"];
const run = process.env.AO_ACCEPTANCE_RUN ?? "";
const project = process.env.AO_ACCEPTANCE_PROJECT ?? "";
const port = Number(process.env.AO_ACCEPTANCE_PORT);
const ids = JSON.parse(process.env.AO_ACCEPTANCE_SESSIONS ?? "{}") as Record<"source" | "destination" | "reviewer", string>;
const [first, second, fixed, different] = JSON.parse(process.env.AO_ACCEPTANCE_MODELS ?? "[]") as string[];
const provider = process.env.AO_ACCEPTANCE_DESTINATION ?? "";
const root = process.env.AO_DATA_DIR;

async function read<T>(request: APIRequestContext, route: string): Promise<T> {
	const response = await request.get(`http://127.0.0.1:${port}${route}`, { timeout: 30_000, maxRedirects: 0 });
	expect(response.ok(), route).toBeTruthy();
	return await response.json() as T;
}

async function receipt(request: APIRequestContext, session: string, tag: string, prefix = "ao-team-group-") {
	let result: { turn: History["turns"][number]; reply: string } | undefined;
	await expect.poll(async () => {
		const history = await read<History>(request, `/api/v1/sessions/${encodeURIComponent(session)}/conversation?limit=100&outputLimit=64`);
		expect(history.sessionId).toBe(session);
		const matching = history.messages.filter(m => m.role === "user" && m.text.includes(tag + ":") && m.clientMessageId?.startsWith(prefix));
		expect(matching.length).toBeLessThanOrEqual(1);
		const turn = history.turns.find(t => t.id === matching[0]?.turnId);
		if (!turn || turn.state !== "completed" || turn.rolledBack) return false;
		const reply = history.messages.filter(m => m.role === "assistant" && m.turnId === turn.id && !m.streaming).map(m => m.text).join("\n");
		if (!reply) return false;
		result = { turn, reply };
		return true;
	}, { timeout: 120_000, intervals: [1000, 2000, 3000] }).toBe(true);
	return result!;
}

async function select(page: Page, name: string, value: string) {
	const picker = page.getByRole("combobox", { name, exact: true });
	await picker.selectOption(value);
	await expect(picker).toHaveValue(value);
}

async function policy(page: Page, nativeProvider: string, model: string, effort: string) {
	await page.getByRole("button", { name: "Advanced", exact: true }).click();
	await select(page, "Apply to", "message");
	await select(page, "Provider for new conversation", nativeProvider);
	await select(page, "Model", model);
	await select(page, "Reasoning effort", effort);
	await page.keyboard.press("Escape");
}

async function send(page: Page, session: string, prompt: string, nativeProvider: string,
	model = "__dynamic", effort = "__dynamic", direct = false) {
	await select(page, direct ? "Recipient conversation" : "Mention agent", session);
	const name = session === ids.reviewer ? "Acceptance Reviewer" : "Acceptance Developer";
	const message = page.getByRole("textbox", { name: "Message", exact: true });
	await message.fill(prompt);
	await policy(page, nativeProvider, model, effort);
	const button = page.getByRole("button", { name: `Send ${direct ? "direct" : "group"} message to ${name}` });
	await expect(button).toBeEnabled();
	await button.click();
	const notice = page.getByTestId("team-delivery-notice");
	await expect.poll(async () => await message.inputValue()==="" || (await message.isEnabled() && await notice.isVisible()), {
		timeout: 90_000, message: `Wait for delivery outcome: ${nativeProvider} / ${session}`,
	}).toBe(true);
	if (await message.inputValue()!=="") {
		throw new Error(`Delivery rejected (${nativeProvider} / ${session}): ${await notice.innerText()}`);
	}
}

test("isolated real team routing, independent locks and continuity", async ({ page, request }) => {
	expect(run).toMatch(/^[A-Z0-9]{12}$/);
	expect(project).toBe("ao-acceptance-" + run.toLowerCase());
	expect(root).toMatch(/[/\\]fork-acceptance[/\\]run-[^/\\]+[/\\]data$/);
	const health = await read<{ workingDirectory: string }>(request, "/healthz");
	expect(health.workingDirectory).toBe(root);
	expect(new Set(Object.values(ids)).size).toBe(3);
	await installFakeBridge(page, { daemonPort: port, locale: "en" });
	await page.goto(`/#/projects/${project}?view=team`);
	await expect(page.getByRole("heading", { name: new RegExp(project) })).toBeVisible();
	const message = page.getByRole("textbox", { name: "Message", exact: true });
	await expect(message).toBeVisible();
	await select(page, "Mention agent", ids.source);
	const sendSource = page.getByRole("button", { name: "Send group message to Acceptance Developer" });
	await expect(sendSource).toBeDisabled();
	const nonce = "AO-CONTINUITY-BLUE-62-" + run;
	const source = "CONTINUITY-SOURCE-" + run;
	await send(page, ids.source, `${source}: Remember ${nonce} and reply only with it. Do not modify files.`, "codex", first, fixed);
	const one = await receipt(request, ids.source, source);
	expect(one.reply).toContain(nonce);
	expect(one.turn.model).toBe(first);
	expect(one.turn.reasoningEffort).toBe(fixed);

	const model = "MODEL-SWITCH-" + run;
	await send(page, ids.source, `${model}: Reply only OK. Do not modify files.`, "codex", second, fixed);
	const two = await receipt(request, ids.source, model);
	expect(two.turn.model).toBe(second);
	expect(two.turn.reasoningEffort).toBe(fixed);

	const effort = "REASONING-SWITCH-" + run;
	await send(page, ids.source, `${effort}: Reply only OK. Do not modify files.`, "codex", second, different);
	const three = await receipt(request, ids.source, effort);
	expect(three.turn.model).toBe(second);
	expect(three.turn.reasoningEffort).toBe(different);

	console.log("PASS: three exact Codex receipts, independent model and reasoning switches");
	const handoff = "CONTINUITY-HANDOFF-" + run;
	await expect.poll(async () => {
		const history = await read<History>(request, `/api/v1/sessions/${encodeURIComponent(ids.source)}/conversation?limit=100&outputLimit=64`);
		return ["ready","stopped"].includes(history.controller) && !history.turns.some(t=>t.state==="queued" || t.state==="running");
	}, { timeout: 20_000, message: "Wait for the completed source to be idle before handoff" }).toBe(true);
	const destinationPath = `/api/v1/sessions/${encodeURIComponent(ids.destination)}/conversation`;
	const destination = await read<History>(request, destinationPath + "?limit=1");
	const controls = await read<components["schemas"]["ConversationConfigOptionsResponse"]>(request, destinationPath + "/config-options");
	console.log("Destination route controls:", JSON.stringify({
		provider, controller: destination.controller, model: destination.settings.model, reasoning: destination.settings.reasoningEffort,
		options: controls.options.filter(o=>o.type==="select" && (["model","thought_level"].includes(o.category??"") || ["model","effort","thinking_level","thought_level"].includes(o.id))).map(o=>({
			id:o.id, current:o.currentValue, choices:o.choices.map(c=>({value:c.value,unavailable:Boolean(c.unavailableReason)})),
		})),
	}));
	// Only endpoint/status metadata, not provider response bodies or credentials.
	page.on("response", response => {
		const path = new URL(response.url()).pathname;
		if (response.status()>=400 && path.startsWith(destinationPath)) console.log("Destination API failure:", response.request().method(),path,response.status());
	});
	await send(page, ids.destination, `${handoff}: What test value did I ask you to remember? Reply only with it. Do not modify files.`, provider);
	const four = await receipt(request, ids.destination, handoff);
	expect(four.reply).toContain(nonce);
	await expect(page.getByText("Context handoff", { exact: true })).toBeVisible();
	console.log("PASS: destination native receipt and continuity recall");

	// Real UI navigation: DMs must not leak into the group feed.
	await page.getByRole("button", { name: "Direct messages", exact: true }).click();
	const direct = "DM-" + run;
	await send(page, ids.reviewer, `${direct}: Reply only ACK. Do not modify files.`, "codex", "__dynamic", "__dynamic", true);
	await receipt(request, ids.reviewer, direct, "ao-team-dm-");
	await expect(page.getByText(direct + ": Reply only ACK. Do not modify files.")).toBeVisible();
	await page.getByRole("button", { name: "Group chat", exact: true }).click();
	await expect(page.getByText(direct + ": Reply only ACK. Do not modify files.")).toHaveCount(0);
	await expect(page.getByText(handoff + ": What test value did I ask you to remember? Reply only with it. Do not modify files.")).toBeVisible();

	// Forward through the ordinary composer; no duplicated context injection.
	await page.getByRole("button", { name: "Forward to agent", exact: true }).last().click();
	await expect(message).not.toHaveValue("");
	const forwarded = await message.inputValue();
	const forward = "FORWARD-" + run;
	await send(page, ids.reviewer, forwarded + "\n\n" + forward + ": Reply only ACK. Do not modify files.", "codex");
	await receipt(request, ids.reviewer, forward);
	await page.reload();
	await expect(page.getByText(handoff + ": What test value did I ask you to remember? Reply only with it. Do not modify files.")).toBeVisible();
});
