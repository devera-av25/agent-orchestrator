"""Run isolated fork acceptance. Only --allow-live authorizes subscription turns."""
import hashlib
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
        results.append(renderer_browser())
    return results


def browser_environment():
    # Match upstream renderer CI: build once and avoid concurrent cold Vite
    # transforms. Keep the disposable server isolated from a running app.
    return {**clean_env(), "CI": "true", "AO_SMOKE_BUILT": "1",
            "AO_E2E_PORT": str(available_port())}


# This test was renamed to match the actual CI policy contract (hidden
# before a PR). Preserve exact failed-test selection for pre-rename reports.
BROWSER_TEST_RENAMES = {
    "255f8aefc3acd995fbf2-e733e6c71879164b5631": "255f8aefc3acd995fbf2-d2e68594e1784b0c3d1a",
}


def failed_browser_ids(path):
    data = json.loads(Path(path).read_text())
    ids = data.get("failedTests") if isinstance(data, dict) else None
    if not isinstance(ids, list) or not ids or not all(
            isinstance(item, str) and re.fullmatch(r"[0-9a-f]{20}-[0-9a-f]{20}", item) for item in ids):
        raise ValueError("No valid failed Playwright test IDs; refusing to run an unfiltered suite")
    if len(set(ids)) != len(ids):
        raise ValueError("Duplicate failed Playwright test IDs")
    return set(ids)


def listed_browser_ids(path):
    data = json.loads(Path(path).read_text())
    if data.get("errors"):
        raise ValueError("Playwright reported errors during test discovery")
    def walk(suite):
        for spec in suite.get("specs", []):
            for _ in spec["tests"]:
                yield spec["id"]
        for child in suite.get("suites", []):
            yield from walk(child)
    ids = [item for suite in data["suites"] for item in walk(suite)]
    if len(ids) != len(set(ids)):
        raise ValueError("Duplicate test identities in browser selection")
    return set(ids)


def renderer_browser(source=None):
    frontend = ROOT / "frontend"
    env = browser_environment()
    args = ["npm", "run", "test:e2e", "--", "--workers=2", "--reporter=list,json"]
    if REPORT:
        output = REPORT.path / "browser-artifacts"
        args += ["--output", str(output)]
        env["PLAYWRIGHT_JSON_OUTPUT_FILE"] = str(REPORT.path / "browser-results.json")
    if source is not None:
        if REPORT is None:
            raise RuntimeError("Targeted browser recheck requires a diagnostic report")
        source = Path(source).expanduser()
        original_ids = failed_browser_ids(source)
        ids = {BROWSER_TEST_RENAMES.get(item, item) for item in original_ids}
        if len(ids) != len(original_ids):
            raise ValueError("Renamed browser test IDs collide")
        REPORT.data["browser_recheck_renames"] = {
            item: BROWSER_TEST_RENAMES[item] for item in original_ids if item in BROWSER_TEST_RENAMES
        }
        REPORT.copy(source, "browser-recheck-source.json")
        output.mkdir(parents=True, exist_ok=True)
        (output / ".last-run.json").write_text(json.dumps(
            {"status": "failed", "failedTests": sorted(ids)}))
        args += ["--last-failed"]
        # Playwright silently runs everything if its last-run file is missing
        # or empty. Discover first, and require the exact recorded ID set.
        listing = REPORT.path / "browser-selection.json"
        discovery_env = {**env, "PLAYWRIGHT_JSON_OUTPUT_FILE": str(listing)}
        status = run_command("Discover only previously failed browser tests",
                             args + ["--list", "--reporter=json"], frontend, discovery_env, timeout=120)
        if status != "PASS":
            return "BLOCKED"
        if listed_browser_ids(listing) != ids:
            raise ValueError("Saved browser test IDs no longer match discovery; refusing to run unrelated tests")
        REPORT.data["browser_recheck_count"] = len(ids)
        REPORT.save()
        print(f"Rechecking exactly {len(ids)} previously failed browser tests; no native model turns.")
        status = run_command("Targeted renderer browser regression", args, frontend, env)
        if status == "PASS":
            result = REPORT.path / "browser-results.json"
            if listed_browser_ids(result) != ids:
                raise ValueError("Browser result does not cover the exact selected test IDs")
            stats = json.loads(result.read_text())["stats"]
            if stats["expected"] + stats["unexpected"] + stats["flaky"] != len(ids) or stats["skipped"]:
                raise ValueError("Browser recheck did not execute all selected tests")
        return status
    return run_command("Complete renderer browser regression", args, frontend, env)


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


FIXTURE_BASE = "main"


def initialize_fixture_repo(repo, env):
    """Seed a disposable local-only repo with an authoritative default branch."""
    repo.mkdir()
    # Ignore the caller's init.defaultBranch and templates. Persist safe Git
    # settings in this fixture only, including AO's local-default metadata.
    commands = [
        ["init", "-q", "--template=", "-b", FIXTURE_BASE],
        ["config", "--local", "ao.defaultBranch", FIXTURE_BASE],
        ["config", "--local", "core.hooksPath", "/dev/null"],
        ["config", "--local", "commit.gpgsign", "false"],
        ["-c", "user.name=AO Acceptance", "-c", "user.email=acceptance@example.invalid",
         "commit", "--allow-empty", "-qm", "fixture"],
        ["rev-parse", "--verify", "refs/heads/" + FIXTURE_BASE + "^{commit}"],
    ]
    for args in commands:
        subprocess.run(["git", *args], cwd=repo, env=env, check=True, capture_output=True)


def register_fixture_project(request, repo, project, members):
    # Automatic branch resolution deliberately rejects ordinary repos with no
    # remote HEAD or recorded AO default. Explicitly select the seeded branch.
    created = request("/projects", "POST", {"path": str(repo), "projectId": project,
        "name": project, "config": {"defaultBranch": FIXTURE_BASE, "teamMembers": members}})["project"]
    if created["id"] != project or Path(created["path"]).resolve() != repo.resolve():
        raise RuntimeError("Fixture project identity mismatch")
    if (created.get("config") or {}).get("defaultBranch") != FIXTURE_BASE or created.get("defaultBranch") != FIXTURE_BASE:
        raise RuntimeError("Fixture project did not retain its explicit Git default branch")
    print(f"Fixture Git base: {FIXTURE_BASE} (local-only, explicit project default)", flush=True)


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
        try:
            initialize_fixture_repo(repo, daemon.env)
            project = "ao-offline-" + uuid.uuid4().hex[:12]
            member = {"id": str(uuid.uuid4()), "name": "Acceptance Reviewer", "role": "QA", "instructions": "Test only."}
            daemon.start()
            request = daemon.request
            register_fixture_project(request, repo, project, [member])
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
            "messages": [(m["id"], m.get("clientMessageId"), m.get("turnId"), m.get("text"), m.get("role"))
                         for m in history["messages"] if m.get("role") in ("user", "assistant") and not m.get("streaming")],
            "turns": [(t["id"], t["state"], t.get("model"), t.get("reasoningEffort"), bool(t.get("rolledBack"))) for t in history["turns"]],
            "memory": sorted((n["id"], n.get("text", "")) for n in request(f"/sessions/{sid}/team-knowledge")["nodes"] if n["kind"] == "memory"),
        }
    sessions = request(f"/sessions?project={project}&kind=worker")["sessions"]
    bindings = sorted((s["id"], s.get("teamMemberId"), s.get("harness")) for s in sessions)
    roster = request(f"/projects/{project}")["project"]["config"]["teamMembers"]
    usage = request(f"/usage/report?projectId={project}&days=7&offset=0&tz=UTC")
    return {"histories": histories, "bindings": bindings, "roster": roster,
            "usage": sorted((s["sessionId"], s["tokens"], s["events"]) for s in usage["sessions"])}


def settled_snapshot(request, project, ids, timeout=30, interval=1):
    """Allow asynchronous native history/usage ingestion to settle; never mask a diff."""
    deadline = time.monotonic() + timeout
    previous, consecutive = None, 0
    while True:
        current = stable_snapshot(request, project, ids)
        idle = all(t[1] not in ("queued", "running") for h in current["histories"].values() for t in h["turns"])
        consecutive = consecutive + 1 if idle and current == previous else 0
        if consecutive >= 2:
            return current
        if time.monotonic() >= deadline:
            raise RuntimeError("Persistence snapshot did not settle; no restart comparison made")
        previous = current
        time.sleep(interval)


def snapshot_sections(snapshot):
    return {**{k: snapshot[k] for k in ("bindings", "roster", "usage")},
            **{f"{key}.{field}": value for key, history in snapshot["histories"].items()
               for field, value in history.items()}}


def restart_diagnostics(before, after):
    """Counts and fingerprints only; do not export native text or memory files."""
    left, right = snapshot_sections(before), snapshot_sections(after)
    def info(value):
        return {"count": len(value), "sha256": hashlib.sha256(
            json.dumps(value, sort_keys=True, ensure_ascii=False).encode()).hexdigest()}
    result = {}
    columns = {"messages": ("id", "clientMessageId", "turnId", "text", "role"),
               "turns": ("id", "state", "model", "reasoningEffort", "rolledBack"),
               "memory": ("id", "text"), "usage": ("sessionId", "tokens", "events"),
               "bindings": ("sessionId", "teamMemberId", "harness")}
    for key in sorted(left):
        old, new = left[key], right[key]
        row = result[key] = {"equal": old == new, "before": info(old), "after": info(new)}
        if row["equal"]:
            continue
        fields = columns.get(key.rsplit(".", 1)[-1])
        if fields:
            old_rows, new_rows = {r[0]: r for r in old}, {r[0]: r for r in new}
            row["removed_ids"] = sorted(old_rows.keys() - new_rows.keys())
            row["added_ids"] = sorted(new_rows.keys() - old_rows.keys())
            row["changed_fields"] = {str(i): [f for f, a, b in zip(fields, old_rows[i], new_rows[i]) if a != b]
                                     for i in sorted(old_rows.keys() & new_rows.keys()) if old_rows[i] != new_rows[i]}
            row["order_only"] = (len(old_rows) == len(old) == len(new) == len(new_rows) and old_rows == new_rows)
    return result


def expected_receipts(snapshot, run):
    """Verify the six original exact native receipts, including DM and forwarding."""
    expected = {"source": [("CONTINUITY-SOURCE-", "ao-team-group-"),
                           ("MODEL-SWITCH-", "ao-team-group-"),
                           ("REASONING-SWITCH-", "ao-team-group-")],
                "destination": [("CONTINUITY-HANDOFF-", "ao-team-group-")],
                "reviewer": [("DM-", "ao-team-dm-"), ("FORWARD-", "ao-team-group-")]}
    result = {}
    for key, tags in expected.items():
        history = snapshot["histories"][key]
        turns = {t[0]: t for t in history["turns"]}
        for tag_prefix, receipt_prefix in tags:
            tag = tag_prefix + run
            matches = [m for m in history["messages"] if m[4] == "user"
                       and (m[1] or "").startswith(receipt_prefix)
                       and tag + ":" in (m[3] or "").split("\n\n[AO continuity context v1]\n", 1)[0]]
            turn = turns.get(matches[0][2]) if len(matches) == 1 else None
            result[tag] = bool(turn and turn[1] == "completed" and not turn[4]
                               and any(m[4] == "assistant" and m[2] == turn[0] and m[3]
                                       for m in history["messages"]))
    return result


def restart_check(daemon, project, ids, run, before=None, request=None):
    request = request or daemon.request
    before = before if before is not None else settled_snapshot(request, project, ids)
    before_receipts = expected_receipts(before, run)
    if any(t[1] in ("queued", "running") for h in before["histories"].values() for t in h["turns"]):
        raise RuntimeError("Active fixture turn; refusing restart")
    previous_pid = daemon.process.pid
    daemon.stop()
    daemon.start()
    after = settled_snapshot(request, project, ids)
    sections = restart_diagnostics(before, after)
    after_receipts = expected_receipts(after, run)
    memory_present = all(before["histories"][k]["memory"] for k in ("source", "reviewer"))
    real_usage = any(sid in ids.values() and tokens > 0 and events > 0 for sid, tokens, events in before["usage"])
    new_pid = daemon.process.pid != previous_pid
    detail = {"new_daemon_pid": new_pid, "memory_present": memory_present, "positive_usage": real_usage,
              "before_receipts": before_receipts, "after_receipts": after_receipts, "sections": sections,
              "usage_before": before["usage"], "usage_after": after["usage"]}
    if REPORT:
        path = REPORT.path / "restart-diagnostics.json"
        path.write_text(json.dumps(detail, indent=2) + "\n")
        REPORT.data["artifacts"].append(path.name)
        REPORT.save()
    for key, row in sections.items():
        print(f"Restart field {key}: {'identical' if row['equal'] else 'CHANGED'} "
              f"({row['before']['count']} -> {row['after']['count']})")
    for tag, passed in before_receipts.items():
        print(f"Restart receipt {tag}: before={passed}, after={after_receipts[tag]}")
    passed = (new_pid and memory_present and real_usage and all(before_receipts.values())
              and all(after_receipts.values()) and all(row["equal"] for row in sections.values()))
    print_check("Actual isolated daemon restart: receipts, bindings, roster, memory and usage persist", passed)
    return "PASS" if passed else "FAIL"


def prior_fixture(name, home=None):
    """Only a completed acceptance-created profile, never a regular project."""
    if not re.fullmatch(r"run-[A-Za-z0-9_-]{8,64}", name):
        raise ValueError("Use the isolated run directory basename (run-...)")
    home = home or Path.home() / ".ao" / "dev" / "fork-acceptance"
    profile = home / name
    def owned(path, directory=False):
        if path.is_symlink() or path.stat().st_uid != os.getuid() or not (path.is_dir() if directory else path.is_file()):
            raise RuntimeError("Unexpected isolated fixture path, type or owner")
    for directory in (home.parents[1], home.parent, home, profile, profile / "data", profile / "fixture"):
        owned(directory, True)
    for file in ("ao", "result.json", "fixture-readiness.json"):
        owned(profile / file)
    if not os.access(profile / "ao", os.X_OK):
        raise RuntimeError("Missing executable isolated daemon")
    result = json.loads((profile / "result.json").read_text())
    run, project, results = result["run"], result["project"], result["results"]
    if not re.fullmatch(r"[A-F0-9]{12}", run) or project != "ao-acceptance-" + run.lower():
        raise RuntimeError("Invalid isolated run identity")
    # The current live run records 2 inventory, 6 memory, 1 browser,
    # 8 continuity, 3 usage, 1 positive usage and 1 restart gate.
    if len(results) != 22 or any(r != "PASS" for r in results[:-1]) or results[-1] not in ("PASS", "FAIL"):
        raise RuntimeError("Prior live messaging and non-restart gates must have completed successfully")
    evidence = json.loads((profile / "fixture-readiness.json").read_text())
    ids = {}
    for key, provider in (("source", "codex"), ("destination", "agy"), ("reviewer", "codex")):
        row = evidence[key]
        sid = row["sessionId"]
        if (row.get("provider") != provider or row.get("outcome") != "ready"
                or row.get("bindingVerified") is not True or not re.fullmatch(re.escape(project) + r"-[0-9]+", sid)):
            raise RuntimeError("Invalid prior fixture binding")
        ids[key] = sid
    if len(set(ids.values())) != 3:
        raise RuntimeError("Duplicate prior fixture sessions")
    return profile, project, run, ids


def recheck_restart(name, verifier):
    profile, project, run, ids = prior_fixture(name)
    print(f"Rechecking isolated acceptance profile: {profile} (no model turns)", flush=True)
    daemon = IsolatedDaemon(profile, profile / "ao")
    try:
        daemon.start()
        # All acceptance API interactions in this mode are GET-only.
        def read(route, method="GET", body=None):
            if method != "GET" or body is not None:
                raise RuntimeError("Restart-only recheck forbids API mutations")
            return daemon.request(route)
        root = read(f"/projects/{project}")["project"]
        if root["id"] != project or Path(root["path"]).resolve() != (profile / "fixture").resolve():
            raise RuntimeError("Project is not the isolated acceptance fixture")
        sessions = read(f"/sessions?project={project}&kind=worker")["sessions"]
        if {s["id"] for s in sessions} != set(ids.values()) or any(s["projectId"] != project for s in sessions):
            raise RuntimeError("Unexpected fixture session set")
        bindings = {s["id"]: (s.get("teamMemberId"), s.get("harness")) for s in sessions}
        source, destination, reviewer = (bindings[ids[k]] for k in ("source", "destination", "reviewer"))
        if not (source[0] and reviewer[0] and source[0] == destination[0]
                and source[0] != reviewer[0] and (source[1], destination[1], reviewer[1]) == ("codex", "agy", "codex")):
            raise RuntimeError("Unexpected fixture identity or provider binding")
        # Verify existing markers and the original six native receipts before
        # restarting, and repeat the scope and usage checks afterward.
        def prerequisites():
            graphs = {k: read(f"/sessions/{ids[k]}/team-knowledge") for k in ("source", "reviewer")}
            return (list(verifier["continuity_checks"](project, read, run, True))
                    + list(verifier["memory_checks"]({"architect": graphs["source"], "reviewer": graphs["reviewer"]}))
                    + list(verifier["usage_checks"](project, read)))
        before_checks = prerequisites()
        before = settled_snapshot(read, project, ids)
        if not all(p for _, p in before_checks) or not all(expected_receipts(before, run).values()):
            print("FAIL: prior live evidence is incomplete before restart; refusing to replay messages")
            for label, passed in before_checks:
                print_check(label, passed)
            for tag, passed in expected_receipts(before, run).items():
                print_check(tag, passed)
            return "FAIL"
        status = restart_check(daemon, project, ids, run, before, request=read)
        after_checks = prerequisites()
        for label, passed in after_checks:
            print_check(label, passed)
        return status if all(p for _, p in after_checks) else "FAIL"
    finally:
        daemon.stop()
        print(f"Raw isolated daemon log remains local: {profile / 'daemon.log'}", flush=True)


def fixture_ready(request, project, sid, member_id, provider, account_id, evidence, timeout=120):
    """Wait for the exact promptless fixture, with at most one safe resume."""
    deadline = time.monotonic() + timeout
    label = f"{evidence['role']} ({provider})"
    evidence.setdefault("observations", [])
    evidence.setdefault("resumeRequested", False)
    evidence["bindingVerified"] = False
    evidence["outcome"] = "checking"
    while True:
        rows = request(f"/sessions?project={project}&kind=worker")["sessions"]
        row = next((row for row in rows if row["id"] == sid), None)
        if not row or row.get("projectId") != project or row.get("teamMemberId") != member_id or row.get("harness") != HARNESS[provider] or row.get("mode") != "chat":
            raise RuntimeError(f"{label}: fixture session binding mismatch")
        snapshot = request(f"/sessions/{sid}/conversation?limit=1")
        if snapshot.get("sessionId") != sid:
            raise RuntimeError(f"{label}: fixture conversation identity mismatch")
        provision = row.get("provisionState") or "ready"
        controller = snapshot.get("controller")
        observation = {
            "provision": provision, "controller": controller,
            "terminated": bool(row.get("isTerminated")),
            "hibernated": bool(row.get("hibernatedAt")),
            "steps": [{"id": step.get("id"), "status": step.get("status")}
                      for step in row.get("provisionSteps") or []],
        }
        if row.get("provisionError"):
            # Provider errors may contain credentials or other private material.
            # Retain only a fixed diagnostic category; never export the raw text.
            error = str(row["provisionError"]).lower()
            observation["provisionErrorCategory"] = next(
                (category for category, words in (
                    ("git-default-branch", ("default branch", "default_branch", "no remote or orchestrator-recorded default", "no base ref")),
                    ("authentication", ("auth", "sign in", "login", "unauthorized", "credential")),
                    ("quota", ("quota", "rate limit", "429")),
                    ("timeout", ("timeout", "timed out", "deadline")),
                    ("runtime", ("executable", "not found", "spawn", "permission denied")),
                    ("connection", ("connect", "network", "socket", "transport")),
                ) if any(word in error for word in words)), "other")
        if not evidence["observations"] or evidence["observations"][-1] != observation:
            evidence["observations"].append(observation)
            print(f"Fixture {label}: {json.dumps(observation)}", flush=True)
        if provision == "failed" or observation["terminated"] or observation["hibernated"]:
            raise RuntimeError(f"{label}: fixture startup unavailable; no message sent")
        if snapshot.get("turns") or snapshot.get("hasMoreBefore") or any(m.get("role") == "user" for m in (snapshot.get("messages") or [])):
            raise RuntimeError(f"{label}: unexpected fixture turn or user message; refusing to send")
        if provision == "ready" and controller in ("ready", "stopped"):
            if request(f"/agents/accounts/sessions/{sid}").get(provider) != account_id:
                raise RuntimeError(f"{label}: fixture subscription binding mismatch")
            settings = snapshot.get("settings") or {}
            if settings.get("approvalMode") != "accept-edits" or settings.get("fastMode") or settings.get("planMode"):
                raise RuntimeError(f"{label}: unsafe fixture settings; refusing to send")
            evidence["bindingVerified"] = True
            if controller == "ready":
                evidence["outcome"] = "ready"
                print(f"Fixture {label}: ready (verified subscription, no turns)", flush=True)
                return
            if not evidence["resumeRequested"] and time.monotonic() < deadline:
                evidence["resumeRequested"] = True
                print(f"Fixture {label}: resuming the verified stopped conversation once", flush=True)
                response = request(f"/sessions/{sid}/resume-agent", "POST")
                if not response.get("ok") or response.get("sessionId") != sid:
                    raise RuntimeError(f"{label}: fixture resume not confirmed")
                continue
        if time.monotonic() >= deadline:
            raise RuntimeError(f"{label}: fixture conversation not ready ({provision}/{controller}); no message sent")
        time.sleep(1)


def live_postflight(browser_status, verifier, daemon, project, ids, run):
    if browser_status != "PASS":
        print("BLOCKED: live continuity, token collection and receipt persistence not verified because the browser scenario did not complete", flush=True)
        return ["BLOCKED"]
    request = daemon.request
    results = []
    for label, passed in list(verifier["continuity_checks"](project, request, run, True)) + list(verifier["usage_checks"](project, request)):
        print_check(label, passed)
        results.append("PASS" if passed else "FAIL")
    before = settled_snapshot(request, project, ids)
    passed = any(sid in ids.values() and tokens > 0 and events > 0 for sid, tokens, events in before["usage"])
    print_check("Live usage: positive tokens and events in fixture conversations", passed)
    results.append("PASS" if passed else "FAIL")
    results.append(restart_check(daemon, project, ids, run, before))
    return results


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
    fixture_evidence = {}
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
        initialize_fixture_repo(repo, daemon.env)
        project = "ao-acceptance-" + run.lower()
        members = [
            {"id": str(uuid.uuid4()), "name": "Acceptance Developer", "role": "Developer", "instructions": "Reply only to the test. Never modify files or launch agents."},
            {"id": str(uuid.uuid4()), "name": "Acceptance Reviewer", "role": "QA Engineer", "instructions": "Reply only to the test. Never modify files or launch agents."},
        ]
        register_fixture_project(request, repo, project, members)
        ids = {}
        fixtures = (("source", members[0], "codex"), ("destination", members[0], target), ("reviewer", members[1], "codex"))
        for key, member, provider in fixtures:
            evidence = fixture_evidence[key] = {"role": key, "provider": provider, "outcome": "delegating"}
            print(f"Starting fixture {key} ({provider}); empty brief, no model turn", flush=True)
            result = request("/orchestrators/delegate", "POST", {"projectId": project, "brief": "", "teamMemberId": member["id"],
                "clientRequestId": str(uuid.uuid4()), "agent": HARNESS[provider], "mode": "chat", "approvalMode": "accept-edits", "accountId": allowed[provider]})
            sid = ids[key] = result["workerId"]
            evidence["sessionId"] = sid
            if list(ids.values()).count(sid) != 1:
                raise RuntimeError(f"{key} ({provider}): duplicate fixture conversation")
            fixture_ready(request, project, sid, member["id"], provider, allowed[provider], evidence)
        for key, member, provider in fixtures:
            fixture_ready(request, project, ids[key], member["id"], provider, allowed[provider], fixture_evidence[key])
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
        browser_status = run_command("Live group-chat renderer and native receipt tests", browser_args,
                                     ROOT / "frontend", env, timeout=900)
        results.append(browser_status)
        results.extend(live_postflight(browser_status, verifier, daemon, project, ids, run))
        (profile / "result.json").write_text(json.dumps({"project": project, "run": run, "results": results}, indent=2))
        return results
    except (OSError, RuntimeError, KeyError, ValueError, subprocess.SubprocessError) as exc:
        print(f"BLOCKED: {exc}")
        return results + ["BLOCKED"]
    finally:
        daemon.stop()
        for evidence in fixture_evidence.values():
            if evidence.get("outcome") != "ready":
                evidence["outcome"] = "blocked"
        diagnostic = profile / "fixture-readiness.json"
        diagnostic.write_text(json.dumps(fixture_evidence, indent=2) + "\n")
        if REPORT:
            REPORT.copy(diagnostic, "fixture-readiness.json")
        print(f"Raw isolated daemon log remains local: {profile / 'daemon.log'}", flush=True)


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


def automated(mode, allow_live, verifier, destination=None, browser_source=None, restart_profile=None):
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
            elif mode == "recheck-restart":
                result = recheck_restart(restart_profile, verifier)
                code = {"PASS": 0, "FAIL": 1, "BLOCKED": 2}[result]
                status = result
                report.data["gate_counts"] = {k: int(k == result) for k in ("PASS", "FAIL", "BLOCKED")}
            elif mode == "recheck-browser":
                result = renderer_browser(browser_source or ROOT / "frontend" / "test-results" / ".last-run.json")
                code = {"PASS": 0, "FAIL": 1, "BLOCKED": 2}[result]
                status = result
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
