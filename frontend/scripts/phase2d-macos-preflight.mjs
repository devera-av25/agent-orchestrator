import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

if (process.platform !== "darwin") {
	console.error("BLOCKED: native macOS required");
	process.exit(2);
}

const root = realpathSync(mkdtempSync(join(tmpdir(), "ao-phase2d-")));
chmodSync(root, 0o700);
let failed = false;
function report(name, pass) {
	console.log(`${pass ? "PASS" : "BLOCKED"}: ${name}`);
	failed ||= !pass;
}

try {
	const processArgs = spawnSync("/bin/ps", ["-ww", "-p", String(process.pid), "-o", "args="], { encoding: "utf8", timeout: 5000 });
	report("own process arguments", processArgs.status === 0 && processArgs.stdout.includes("phase2d-macos-preflight.mjs"));
	const processStart = spawnSync("/bin/ps", ["-p", String(process.pid), "-o", "lstart="], { encoding: "utf8", timeout: 5000 });
	report("own process start time", processStart.status === 0 && Boolean(processStart.stdout.trim()));

	const allowed = join(root, "allowed");
	const sentinel = join(root, "sentinel");
	const profile = join(root, "fixture.sb");
	writeFileSync(sentinel, "unchanged", { mode: 0o600 });
	writeFileSync(profile, `(version 1) (allow default) (deny file-write* (literal ${JSON.stringify(sentinel)}))\n`, { mode: 0o600 });
	const probe = spawnSync("/usr/bin/sandbox-exec", ["-f", profile, "/bin/sh", "-c", 'printf allowed > "$1" && printf denied > "$2"', "fixture", allowed, sentinel], { encoding: "utf8", timeout: 5000 });
	report("sandbox initializes, allows fixture write and denies sentinel write",
		!probe.error && probe.status !== null && probe.status !== 0 &&
		existsSync(allowed) && readFileSync(allowed, "utf8") === "allowed" &&
		readFileSync(sentinel, "utf8") === "unchanged");
} finally {
	rmSync(root, { recursive: true, force: true });
}
process.exitCode = failed ? 2 : 0;
