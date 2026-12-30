"""Run isolated fork acceptance. Only --allow-live authorizes subscription turns."""
import json
import os
from pathlib import Path
import re
import socket
import subprocess
import tempfile
import time
import uuid
import traceback
from fork_local_reports import Report
from urllib.error import HTTPError
from urllib.request import Request, ProxyHandler, HTTPRedirectHandler, build_opener

ROOT = Path(__file__).resolve().parents[1]
HARNESS = {"codex": "codex", "agy": "agy", "claude": "claude-code"}
REPORT = None


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def clean_env():
    env = {k: v for k, v in os.environ.items()
           if not k.startswith(("AO_", "VITE_AO_", "PLAYWRIGHT_", "GIT_"))
           and not re.search(r"(^|_)(API_KEY|BASE_URL|AUTH_TOKEN|ACCESS_TOKEN|SECRET_KEY)$", k)
           and k not in ("GH_TOKEN", "GITHUB_TOKEN", "CLAUDE_CODE_USE_BEDROCK", "CLAUDE_CODE_USE_VERTEX", "CLAUDE_CODE_USE_FOUNDRY")}
    return {**env, "AO_TELEMETRY_REMOTE": "off", "AO_HARNESS_UPDATE_CHECKS": "off", "DO_NOT_TRACK": "1"}


def available_port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def request_for(port):
    opener = build_opener(ProxyHandler({}), NoRedirect())
    def request(route, method="GET", body=None):
        if not route.startswith("/") or route.startswith("//"):
            raise ValueError("Invalid local API route")
        prefix = "" if route in ("/healthz", "/readyz") else "/api/v1"
        req = Request(f"http://127.0.0.1:{port}" + prefix + route, method=method,
                      data=json.dumps(body).encode() if body is not None else None,
                      headers={"Content-Type": "application/json"})
        try:
            with opener.open(req, timeout=60) as response:
                return json.load(response)
        except HTTPError as exc:
            raise RuntimeError(f"{method} {route}: HTTP {exc.code}") from exc
    return request


def eligible(account, provider):
    return (account.get("provider") == provider and account.get("device") is True
            and account.get("kind") == "subscription" and account.get("signedIn") is True
            and account.get("loggedIn") is True and not account.get("problem")
            and not account.get("problemKind")
            and not ((account.get("limits") or {}).get("extraUsage") or {}).get("enabled")
            and not any(w.get("usedPercent", 0) >= 100 for w in ((account.get("limits") or {}).get("windows") or []))
            and bool(account.get("id")))


def model_pair(models, disabled=()):
    usable = sorted((m for m in models if m.get("id") not in ("", None, "default", *disabled)
                     and not m.get("unavailableReason") and len(set(m.get("efforts") or [])) >= 2),
                    key=lambda m: m["id"])
    for first in usable:
        for second in usable:
            shared = sorted(set(first["efforts"]) & set(second["efforts"]))
            if first["id"] != second["id"] and shared:
                effort = next((e for e in ("low", "minimal", "medium") if e in shared), shared[0])
                other = next(e for e in second["efforts"] if e != effort)
                return first["id"], second["id"], effort, other
    raise RuntimeError("No pair of live models supports both independent switches")


def run_command(label, command, cwd, env=None, timeout=1800):
    print(f"RUN: {label}", flush=True)
    try:
        if REPORT is not None:
            status = REPORT.command(label, command, cwd, env or clean_env(), timeout)
        else:
            result = subprocess.run(command, cwd=cwd, env=env or clean_env(), timeout=timeout, check=False)
            status = "PASS" if result.returncode == 0 else "FAIL"
    except (OSError, subprocess.TimeoutExpired) as exc:
        print(f"Blocked: {exc}")
        status = "BLOCKED"
    print(f"{status}: {label}", flush=True)
    return status


def regression(full):
    env = clean_env()
    frontend = ROOT / "frontend"
    checks = [
        ("Acceptance verifier and runner", ["python3", "scripts/fork-local-acceptance.test.py"], ROOT),
        ("Preflight", ["node", "--test", "scripts/fork-local-preflight.test.mjs"], ROOT),
    ]
    if full:
        checks += [
            ("Frontend complete Vitest suite", ["npm", "test"], frontend),
            ("Frontend TypeScript", ["npm", "run", "typecheck"], frontend),
            ("Design lint", ["npm", "run", "lint:design"], frontend),
            ("Backend complete Go suite", ["go", "test", "./..."], ROOT / "backend"),
            ("Renderer e2e typecheck", ["npm", "run", "typecheck:e2e"], frontend),
        ]
    else:
        paths = ["ProjectTeamChat", "ProjectTeamWorkflow", "GlobalWorkforce", "ProjectTeamRoster",
                 "team-routing", "workforce-routing", "team-continuity", "execution-routing",
                 "team-workflow-initialization", "usage-report"]
        checks += [("Focused team and UI regressions", ["npm", "test", "--", *paths, "TeamExecutionPolicy"], frontend)]
    results = [run_command(label, cmd, cwd, env) for label, cmd, cwd in checks]
    if full:
        results.append(offline_restart())
        browser_args = ["npm", "run", "test:e2e"]
        browser_env = {**env, "CI": "true", "AO_E2E_PORT": str(available_port())}
        if REPORT:
            browser_args += ["--", "--reporter=list,json", "--output", str(REPORT.path / "browser-artifacts")]
            browser_env["PLAYWRIGHT_JSON_OUTPUT_FILE"] = str(REPORT.path / "browser-results.json")
        results.append(run_command("Complete renderer browser regression", browser_args, frontend, browser_env))
    return results


class IsolatedDaemon:
    def __init__(self, profile, binary):
        self.profile, self.binary = profile, binary
        self.port = available_port()
        self.web_port = available_port()
        while self.web_port == self.port:
            self.web_port = available_port()
        self.data = profile / "data"
        self.env = {**clean_env(), "AO_DATA_DIR": str(self.data), "AO_RUN_FILE": str(profile / "running.json"),
                    "AO_PORT": str(self.port), "AO_ALLOWED_ORIGINS": f"http://127.0.0.1:{self.web_port}", "GH_CONFIG_DIR": str(profile / "gh-config")}
        self.request = request_for(self.port)
        self.process = None

    def start(self):
        self.data.mkdir(exist_ok=True)
        with (self.profile / "daemon.log").open("ab") as log:
            self.process = subprocess.Popen([str(self.binary), "serve", "--foreground", "--port", str(self.port)],
                                            cwd=self.profile, env=self.env, stdout=log, stderr=log)
        deadline = time.monotonic() + 120
        while time.monotonic() < deadline:
            if self.process.poll() is not None:
                raise RuntimeError("Isolated daemon exited; inspect daemon.log")
            try:
                health = self.request("/healthz")
                if health.get("pid") != self.process.pid or Path(health["workingDirectory"]).resolve() != self.data.resolve():
                    raise RuntimeError("Unexpected daemon data directory; refusing to send")
                self.request("/readyz")
                return
            except (OSError, KeyError, json.JSONDecodeError):
                pass
            except RuntimeError as exc:
                if "Unexpected daemon" in str(exc):
                    raise
            time.sleep(1)
        raise RuntimeError("Isolated daemon readiness timed out")

    def stop(self):
        if self.process is not None and self.process.poll() is None:
            self.process.terminate()
            try:
                self.process.wait(timeout=30)
            except subprocess.TimeoutExpired:
                self.process.kill()
                self.process.wait(timeout=10)
        self.process = None


def offline_restart():
    """Verify real daemon persistence without native credentials or model turns."""
    with tempfile.TemporaryDirectory(prefix="ao-acceptance-offline-") as directory:
        profile = Path(directory).resolve()
        binary = profile / "ao"
        status = run_command("Build offline persistence daemon", ["go", "build", "-o", str(binary), "./cmd/ao"], ROOT / "backend")
        if status != "PASS":
            return status
        daemon = IsolatedDaemon(profile, binary)
        home = profile / "home"
        home.mkdir()
        daemon.env.update(HOME=str(home), XDG_CONFIG_HOME=str(home / "config"),
                          XDG_DATA_HOME=str(home / "data"), CODEX_HOME=str(home / "codex"))
        repo = profile / "repo"
        repo.mkdir()
        try:
            commands = [
                ["init", "-q", "--template="],
                ["-c", "user.name=AO Acceptance", "-c", "user.email=acceptance@example.invalid",
                 "commit", "--allow-empty", "-qm", "fixture"],
            ]
            for args in commands:
                subprocess.run(["git", "-c", "core.hooksPath=/dev/null", "-c", "commit.gpgsign=false", *args],
                               cwd=repo, env=daemon.env, check=True)
            project = "ao-offline-" + uuid.uuid4().hex[:12]
            member = {"id": str(uuid.uuid4()), "name": "Acceptance Reviewer", "role": "QA", "instructions": "Test only."}
            daemon.start()
            request = daemon.request
            created = request("/projects", "POST", {"path": str(repo), "projectId": project,
                        "name": project, "config": {"teamMembers": [member]}})
            if created["project"]["id"] != project:
                raise RuntimeError("Offline fixture project mismatch")
            before = request(f"/projects/{project}")["project"]["config"]["teamMembers"]
            if not any(m["id"] == member["id"] for m in before):
                raise RuntimeError("Offline fixture roster missing")
            previous_pid = daemon.process.pid
            daemon.stop()
            daemon.start()
            passed = (daemon.process.pid != previous_pid and
                      request(f"/projects/{project}")["project"]["config"]["teamMembers"] == before)
            print_check("Offline actual daemon restart preserves project roster", passed)
            return "PASS" if passed else "FAIL"
        except (OSError, RuntimeError, KeyError, ValueError, subprocess.SubprocessError) as exc:
            print(f"BLOCKED: offline persistence fixture: {exc}", flush=True)
            return "BLOCKED"
        finally:
            daemon.stop()
            if REPORT:
                REPORT.copy(profile / "daemon.log", "offline-daemon.log")


def stable_snapshot(request, project, ids):
    histories = {}
    for key, sid in ids.items():
        history = request(f"/sessions/{sid}/conversation?limit=100&outputLimit=64")
        if history["sessionId"] != sid:
            raise RuntimeError("Wrong conversation returned")
        histories[key] = {
            "messages": [(m["id"], m.get("clientMessageId"), m.get("turnId"), m.get("text"))
                         for m in history["messages"] if m.get("role") in ("user", "assistant") and not m.get("streaming")],
            "turns": [(t["id"], t["state"], t.get("model"), t.get("reasoningEffort")) for t in history["turns"]],
            "memory": sorted((n["id"], n.get("text", "")) for n in request(f"/sessions/{sid}/team-knowledge")["nodes"] if n["kind"] == "memory"),
        }
    sessions = request(f"/sessions?project={project}&kind=worker")["sessions"]
    bindings = sorted((s["id"], s.get("teamMemberId"), s.get("harness")) for s in sessions)
    roster = request(f"/projects/{project}")["project"]["config"]["teamMembers"]
    usage = request(f"/usage/report?projectId={project}&days=7&offset=0&tz=UTC")
    return {"histories": histories, "bindings": bindings, "roster": roster,
            "usage": sorted((s["sessionId"], s["tokens"], s["events"]) for s in usage["sessions"])}


def live(verifier):
    home = Path.home() / ".ao" / "dev" / "fork-acceptance"
    for directory in (home.parents[1], home.parent, home):
        if directory.is_symlink():
            raise RuntimeError("Refusing symlinked acceptance directory")
        directory.mkdir(mode=0o700, exist_ok=True)
        if not directory.is_dir() or directory.stat().st_uid != os.getuid():
            raise RuntimeError("Unexpected acceptance directory owner or type")
    profile = Path(tempfile.mkdtemp(prefix="run-", dir=home)).resolve()
    run = uuid.uuid4().hex[:12].upper()
    print(f"Isolated acceptance profile: {profile}", flush=True)
    binary = profile / "ao"
    if run_command("Build isolated daemon", ["go", "build", "-o", str(binary), "./cmd/ao"], ROOT / "backend") != "PASS":
        return ["BLOCKED"]
    daemon = IsolatedDaemon(profile, binary)
    results = []
    try:
        daemon.start()
        request = daemon.request
        inventory = request("/agents")
        accounts = request("/agents/accounts")["accounts"]
        installed = {a["id"] for a in inventory["installed"]}
        allowed = {p: next((a["id"] for a in accounts if eligible(a, p)), None)
                   for p, h in HARNESS.items() if h in installed}
        print("Installed:", ", ".join(sorted(installed)))
        print("Eligible device subscription providers:", ", ".join(p for p, a in allowed.items() if a) or "none")
        for label, passed in verifier["provider_inventory_checks"](request):
            print_check(label, passed)
            results.append("PASS" if passed else "FAIL")
        if not allowed.get("codex"):
            print("BLOCKED: native Codex device subscription unavailable; zero model turns")
            return results + ["BLOCKED"]
        target = next((p for p in ("agy", "claude") if allowed.get(p)), None)
        if not allowed.get("agy"):
            print("BLOCKED: Antigravity device subscription not eligible (no replacement for AGY validation)")
            results.append("BLOCKED")
        if not target:
            print("BLOCKED: no distinct eligible destination provider; zero model turns")
            return results + ["BLOCKED"]
        repo = profile / "fixture"
        repo.mkdir()
        for args in (["init", "-q"], ["-c", "user.name=AO Acceptance", "-c", "user.email=acceptance@example.invalid", "commit", "--allow-empty", "-qm", "fixture"]):
            subprocess.run(["git", "-c", "core.hooksPath=/dev/null", "-c", "commit.gpgsign=false", *args], cwd=repo, env=daemon.env, check=True)
        project = "ao-acceptance-" + run.lower()
        members = [
            {"id": str(uuid.uuid4()), "name": "Acceptance Developer", "role": "Developer", "instructions": "Reply only to the test. Never modify files or launch agents."},
            {"id": str(uuid.uuid4()), "name": "Acceptance Reviewer", "role": "QA Engineer", "instructions": "Reply only to the test. Never modify files or launch agents."},
        ]
        created = request("/projects", "POST", {"path": str(repo), "projectId": project, "name": project, "config": {"teamMembers": members}})
        if created["project"]["id"] != project:
            raise RuntimeError("Fixture identity mismatch")
        ids = {}
        for key, member, provider in (("source", members[0], "codex"), ("destination", members[0], target), ("reviewer", members[1], "codex")):
            result = request("/orchestrators/delegate", "POST", {"projectId": project, "brief": "", "teamMemberId": member["id"],
                "clientRequestId": str(uuid.uuid4()), "agent": HARNESS[provider], "mode": "chat", "approvalMode": "accept-edits", "accountId": allowed[provider]})
            ids[key] = result["workerId"]
        deadline = time.monotonic() + 120
        for sid in ids.values():
            while time.monotonic() < deadline:
                snapshot = request(f"/sessions/{sid}/conversation?limit=1")
                if snapshot["sessionId"] == sid and snapshot["controller"] == "ready":
                    break
                time.sleep(1)
            else:
                raise RuntimeError("Fixture conversation not ready; no message sent")
        listed = {s["id"]: s for s in request(f"/sessions?project={project}&kind=worker")["sessions"]}
        for key, provider, member in (("source", "codex", members[0]), ("destination", target, members[0]), ("reviewer", "codex", members[1])):
            sid = ids[key]
            if listed[sid].get("projectId") != project or listed[sid].get("teamMemberId") != member["id"] or listed[sid].get("harness") != HARNESS[provider]:
                raise RuntimeError("Fixture session binding mismatch")
            if request(f"/agents/accounts/sessions/{sid}").get(provider) != allowed[provider]:
                raise RuntimeError("Fixture subscription binding mismatch")
        catalog = request(f"/sessions/{ids['source']}/conversation/models")["models"]
        settings = request("/settings")
        a, b, effort, other = model_pair(catalog, (settings.get("harnessDefaults") or {}).get("codex", {}).get("disabledModels") or [])
        verifier["seed_memory"](ids["source"], request)
        graphs = {key: request(f"/sessions/{ids[key]}/team-knowledge") for key in ("source", "reviewer")}
        for label, passed in verifier["memory_checks"]({"architect": graphs["source"], "reviewer": graphs["reviewer"]}):
            print_check(label, passed)
            results.append("PASS" if passed else "FAIL")
        web_port = daemon.web_port
        env = {**daemon.env, "CI": "true", "AO_ACCEPTANCE_LIVE": "1",
               "AO_ACCEPTANCE_PORT": str(daemon.port), "AO_ACCEPTANCE_WEB_PORT": str(web_port),
               "AO_ACCEPTANCE_RUN": run, "AO_ACCEPTANCE_PROJECT": project,
               "AO_ACCEPTANCE_SESSIONS": json.dumps(ids), "AO_ACCEPTANCE_MODELS": json.dumps([a, b, effort, other]),
               "AO_ACCEPTANCE_DESTINATION": target, "AO_ACCEPTANCE_OUTPUT": str(profile / "browser"),
               "AO_DEV_API_TARGET": f"http://127.0.0.1:{daemon.port}"}
        browser_args = ["npx", "--no-install", "playwright", "test",
                        "--config", "local-acceptance.playwright.config.ts"]
        if REPORT:
            browser_args += ["--reporter=list,json"]
            env["PLAYWRIGHT_JSON_OUTPUT_FILE"] = str(REPORT.path / "live-browser-results.json")
            env["AO_ACCEPTANCE_OUTPUT"] = str(REPORT.path / "live-browser-artifacts")
        results.append(run_command("Live group-chat renderer and native receipt tests", browser_args,
                                   ROOT / "frontend", env, timeout=900))
        for label, passed in list(verifier["continuity_checks"](project, request, run, True)) + list(verifier["usage_checks"](project, request)):
            print_check(label, passed)
            results.append("PASS" if passed else "FAIL")
        before = stable_snapshot(request, project, ids)
        previous_pid = daemon.process.pid
        daemon.stop()
        daemon.start()
        after = stable_snapshot(request, project, ids)
        passed = daemon.process.pid != previous_pid and before == after and all(before["histories"][k]["memory"] for k in ("source", "reviewer"))
        print_check("Actual isolated daemon restart: receipts, bindings, roster, memory and usage persist", passed)
        results.append("PASS" if passed else "FAIL")
        (profile / "result.json").write_text(json.dumps({"project": project, "run": run, "results": results}, indent=2))
        return results
    except (OSError, RuntimeError, KeyError, ValueError, subprocess.SubprocessError) as exc:
        print(f"BLOCKED: {exc}")
        return results + ["BLOCKED"]
    finally:
        daemon.stop()


def print_check(label, passed):
    print(f"{'PASS' if passed else 'FAIL'}: {label}", flush=True)


def _automated(mode, allow_live, verifier):
    if mode == "live" and not allow_live:
        print("BLOCKED: live mode requires --allow-live; no model turns")
        return 2
    results = regression(mode == "full") if mode != "live" else []
    if allow_live and mode in ("full", "live"):
        if any(status != "PASS" for status in results):
            print("BLOCKED: live tests withheld because regressions did not pass")
            results.append("BLOCKED")
        else:
            try:
                results += live(verifier)
            except (OSError, RuntimeError, ValueError) as exc:
                print(f"BLOCKED: {exc}")
                results.append("BLOCKED")
    elif mode == "full":
        print("SKIPPED: real provider turns (add --allow-live)")
    counts = {name: results.count(name) for name in ("PASS", "FAIL", "BLOCKED")}
    if REPORT:
        REPORT.data["gate_counts"] = counts
        REPORT.save()
    print("Acceptance checks:", ", ".join(f"{name}={value}" for name, value in counts.items()))
    return 1 if "FAIL" in results else 2 if "BLOCKED" in results else 0


def automated(mode, allow_live, verifier, destination=None):
    global REPORT
    if mode == "live" and not allow_live:
        return _automated(mode, allow_live, verifier)
    try:
        REPORT = Report(ROOT, mode, allow_live, destination)
    except OSError as exc:
        print(f"BLOCKED: cannot create diagnostic report: {exc}")
        return 2
    report = REPORT
    code = 2
    status = "BLOCKED"
    try:
        with report.capture():
            print(f"Saving diagnostic evidence to: {report.path}", flush=True)
            if mode == "collect-existing":
                collected = report.collect_existing()
                code = 0 if collected else 2
                status = "COLLECTED" if collected else "BLOCKED"
                print(f"Existing browser artifacts collected: {collected} (no tests run)", flush=True)
            else:
                code = _automated(mode, allow_live, verifier)
                status = {0: "PASS", 1: "FAIL", 2: "BLOCKED"}[code]
    except KeyboardInterrupt:
        code, status = 130, "INTERRUPTED"
    except Exception:
        with report.capture():
            traceback.print_exc()
        code, status = 2, "BLOCKED"
    finally:
        REPORT = None
        try:
            report.finish(status, code, report.data.get("gate_counts"))
        except (OSError, RuntimeError) as exc:
            print(f"BLOCKED: report finalization failed: {exc}; files remain in {report.path}")
            if code == 0:
                code = 2
    return code
