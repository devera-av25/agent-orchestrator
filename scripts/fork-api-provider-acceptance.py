#!/usr/bin/env python3
"""Targeted API-provider regression and local API acceptance; live inference is explicit and isolated."""
import argparse
import datetime
import json
import os
from pathlib import Path
import subprocess
import urllib.request
import zipfile

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--project", help="Optional existing local project for read-only API receipt checks")
    parser.add_argument("--port", type=int, default=3579)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--live", action="store_true", help="Run isolated DeepSeek/Codex acceptance after focused regressions")
    mode.add_argument("--live-only", action="store_true", help="Run only acceptance runner regressions and isolated live checks after a prior backend/renderer pass")
    parser.add_argument("--allow-live", action="store_true", help="Authorize at most two paid DeepSeek requests and two Codex subscription turns; local estimated cap USD 0.25")
    args = parser.parse_args()
    live_requested = args.live or args.live_only
    if live_requested != args.allow_live:
        parser.error("--live or --live-only requires --allow-live, and vice versa")
    os.umask(0o077)
    root = Path(__file__).resolve().parent.parent
    stamp = datetime.datetime.now().strftime("%Y%m%d-%H%M%S")
    out = Path.home() / "Downloads" / ("ao-api-provider-" + stamp)
    out.mkdir(parents=True, exist_ok=False)
    results = []
    def run(name, cwd, command):
        with (out / (name + ".log")).open("w") as log:
            try:
                result = subprocess.run(command, cwd=cwd, stdout=log, stderr=subprocess.STDOUT, timeout=300, check=False, env={k:v for k,v in os.environ.items() if k!="DEEPSEEK_API_KEY"})
                passed = result.returncode == 0
            except (OSError, subprocess.TimeoutExpired) as exc:
                print(type(exc).__name__, file=log)
                passed = False
        results.append((name, passed))
        print(("PASS" if passed else "FAIL") + ": " + name, flush=True)
    if not args.live_only:
        run("backend", root / "backend", ["go","test","./internal/service/apiproviders","./internal/httpd/controllers","./internal/httpd/apispec/specgen","-run","Test(DirectDeepSeek|ProviderDefaults|ProviderContinuity|BudgetAndUncertainNoRetry|AnthropicProtocol|APIProviderRegistry|Build_MatchesEmbedded|Workforce)"])
        run("renderer", root / "frontend", ["npm","test","--","src/renderer/components/APIProviderSettings.test.tsx","src/renderer/components/ProjectTeamChat.test.tsx","src/renderer/lib/workforce-routing.test.ts","src/renderer/lib/execution-routing.test.ts","src/renderer/lib/team-continuity.test.ts"])
    else:
        print("SKIP: backend and renderer regressions (--live-only)", flush=True)
    run("runner", root / "scripts", ["python3", "-m", "unittest", "fork_deepseek_live_test"])
    if args.project:
        try:
            from urllib.parse import quote
            def read(path):
                with urllib.request.urlopen(f"http://127.0.0.1:{args.port}/api/v1{path}",timeout=10) as response:
                    return json.load(response)
            registry=read("/settings/api-providers")
            history=read("/projects/"+quote(args.project,safe="")+"/api-team-messages")
            allowed={"id","name","baseUrl","protocol","enabled","models","inputMicrosPerMillion","outputMicrosPerMillion","dailyBudgetMicros","maxOutputTokens"}
            assert all(set(p)<=allowed for p in registry["providers"])
            assert len({r["id"] for r in history["receipts"]})==len(history["receipts"])
            assert all(r["status"] in ("completed","pending","uncertain") and r["reservedMicros"]>=0 for r in history["receipts"])
            results.append(("local read-only registry and receipts",True))
        except Exception as exc:
            # Do not write provider bodies, keys or project prompts into diagnostics.
            results.append(("local read-only registry and receipts",False))
            (out/"local.log").write_text(type(exc).__name__+"\n")
    if live_requested:
        if all(passed for _,passed in results):
            from fork_deepseek_live import live
            results.extend(live(out, root))
        else:
            results.append(("Live checks withheld because regressions did not pass",False))
    summary="\n".join(("PASS" if passed else "FAIL")+": "+name for name,passed in results)+("\nLive acceptance requested: maximum two DeepSeek requests and two Codex turns; no automatic retries. Local estimated cap USD 0.25, not a provider billing guarantee.\n" if live_requested else "\nNo live inference requested.\n")
    if args.live_only:
        summary = "SKIP: backend and renderer regressions (--live-only; not reverified)\n" + summary
    (out/"summary.txt").write_text(summary)
    archive=out.with_suffix(".zip")
    with zipfile.ZipFile(archive,"w",zipfile.ZIP_DEFLATED) as z:
        for file in out.iterdir(): z.write(file,file.name)
    print(summary+"Diagnostics: "+str(archive))
    return 0 if all(passed for _,passed in results) else 1

if __name__=="__main__":
    raise SystemExit(main())
