"""Targeted Mac diagnostics. Run from the repository with a fetched revision."""
import os
from pathlib import Path
import platform
import plistlib
import re
import runpy
import subprocess
import sys
import tempfile
import uuid


def replace(file, old, new):
    source = file.read_text()
    if source.count(old) != 1:
        raise RuntimeError("Unexpected source layout in " + file.name)
    file.write_text(source.replace(old, new))


def isolate(root):
    main = root / "frontend/src/main.ts"
    forge = root / "frontend/forge.config.ts"
    replace(forge, 'appBundleId: "dev.agent-orchestrator.desktop"',
            'appBundleId: "dev.agent-orchestrator.m623test"')
    replace(main, 'const APP_NAME = appDisplayName(app.isPackaged, process.env);',
            'const APP_NAME = appDisplayName(app.isPackaged, process.env);\n'
            'if (!process.env.M623_HOME || os.homedir() !== process.env.M623_HOME) throw new Error("Unexpected test home");')
    replace(forge, '\n\t\tprotocols: [AUTH_PROTOCOL, SESSION_PROTOCOL],', '\n\t\tprotocols: [],')
    replace(main, 'if (!app.isPackaged && process.platform === "darwin") {', 'if (process.platform === "darwin") {')
    replace(main, 'registerCloudProtocol();\n\tregisterSessionProtocol();', '')
    replace(main, 'if (process.platform === "darwin" && app.isPackaged) {\n\t\tconst bundlePath = resolveBundlePath();',
            'if (!process.env.M623_HOME && process.platform === "darwin" && app.isPackaged) {\n\t\tconst bundlePath = resolveBundlePath();')
    replace(main, '.then(() => linkCliOnFirstLaunch(cachedShellEnv?.PATH))', '.then(() => undefined)')
    replace(main, '\tinitAutoUpdates();', '')
    replace(main, 'if (!app.isPackaged) {\n\t\tfor (const signal', '{\n\t\tfor (const signal')


def run(revision, temp, note):
    root = temp / "source"
    subprocess.run(["git", "clone", "--quiet", "--no-checkout", "--shared", ".", str(root)], check=True)
    subprocess.run(["git", "checkout", "--quiet", "--detach", revision], cwd=root, check=True)
    sys.path.insert(0, str(root / "scripts"))
    gate = runpy.run_path(str(root / "scripts/validate-m6.23.py"))
    runner = gate["runner"]
    for binary, flag in [("go", "version"), ("node", "--version"), ("npm", "--version")]:
        version = subprocess.check_output([binary, flag], text=True)
        note(binary, re.search(r"\d+\.\d+(?:\.\d+)?", version).group())
    note("sandbox-exec available", Path("/usr/bin/sandbox-exec").is_file())
    note("Running TestRepositorySandboxPython")
    sandbox = gate["sandbox"]()
    note("Python sandbox", sandbox)
    if sandbox == "BLOCKED":
        source = root / "backend/internal/service/apiproviders/workspace.go"
        original = source.read_text()
        try:
            replace(source, 'cmd.Stdout, cmd.Stderr = io.Discard, io.Discard\n\terr := cmd.Run()',
                    'cmd.Stdout, cmd.Stderr = io.Discard, os.Stderr\n\terr := cmd.Run()')
            result = subprocess.run(["go", "test", "-count=1", "-v", "-run", "^TestRepositorySandboxPython$",
                                     "./internal/service/apiproviders"], cwd=root / "backend",
                                    env=runner.clean_env(), capture_output=True, text=True, timeout=600)
            for line in result.stdout.splitlines():
                if re.search("denied|not permitted|not found|failed|fatal|error|sandbox-exec|dyld", line, re.I):
                    note("Sandbox diagnostic", re.sub(r"/Users/[^/ ]+", "~", line)[:240])
        finally:
            source.write_text(original)
    note("Preparing isolated desktop")
    isolate(root)
    front = root / "frontend"
    env = {k: os.environ[k] for k in ("HOME", "PATH", "TMPDIR", "LANG", "GOPATH", "GOCACHE") if k in os.environ}
    env.update(VITE_AO_TEAMS="on", CI="1", DO_NOT_TRACK="1")
    for path in (root, root / "packages/product-ui", front):
        note("Installing locked dependencies", str(path.relative_to(root)))
        subprocess.run(["npm", "ci", "--no-audit", "--no-fund"], cwd=path, env=env, check=True, timeout=1200)
    note("Packaging isolated diagnostic build")
    subprocess.run(["npm", "run", "package"], cwd=front, env=env, check=True, timeout=1800)
    app, = (front / "out").glob("*-darwin-*/Agent Orchestrator.app")
    info = plistlib.loads((app / "Contents/Info.plist").read_bytes())
    executable = app / "Contents/MacOS" / info["CFBundleExecutable"]
    note("Packaging PASS")
    profile = temp / "profile"
    profile.mkdir()
    home = profile / "home"
    home.mkdir()
    os.environ.clear()
    os.environ.update(PATH=env["PATH"], HOME=str(home), CFFIXED_USER_HOME=str(home),
                      M623_HOME=str(home), TMPDIR=str(temp), LANG="en_US.UTF-8")
    repo = profile / "repo"
    runner.initialize_fixture_repo(repo, runner.clean_env())
    project = "ao-test-" + uuid.uuid4().hex[:12]
    member = dict(id=str(uuid.uuid4()), name="Acceptance Reviewer", role="QA", instructions="Test only.")
    note("macOS helper available", bool(subprocess.run(["xcrun", "--find", "swift"], capture_output=True).returncode == 0))
    before = None
    for phase in ("Startup", "Restart"):
        note(phase, "starting")
        before = gate["launch"](executable, profile, repo, project, member, before)
        note(phase, "window, daemon and project roster PASS")
    return 0 if sandbox == "PASS" else 2


def main():
    if sys.platform != "darwin":
        sys.exit("macOS required")
    os.umask(0o077)
    revision = subprocess.check_output(["git", "rev-parse", "--verify", sys.argv[1] + "^{commit}"], text=True).strip()
    path = Path.home() / "Downloads" / "ao-m6.23-validation.log"
    with open(path, "w", opener=lambda p, flags: os.open(p, flags | os.O_NOFOLLOW, 0o600)) as log:
        def note(*parts):
            print(*parts, flush=True)
            print(*parts, file=log, flush=True)
        note("M6.23 targeted diagnostic only", revision, platform.mac_ver()[0], platform.machine())
        note("Expected provider calls 0. Relocation, protocol registration, CLI link and updater disabled.")
        try:
            with tempfile.TemporaryDirectory(prefix="m623-") as tmp:
                code = run(revision, Path(tmp).resolve(), note)
            note("Result", "PASS" if code == 0 else "INCOMPLETE")
            return code
        except Exception as error:
            if isinstance(error, subprocess.CalledProcessError):
                note("Failed command", Path(error.cmd[0]).name)
            note("Stopped", type(error).__name__, getattr(error, "returncode", ""))
            if type(error) is RuntimeError:
                note(str(error)[:160])
            raise
        finally:
            print("Share this log:", path)


if __name__ == "__main__":
    sys.exit(main())
