#!/usr/bin/env python3
"""Targeted API-agent regression and opt-in isolated DeepSeek workflow acceptance."""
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

AUDIT_MARKER = "\n\nRepository execution (repository unchanged):\n```json\n"


def workflow_evidence(receipts):
    """Redacted evidence even on failure; never persist prompts, files, keys or model prose."""
    rows = []
    for i, receipt in enumerate(receipts[:16]):
        _, sep, tail = str(receipt.get("response", "")).rpartition(AUDIT_MARKER)
        try:
            value = json.loads(tail[:-4]) if sep and tail.endswith("\n```") else {}
            if not isinstance(value, dict):
                value = {}
        except (ValueError, TypeError):
            value = {}
        checks = value.get("checks")
        check = checks.get("git-diff-check") if isinstance(checks, dict) else None
        gate = value.get("reviewGate")
        row = {
            "stage": i + 1,
            "completed": receipt.get("status") == "completed",
            "auditPresent": bool(value),
            "gitDiffCheck": check if check in ("passed", "failed", "blocked") else "absent-or-invalid",
            "reviewGate": gate if gate in ("approved", "changes", "unverified") else "absent-or-invalid",
            "reviewReceiptMatchesPrevious": bool(i and value.get("reviewReceipt") and value.get("reviewReceipt") == receipts[i-1].get("id")),
            "baseReceiptMatchesInitial": bool(i and value.get("baseReceipt") and value.get("baseReceipt") == receipts[0].get("id")),
            "workspaceRecorded": bool(value.get("workspace")),
        }
        rows.append(row)
    return {"receiptCount": len(receipts), "stages": rows}


def live(root, out, results, workflow=False):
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
                    with opener.open(req, timeout=1500 if workflow else 400) as response:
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
                _, sep, tail=receipt["response"].rpartition(AUDIT_MARKER)
                require(bool(sep) and tail.endswith("\n```"),"Missing repository audit")
                value=json.loads(tail[:-4])
                require(1<=value["rounds"]<=4 and len(value.get("tools") or [])<=8,"Tool ceiling violated")
                return value
            if workflow:
                stage = "live isolated implementation, review, correction and retest"
                body={"id":uuid.uuid4().hex,"memberId":members[0]["id"],"providerId":PROVIDER,
                      "model":"deepseek-flash","effort":"none","allowMetered":True,
                      "text":"/repo "+json.dumps({"mode":"execute","files":["fixture.txt"],"checks":["git-diff-check"],
                      "reviewerId":members[1]["id"],"reviewerModel":"deepseek-flash","reviewerEffort":"none"})+"\n"+
                      "Disposable acceptance fixture: use read_file then write_file. Preserve the original line. On initial implementation deliberately append VERIFIED followed by exactly two spaces and a newline to exercise failing git diff --check. On a correction stage remove the two trailing spaces, preserving the VERIFIED line and original line. Finish after writing. Reviewer should flag actual failing checks and approve only the corrected content."}
                final=request(route,"POST",body)
                before=request(route)["receipts"]
                (out/"workflow-evidence.json").write_text(json.dumps(workflow_evidence(before),indent=2)+"\n")
                require(len(before)==4 and final==before[-1],"Expected four completed workflow stages")
                audits=[audit(r) for r in before]
                require([r["memberId"] for r in before]==[members[0]["id"],members[1]["id"],members[0]["id"],members[1]["id"]],"Unexpected participant order")
                require(audits[0]["checks"]["git-diff-check"]=="failed" and audits[2]["checks"]["git-diff-check"]=="passed","Actual check verdicts not failed then passed")
                require(audits[1].get("reviewReceipt")==before[0]["id"],"Initial review receipt link mismatch")
                require(audits[1].get("reviewGate")=="changes","Initial review gate did not require changes")
                require(audits[2].get("baseReceipt")==before[0]["id"],"Correction base receipt mismatch")
                require(audits[2].get("reviewReceipt")==before[1]["id"],"Correction independent review receipt mismatch")
                require(audits[3].get("reviewReceipt")==before[2]["id"],"Final review receipt link mismatch")
                require(audits[3].get("reviewGate")=="approved","Final reviewer did not approve the corrected implementation")
                passed("Independent review links and final approval")
                def verify_workspaces():
                    for i, content in [(0,nonce+"\nVERIFIED  \n"),(2,nonce+"\nVERIFIED\n")]:
                        workspace=(daemon.data/audits[i]["workspace"]).resolve()
                        require(workspace.is_relative_to((daemon.data/"api-worktrees").resolve()),"Unsafe workspace path")
                        require((workspace/"fixture.txt").read_text()==content,"Isolated workspace content mismatch")
                    require((repo/"fixture.txt").read_text()==nonce+"\n" and not subprocess.check_output(["git","status","--porcelain"],cwd=repo,env=daemon.env),"Original repository changed")
                verify_workspaces()
                passed("Actual isolated writes, failed check, independent review, correction and passing check")
                require(request(other_route)["receipts"]==[],"Cross-project receipt leakage")
                passed("Project and source Git isolation")
            else:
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
                audits=[ar,br]
            stage = "actual restart"
            pid=daemon.process.pid
            daemon.stop()
            daemon.start()
            require(daemon.process.pid!=pid and request(route)["receipts"]==before and request(other_route)["receipts"]==[],"Restart persistence mismatch")
            if workflow:
                verify_workspaces()
                require(request(route,"POST",body)==final and request(route)["receipts"]==before,"Idempotent replay after restart failed")
                passed("Restart preserves isolated workspace and workflow replay adds no receipts")
            passed("Restart preserves proposals, audit and usage")
            (out/"live-evidence.json").write_text(json.dumps({"requests":attempts,"maximumProviderCalls":16 if workflow else 8,
                "receipts":[{k:r[k] for k in ("id","status","model","effort","inputTokens","outputTokens")} for r in before],
                "rounds":[a["rounds"] for a in audits]},indent=2)+"\n")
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
            (out/"live-attempts.json").write_text(json.dumps({"agentRequests":attempts,"maximumProviderCalls":16 if workflow else 8})+"\n")

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--live",action="store_true")
    parser.add_argument("--allow-live",action="store_true",help="Explicitly authorize up to 16 paid DeepSeek completions in workflow mode; zero native turns")
    parser.add_argument("--workflow",action="store_true",help="Test isolated implementation, review, correction, retest and restart instead of legacy proposals")
    parser.add_argument("--review-retry",action="store_true",help="Only rerun affected repository review regressions; requires --workflow")
    args=parser.parse_args()
    if args.review_retry and not args.workflow: parser.error("--review-retry requires --workflow")
    if args.live != args.allow_live: parser.error("--live and --allow-live must be supplied together")
    root=Path(__file__).resolve().parent.parent
    out=Path.home()/"Downloads"/("ao-api-agent-"+datetime.datetime.now().strftime("%Y%m%d-%H%M%S")+"-"+uuid.uuid4().hex[:6])
    out.mkdir(mode=0o700,parents=True)
    results=[]
    with (out/"backend.log").open("w") as log:
        try:
            targets = ["./internal/service/apiproviders"] if args.review_retry else ["./internal/service/apiproviders","./internal/httpd/controllers"]
            pattern = "TestRepository(Workflow|ReviewGate|ExecutionProposal|WorkspaceWrites)" if args.review_retry else "Test(Repository|DirectDeepSeek|BudgetAndUncertainNoRetry|AnthropicProtocol|ProviderDefaults|ProviderContinuity|APIProviderRegistry)"
            run=subprocess.run(["go","test",*targets,"-run",pattern,"-count=1","-v"],
                               cwd=root/"backend",env=clean_env(),stdout=log,stderr=subprocess.STDOUT,timeout=300)
            results.append(("Targeted repository review regression" if args.review_retry else "Targeted API service and controller regression",run.returncode==0))
        except (OSError,subprocess.TimeoutExpired) as exc:
            print(type(exc).__name__,file=log)
            results.append(("Targeted API service and controller regression",False))
    if not args.review_retry:
        with (out/"renderer.log").open("w") as log:
            try:
                run=subprocess.run(["npm","test","--","src/renderer/lib/api-repository.test.ts"],cwd=root/"frontend",env=clean_env(),stdout=log,stderr=subprocess.STDOUT,timeout=180)
                results.append(("Targeted repository composer regression",run.returncode==0))
            except (OSError,subprocess.TimeoutExpired) as exc:
                print(type(exc).__name__,file=log)
                results.append(("Targeted repository composer regression",False))
    else:
        with (out/"diagnostics.log").open("w") as log:
            try:
                run=subprocess.run(["python3","-m","unittest","discover","-s","scripts","-p","test_fork_api_agent_diagnostics.py"],cwd=root,env=clean_env(),stdout=log,stderr=subprocess.STDOUT,timeout=30)
                results.append(("Redacted review diagnostics regression",run.returncode==0))
            except (OSError,subprocess.TimeoutExpired) as exc:
                print(type(exc).__name__,file=log)
                results.append(("Redacted review diagnostics regression",False))
    if args.live:
        if all(ok for _,ok in results): live(root,out,results,args.workflow)
        else: results.append(("Live acceptance withheld after regression failure",False))
    summary="\n".join(("PASS" if ok else "FAIL")+": "+label for label,ok in results)+"\n"
    if "SKIP: TestRepositorySandboxPython" in (out/"backend.log").read_text(): summary+="SKIP: OS sandbox Python check unavailable; no unsandboxed fallback.\n"
    if not args.live: summary+="SKIP: paid live acceptance not authorized (zero model turns).\n"
    (out/"summary.txt").write_text(summary)
    archive=out.with_suffix(".zip")
    with zipfile.ZipFile(archive,"w",zipfile.ZIP_DEFLATED) as z:
        for f in out.iterdir(): z.write(f,f.name)
    print(summary+"Diagnostics: "+str(archive))
    return 0 if all(ok for _,ok in results) else 1

if __name__=="__main__":
    raise SystemExit(main())
