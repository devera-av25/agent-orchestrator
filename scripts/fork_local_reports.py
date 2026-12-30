"""Private, per-run diagnostic bundles. Never upload or collect application data."""
import contextlib
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import platform
import re
import shutil
import signal
import subprocess
import sys
import tempfile
import threading
import time
import zipfile


def utc_now():
    return datetime.now(timezone.utc).isoformat()


class Tee:
    def __init__(self, terminal, log):
        self.terminal, self.log = terminal, log

    def write(self, value):
        self.log.write(value)
        self.log.flush()
        self.terminal.write(value)
        self.terminal.flush()
        return len(value)

    def flush(self):
        self.log.flush()
        self.terminal.flush()


class Report:
    def __init__(self, root, mode, allow_live=False, destination=None):
        self.root = Path(root)
        parent = Path(destination).expanduser() if destination else Path.home() / "Downloads"
        parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        prefix = "ao-acceptance-" + datetime.now().strftime("%Y%m%d-%H%M%S") + "-"
        self.path = Path(tempfile.mkdtemp(prefix=prefix, dir=parent))
        self.start = time.monotonic()
        try:
            commit = subprocess.run(["git", "rev-parse", "HEAD"], cwd=root, capture_output=True,
                                    text=True, check=True, timeout=10).stdout.strip()
        except (OSError, subprocess.SubprocessError):
            commit = "unknown"
        self.data = {"mode": mode, "live_authorized": allow_live, "commit": commit,
                     "started_at": utc_now(), "platform": platform.platform(),
                     "stages": [], "artifacts": [], "status": "RUNNING"}
        self.save()

    def save(self):
        # Atomic checkpoint: a stopped run still has the completed stage records.
        tmp = self.path / "summary.tmp"
        tmp.write_text(json.dumps(self.data, indent=2) + "\n")
        tmp.replace(self.path / "summary.json")

    @contextlib.contextmanager
    def capture(self):
        with (self.path / "run.log").open("a", encoding="utf-8") as log:
            with contextlib.redirect_stdout(Tee(sys.stdout, log)), contextlib.redirect_stderr(Tee(sys.stderr, log)):
                yield

    def command(self, label, command, cwd, env, timeout):
        name = re.sub(r"[^a-z0-9]+", "-", label.lower()).strip("-")
        relative = f"{len(self.data['stages'])+1:02d}-{name}.log"
        path = self.path / relative
        row = {"label": label, "command": list(command), "cwd": str(cwd),
               "log": relative, "status": "RUNNING", "started_at": utc_now()}
        self.data["stages"].append(row)
        self.save()
        start = time.monotonic()
        proc = None
        reader = None
        stream_errors = []
        status, detail = "BLOCKED", None
        # Start a separate process group so timeout/interrupt cleans up test children.
        try:
            with path.open("wb") as output:
                proc = subprocess.Popen(command, cwd=cwd, env=env, stdout=subprocess.PIPE,
                                        stderr=subprocess.STDOUT, start_new_session=True)
                def stream():
                    try:
                        for chunk in iter(proc.stdout.readline, b""):
                            output.write(chunk)
                            output.flush()
                            sys.stdout.write(chunk.decode("utf-8", errors="replace"))
                    except Exception as exc:
                        stream_errors.append(str(exc))
                reader = threading.Thread(target=stream, daemon=True)
                reader.start()
                try:
                    code = proc.wait(timeout=timeout)
                    status = "PASS" if code == 0 else "FAIL"
                except subprocess.TimeoutExpired:
                    detail = f"Timed out after {timeout}s"
                    self.stop(proc)
                except KeyboardInterrupt:
                    detail = "Interrupted by user"
                    self.stop(proc)
                    raise
                finally:
                    if reader:
                        reader.join(timeout=5)
                        if reader.is_alive():
                            status, detail = "BLOCKED", "Output pipe did not close after process exit"
                            self.stop(proc)
                            reader.join()
                    if proc.stdout:
                        proc.stdout.close()
                    if stream_errors:
                        status, detail = "BLOCKED", "Output capture failed: " + stream_errors[0]
        except OSError as exc:
            detail = str(exc)
        finally:
            if detail:
                with path.open("a", encoding="utf-8") as log:
                    log.write("\n" + detail + "\n")
                print(f"Blocked: {detail}")
            row.update(status=status, exit_code=proc.returncode if proc else None,
                       duration_seconds=round(time.monotonic()-start, 2), detail=detail)
            self.save()
        return status

    @staticmethod
    def stop(proc):
        # The process may have exited but a descendant can still hold stdout open.
        for sig in (signal.SIGTERM, signal.SIGKILL):
            try:
                os.killpg(proc.pid, sig)
            except ProcessLookupError:
                pass
            if sig == signal.SIGTERM:
                try:
                    proc.wait(timeout=3)
                except subprocess.TimeoutExpired:
                    pass
        proc.wait(timeout=10)

    def copy(self, source, target):
        source = Path(source)
        if not source.is_file() or source.is_symlink():
            return
        target = Path(target)
        destination = self.path / target
        destination.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(source, destination)
        self.data["artifacts"].append(str(target))

    def collect_existing(self):
        # Only existing browser diagnostics, not project data or arbitrary files.
        source = self.root / "frontend" / "test-results"
        if source.is_dir() and not source.is_symlink():
            self.copy(source / ".last-run.json", "existing-browser/.last-run.json")
            for folder in sorted(source.iterdir()):
                if folder.is_dir() and not folder.is_symlink():
                    self.copy(folder / "error-context.md", Path("existing-browser") / folder.name / "error-context.md")
        self.data["existing_artifacts_note"] = (
            "Collected from the existing test-results directory. Artifacts can include retries or stale files. "
            "Original console output and prior stage exit codes were not recorded and cannot be reconstructed.")
        self.save()
        return len(self.data["artifacts"])

    def browser_summary(self, filename):
        path = self.path / filename
        if not path.is_file():
            return []
        try:
            report = json.loads(path.read_text())
            lines = ["", f"## Browser results ({filename})", "", str(report.get("stats", {})), ""]
            def visit(suite):
                for spec in suite.get("specs", []):
                    for test in spec.get("tests", []):
                        if test.get("status") not in ("unexpected", "flaky"):
                            continue
                        lines.append(f"- {test['status']}: {spec.get('file', '')}:{spec.get('line', '')} — {spec.get('title', '')}")
                        for attempt in test.get("results", []):
                            errors = attempt.get("errors", [])
                            if not errors and attempt.get("error"):
                                errors = [attempt["error"]]
                            for error in errors:
                                msg = error.get("message") or error.get("stack") or error.get("value") or ""
                                first = next((line.strip() for line in str(msg).splitlines() if line.strip()), "")
                                if first:
                                    lines.append("  - " + first[:500])
                for child in suite.get("suites", []):
                    visit(child)
            for suite in report.get("suites", []):
                visit(suite)
            return lines
        except (OSError, ValueError, TypeError, KeyError, AttributeError):
            return ["", "Browser JSON was incomplete or invalid; consult the stage log."]

    def finish(self, status, code, counts=None):
        self.data.update(status=status, exit_code=code, finished_at=utc_now(),
                         duration_seconds=round(time.monotonic()-self.start, 2))
        if counts is not None:
            self.data["gate_counts"] = counts
        self.save()
        lines = ["# AO acceptance report", "", f"Mode: {self.data['mode']}",
                 f"Commit: {self.data['commit']}", f"Result: {status}",
                 f"Elapsed: {self.data['duration_seconds']} seconds",
                 f"Live authorized: {self.data['live_authorized']}", ""]
        if counts is not None:
            lines.append("Gate counts: " + ", ".join(f"{k}={v}" for k,v in counts.items()))
        lines += ["", "## Stage results", ""]
        for stage in self.data["stages"]:
            lines.append(f"- {stage['status']}: {stage['label']} ({stage.get('duration_seconds', 0)}s, "
                         f"exit {stage.get('exit_code')}) — {stage['log']}")
        if self.data.get("existing_artifacts_note"):
            lines += ["", self.data["existing_artifacts_note"],
                      f"Collected files: {len(self.data['artifacts'])}"]
        lines += self.browser_summary("browser-results.json")
        lines += self.browser_summary("live-browser-results.json")
        lines += ["", "See run.log and per-stage logs for original errors. Browser JSON (when produced) records "
                  "failed/flaky tests and retry details. Review before sharing: diagnostics may include local paths or test content."]
        (self.path / "SUMMARY.md").write_text("\n".join(lines) + "\n")
        archive = self.path.with_suffix(".zip")
        # New private archive; do not follow symlinks or include native account/profile data.
        fd = os.open(archive, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, "wb") as stream, zipfile.ZipFile(stream, "w", zipfile.ZIP_DEFLATED) as bundle:
            for current, dirs, files in os.walk(self.path, followlinks=False):
                dirs[:] = [d for d in dirs if not (Path(current) / d).is_symlink()]
                for file in files:
                    item = Path(current) / file
                    if item.is_file() and not item.is_symlink():
                        bundle.write(item, item.relative_to(self.path))
        print(f"Report folder: {self.path}\nDiagnostic ZIP: {archive}", flush=True)
        return archive
