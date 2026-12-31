import { defineConfig } from "@playwright/test";

const port = Number(process.env.AO_ACCEPTANCE_WEB_PORT);
const daemon = Number(process.env.AO_ACCEPTANCE_PORT);
if (process.env.AO_ACCEPTANCE_LIVE !== "1" || !Number.isInteger(port) || port < 1024 ||
	!Number.isInteger(daemon) || daemon < 1024 || daemon === port || !process.env.AO_ACCEPTANCE_OUTPUT) {
	throw new Error("Launch live acceptance through the isolated Python runner.");
}

export default defineConfig({
	testDir: "e2e/local-acceptance",
	testMatch: "**/*.acceptance.ts",
	workers: 1,
	retries: 0,
	timeout: 720_000,
	expect: { timeout: 20_000 },
	reporter: "list",
	outputDir: process.env.AO_ACCEPTANCE_OUTPUT,
	use: { baseURL: `http://127.0.0.1:${port}`, actionTimeout: 20_000, navigationTimeout: 30_000, trace: "off", screenshot: "off", video: "off" },
	webServer: {
		command: `npm run dev:web -- --port ${port} --host 127.0.0.1 --strictPort`,
		env: { AO_DEV_API_TARGET: `http://127.0.0.1:${daemon}`, VITE_AO_TEAMS: "on" },
		port,
		reuseExistingServer: false,
		timeout: 120_000,
	},
});
