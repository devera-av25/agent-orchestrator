#!/usr/bin/env python3
"""Milestone 6.9 targeted offline regression and opt-in isolated DeepSeek tool execution."""
import argparse
import datetime
import getpass
import json
import os
from pathlib import Path
import subprocess
import tempfile
import uuid
import zipfile
from urllib.error import HTTPError
from urllib.request import Request, ProxyHandler, build_opener

from fork_deepseek_live import connect_deepseek, PROVIDER, require, local_http_error, ValidationFailure, LocalAPIError
from fork_local_runner import IsolatedDaemon, clean_env, initialize_fixture_repo, register_fixture_project, NoRedirect

def live(root, out, results):
    stage = "build isolated daemon"
    attempts = 0
    with tempfile.TemporaryDirectory(prefix="ao-api-agent-") as directory:
        profile = Path(directory).resolve()
        daemon = None
        registered = False
        def passed(label):
            results.append((label, True))
            print("PASS: " + label, flush=True)
        try:
            binary = profile / "ao"
            with (out / "live-build.log").open("w") as log:
                subprocess.run(["go", "build", "-o", str(binary), "./cmd/ao"], cwd=root / "backend",
                               env=clean_env(), stdout=log, stderr=subprocess.STDOUT, check=True, timeout=300)
            daemon = IsolatedDaemon(profile, binary)
            daemon.start()
            opener = build_opener(ProxyHandler({}), NoRedirect())
            def request(route, method="GET", body=None):
                nonlocal attempts
                if method == "POST" and route.endswith("/api-team-messages"):
                    require(attempts < 2, "Agent request ceiling reached")
                    attempts += 1
                req = Request(f"http://127.0.0.1:{daemon.port}/api/v1"+route, method=method,
                              data=json.dumps(body).encode() if body is not None else None,
                              headers={"Content-Type":"application/json"})
                try:
                    with opener.open(req, timeout=400) as response:
                        return json.load(response)
                except HTTPError as exc:
                    raise local_http_error(route, method, exc) from None
            stage = "authenticated DeepSeek discovery"
            key = os.environ.get("DEEPSEEK_API_KEY") or getpass.getpass("DeepSeek API key (hidden): ")
            require(bool(key.strip()), "Missing key")
            registered = True
            registry = connect_deepseek(request,key)
            del key
            p = next(p for p in registry["providers"] if p["id"] == PROVIDER)
            require(any(m["id"]=="deepseek-flash" and "none" in m["efforts"] for m in p["models"]), "Flash unavailable")
            passed("Authenticated model discovery")
            stage = "disposable Git snapshot"
            project = "ao-agent-"+uuid.uuid4().hex[:12]
            other = project+"-other"
            members = [{"id":str(uuid.uuid4()),"name":name,"role":role,
                        "instructions":"Use only approved repository tools; do not modify the real repository."}
                       for name,role in [("Acceptance Developer","Developer"),("Acceptance Reviewer","QA")]]
            nonce = "AO-TOOL-"+uuid.uuid4().hex
            repo = profile/"fixture"
            for name, path in ((project, repo),(other,profile/"other")):
                initialize_fixture_repo(path,daemon.env)
                (path/"fixture.txt").write_text(nonce+"\n")
                for args in (["add","fixture.txt"],["-c","user.name=AO Acceptance","-c","user.email=acceptance@example.invalid","commit","-qm","tool fixture"]):
                    subprocess.run(["git",*args],cwd=path,env=daemon.env,check=True,capture_output=True)
                register_fixture_project(request,path,name,members)
            route=f"/projects/{project}/api-team-messages"
            other_route=f"/projects/{other}/api-team-messages"
            def exchange(member, grant, task):
                return request(route,"POST",{"id":uuid.uuid4().hex,"memberId":member["id"],"providerId":PROVIDER,
                    "model":"deepseek-flash","effort":"none","text":"/repo "+json.dumps(grant)+"\n"+task,"allowMetered":True})
            def audit(receipt):
                require(receipt.get("status")=="completed","Agent not completed; no retry")
                require(receipt["inputTokens"]>0 and receipt["outputTokens"]>0,"Missing aggregate usage")
                marker="\n\nRepository execution (repository unchanged):\n```json\n"
                _, sep, tail=receipt["response"].rpartition(marker)
                require(bool(sep) and tail.endswith("\n```"),"Missing repository audit")
                value=json.loads(tail[:-4])
                require(1<=value["rounds"]<=4 and len(value["tools"])<=8,"Tool ceiling violated")
                return value
            stage = "live read and edit proposal"
            a=exchange(members[0],{"mode":"edit","files":["fixture.txt"]},
                       "Use read_file to obtain the exact value. Then use propose_file to append a line VERIFIED without deleting the original. Finish after the tool succeeds.")
            ar=audit(a)
            require("read_file fixture.txt" in ar["tools"] and "propose_file fixture.txt" in ar["tools"],"Required tools missing")
            require(ar["proposals"].get("fixture.txt")==nonce+"\nVERIFIED\n","Proposal mismatch")
            passed("DeepSeek autonomous read and isolated edit proposal")
            stage = "explicit same-project independent review"
            b=exchange(members[1],{"mode":"read","files":["fixture.txt"],"reviewReceipt":a["id"]},
                       "Use read_file to compare the committed value with the explicitly shared proposal. Report the exact original value and whether VERIFIED was proposed. Do not propose edits.")
            br=audit(b)
            require(br.get("reviewReceipt")==a["id"] and "read_file fixture.txt" in br["tools"] and not br["proposals"] and nonce in b["response"],"Review evidence mismatch")
            passed("Permission-controlled cross-agent review")
            stage = "repository and project isolation"
            require((repo/"fixture.txt").read_text()==nonce+"\n","Repository changed")
            status=subprocess.check_output(["git","status","--porcelain"],cwd=repo,env=daemon.env)
            require(not status,"Working tree changed")
            before=request(route)["receipts"]
            require(before==[a,b] and request(other_route)["receipts"]==[],"Receipt isolation or uniqueness failed")
            passed("Project isolation, unchanged Git worktree and unique receipts")
            stage = "actual restart"
            pid=daemon.process.pid
            daemon.stop()
            daemon.start()
            require(daemon.process.pid!=pid and request(route)["receipts"]==before and request(other_route)["receipts"]==[],"Restart persistence mismatch")
            passed("Restart preserves proposals, audit and usage")
            (out/"live-evidence.json").write_text(json.dumps({"requests":attempts,"maximumProviderCalls":8,
                "receipts":[{k:r[k] for k in ("id","status","model","effort","inputTokens","outputTokens")} for r in before],
                "rounds":[ar["rounds"],br["rounds"]]},indent=2)+"\n")
        except (Exception,KeyboardInterrupt) as exc:
            detail=str(exc) if isinstance(exc,(ValidationFailure,LocalAPIError)) else type(exc).__name__
            results.append((stage+" ("+detail+")",False))
            print("FAIL: "+stage+" ("+detail+")",flush=True)
        finally:
            if daemon:
                if registered:
                    try:
                        if daemon.process is None or daemon.process.poll() is not None: daemon.start()
                        profiles=daemon.request("/settings/api-providers")["providers"]
                        if any(p["id"]==PROVIDER for p in profiles):
                            cleared=daemon.request("/settings/api-providers/disable","POST",{"id":PROVIDER})
                            require(not next(p for p in cleared["providers"] if p["id"]==PROVIDER)["enabled"],"Credential cleanup failed")
                        passed("Isolated credential removed")
                    except Exception:
                        results.append(("Isolated credential cleanup",False))
                daemon.stop()
            (out/"live-attempts.json").write_text(json.dumps({"agentRequests":attempts,"maximumProviderCalls":8})+"\n")

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--live",action="store_true")
    parser.add_argument("--allow-live",action="store_true",help="Explicitly authorize up to eight paid DeepSeek completions (two agent runs), zero native turns")
    args=parser.parse_args()
    if args.live != args.allow_live: parser.error("--live and --allow-live must be supplied together")
    root=Path(__file__).resolve().parent.parent
    out=Path.home()/"Downloads"/("ao-api-agent-"+datetime.datetime.now().strftime("%Y%m%d-%H%M%S")+"-"+uuid.uuid4().hex[:6])
    out.mkdir(mode=0o700,parents=True)
    results=[]
    with (out/"backend.log").open("w") as log:
        try:
            run=subprocess.run(["go","test","./internal/service/apiproviders","./internal/httpd/controllers","-run",
                                "Test(Repository|DirectDeepSeek|BudgetAndUncertainNoRetry|AnthropicProtocol|ProviderDefaults|ProviderContinuity|APIProviderRegistry)","-count=1","-v"],
                               cwd=root/"backend",env=clean_env(),stdout=log,stderr=subprocess.STDOUT,timeout=300)
            results.append(("Targeted API service and controller regression",run.returncode==0))
        except (OSError,subprocess.TimeoutExpired) as exc:
            print(type(exc).__name__,file=log)
            results.append(("Targeted API service and controller regression",False))
    if args.live:
        if all(ok for _,ok in results): live(root,out,results)
        else: results.append(("Live acceptance withheld after regression failure",False))
    summary="\n".join(("PASS" if ok else "FAIL")+": "+label for label,ok in results)+"\n"
    if not args.live: summary+="SKIP: paid live acceptance not authorized (zero model turns).\n"
    (out/"summary.txt").write_text(summary)
    archive=out.with_suffix(".zip")
    with zipfile.ZipFile(archive,"w",zipfile.ZIP_DEFLATED) as z:
        for f in out.iterdir(): z.write(f,f.name)
    print(summary+"Diagnostics: "+str(archive))
    return 0 if all(ok for _,ok in results) else 1

if __name__=="__main__":
    raise SystemExit(main())
