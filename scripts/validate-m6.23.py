"""Offline acceptance, with packaged desktop checks on disposable hosted Macs."""
import argparse
import json
import os
import platform
import plistlib
import subprocess
import sys
import tempfile
import time
import uuid
import zipfile
from pathlib import Path

import fork_local_runner as runner

ROOT = runner.ROOT
FRONT = ROOT / "frontend"
TEST = "TestRepositorySandboxPython"


def sandbox():
    result = subprocess.run(
        ["go", "test", "-count=1", "-json", "-run", "^" + TEST + "$", "./internal/service/apiproviders"],
        cwd=ROOT / "backend", env=runner.clean_env(), stdout=subprocess.PIPE, text=True, timeout=600)
    if result.returncode:
        print(result.stdout)
        return "FAIL"
    events = [json.loads(line) for line in result.stdout.splitlines()]
    actions = [e["Action"] for e in events if e.get("Test") == TEST]
    if "skip" in actions:
        for e in events:
            if e.get("Test") == TEST and "OS sandbox unavailable (no unsandboxed fallback):" in e.get("Output", ""):
                print(e["Output"].split("fallback):", 1)[-1].strip())
        print("OS sandbox unavailable. No unsandboxed fallback.")
        return "BLOCKED"
    return "PASS" if "pass" in actions else "FAIL"


def launch(executable, profile, repo, project, member, previous):
    port = runner.available_port()
    data = profile / "data"
    run_file = profile / "running.json"
    env = dict(runner.clean_env(), AO_DATA_DIR=str(data), AO_RUN_FILE=str(run_file),
               AO_PORT=str(port), VITE_AO_TEAMS="on")
    request = runner.request_for(port)
    app = subprocess.Popen([str(executable)], env=env, cwd=profile)
    try:
        deadline = time.monotonic() + 120
        while time.monotonic() < deadline:
            if app.poll() is not None:
                raise RuntimeError("Packaged desktop exited during startup")
            try:
                record = json.loads(run_file.read_text())
                if record["port"] == port:
                    health = request("/healthz")
                    if Path(health["workingDirectory"]).resolve() != data or health["pid"] != record["pid"]:
                        raise RuntimeError("Unexpected daemon identity")
                    request("/readyz")
                    break
            except (OSError, json.JSONDecodeError):
                pass
            time.sleep(1)
        else:
            raise RuntimeError("Packaged daemon not ready")
        if previous is None:
            runner.register_fixture_project(request, repo, project, [member])
        config = request("/projects/" + project)["project"]["config"]
        if member["id"] not in [m["id"] for m in config["teamMembers"]]:
            raise RuntimeError("Fixture roster missing")
        if previous and (health["pid"] == previous[0] or config["teamMembers"] != previous[1]):
            raise RuntimeError("Restart did not preserve the roster in a new daemon")
        subprocess.run(["swift", str(ROOT / "scripts/m623-window.swift"), str(app.pid)],
                       check=True, timeout=100)
        if app.poll() is not None:
            raise RuntimeError("Desktop exited unexpectedly")
        return health["pid"], config["teamMembers"]
    finally:
        if app.poll() is None:
            app.terminate()
            try:
                app.wait(timeout=30)
            except subprocess.TimeoutExpired:
                app.kill()
                app.wait()
                raise
        for _ in range(90):
            try:
                request("/healthz")
            except OSError:
                break
            time.sleep(1)
        else:
            raise RuntimeError("Packaged daemon remained active")


def desktop():
    if (sys.platform != "darwin" or os.getenv("RUNNER_ENVIRONMENT") != "github-hosted"
            or os.getenv("GITHUB_ACTIONS") != "true" or (Path.home() / ".ao").exists()):
        return "BLOCKED"
    env = dict(runner.clean_env(), VITE_AO_TEAMS="on")
    with tempfile.TemporaryDirectory(prefix="ao-m623-") as directory:
        profile = Path(directory).resolve()
        out = FRONT / "out"
        if out.exists():
            raise RuntimeError("Fresh packaging output required")
        subprocess.run(["npm", "run", "package"],
                       cwd=FRONT, env=env, check=True, timeout=1800)
        app, = out.glob("*-darwin-*/Agent Orchestrator.app")
        contents = app / "Contents"
        info = plistlib.loads((contents / "Info.plist").read_bytes())
        executable = contents / "MacOS" / info["CFBundleExecutable"]
        repo = profile / "repo"
        runner.initialize_fixture_repo(repo, env)
        project = "ao-test-" + uuid.uuid4().hex[:12]
        member = dict(id=str(uuid.uuid4()), name="Acceptance Reviewer", role="QA", instructions="Test only.")
        before = launch(executable, profile, repo, project, member, None)
        launch(executable, profile, repo, project, member, before)
    return "PASS"


def clean():
    changes = subprocess.check_output(["git", "status", "--porcelain", "--untracked-files=no"], cwd=ROOT)
    return "FAIL" if changes else "PASS"


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--desktop", action="store_true")
    args = parser.parse_args()
    os.umask(0o077)
    output = Path(tempfile.mkdtemp(prefix="ao-m623-report-")) / "acceptance.zip"
    print("Expected live turns and paid requests: 0. Report:", output, flush=True)
    stages = {
        "clean checkout": clean,
        "M6.22 inherited": lambda: runner.run_command("Offline regression", ["bash", "scripts/validate-m6.22.sh"], ROOT, timeout=3600),
        "daemon restart": runner.offline_restart,
        "Python sandbox": sandbox,
        "packaged Mac restart": desktop if args.desktop else lambda: "SKIPPED",
        "clean after validation": clean,
    }
    results = dict.fromkeys(stages, "NOT RUN")
    report = dict(revision=subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=ROOT, text=True).strip(),
                  system=platform.system(), python=platform.python_version(), stages=results,
                  liveProviders="NOT RUN", signedRelease="NOT VERIFIED")
    for name, check in stages.items():
        try:
            results[name] = check()
        except Exception as error:
            results[name] = "BLOCKED" if isinstance(error, FileNotFoundError) else "FAIL"
            report["exception"] = type(error).__name__
            print(name, error, file=sys.stderr)
        print(name, results[name], flush=True)
        with zipfile.ZipFile(output, "w") as archive:
            archive.writestr("summary.json", json.dumps(report, indent=2))
        if results[name] == "FAIL" or (results[name] == "BLOCKED" and name != "Python sandbox"):
            break
    if "FAIL" in results.values():
        return 1
    if any(value != "PASS" for value in results.values()):
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main())
