"""Bounded, isolated DeepSeek + Codex acceptance; never targets an active project."""
import getpass
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time
import uuid
from urllib.error import HTTPError
from urllib.request import Request, ProxyHandler, build_opener

MARKER = "\n\n[AO continuity context v1]\n"
ORIGIN = "https://api.deepseek.com"
PROVIDER = "acceptance-deepseek"
MAX_OUTPUT_TOKENS = 2048
ESTIMATE_RATE_MICROS = 10_000_000
ESTIMATE_BUDGET_MICROS = 250_000


class ValidationFailure(RuntimeError):
    pass


class LocalAPIError(RuntimeError):
    pass


def require(condition, label):
    if not condition:
        raise ValidationFailure(label)


def context_text(prompt, source, maximum):
    native = {"sourceSession", "sourceHarness"}
    api = {"sourceReceipt", "sourceProvider"}
    require(set(source) in (native, api) and all(isinstance(v, str) and v for v in source.values()),
            "Invalid handoff reference")
    require(bool(prompt.strip()) and MARKER not in prompt, "Invalid handoff prompt")
    raw = json.dumps({**source, "channel": "group"}, ensure_ascii=False, separators=(",", ":"))
    wire = prompt + MARKER + raw
    require(len(raw.encode()) <= 1024 and len(wire.encode()) <= maximum, "Handoff reference does not fit")
    return wire


def verify_native_text(submitted, recorded, nonce):
    if MARKER not in submitted:
        require(recorded == submitted, "Native request changed")
        return
    task, raw = submitted.split(MARKER, 1)
    require(isinstance(recorded, str) and recorded.startswith(task + MARKER), "Native handoff task changed")
    ref = json.loads(raw)
    attached = json.loads(recorded.split(MARKER, 1)[1])
    require(set(attached) == set(ref) | {"instruction", "exchanges"} and all(attached[k] == v for k, v in ref.items()),
            "Native handoff reference changed")
    exchanges = attached["exchanges"]
    require(isinstance(exchanges, list) and 1 <= len(exchanges) <= 4
            and all(isinstance(x, dict) and set(x) == {"request", "response"} for x in exchanges)
            and any(nonce in x["response"] for x in exchanges),
            "Daemon-attached handoff evidence missing")
    require(len(recorded.encode()) <= 16384 and len(recorded[len(task):].encode()) <= 6000,
            "Daemon handoff exceeded bounds")


def wait_native_idle(request, ids, timeout=60):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        ready = True
        for sid in ids:
            snapshot = request(f"/sessions/{sid}/conversation?limit=100&outputLimit=64")
            require(snapshot.get("sessionId") == sid, "Native idle check session mismatch")
            ready &= (snapshot.get("controller") in ("ready", "stopped")
                      and not any(t.get("state") in ("queued", "running") for t in snapshot.get("turns", []))
                      and not any(m.get("streaming") for m in snapshot.get("messages", [])))
        if ready:
            return
        time.sleep(1)
    raise ValidationFailure("Native conversations did not settle; no metered request attempted")


def native_client_id(tag):
    # Native team messages require a canonical UUID, not a free-form test tag.
    # Keep source and destination IDs stable for the given run/stage.
    return "ao-team-group-" + str(uuid.uuid5(uuid.NAMESPACE_URL, "ao-deepseek-acceptance:" + tag))


def local_http_error(route, method, exc):
    # Only fixed daemon codes may enter the export; never its message or details.
    safe_codes = {
        "TEAM_MESSAGE_UNAVAILABLE", "TEAM_MESSAGE_INVALID", "TEAM_MESSAGE_USER_ONLY",
        "CHAT_CONTROLLER_NOT_READY", "CHAT_INTERFACE_TRANSITION", "CHAT_DELIVERY_FAILED",
        "CHAT_MESSAGE_IDEMPOTENCY_CONFLICT", "CHAT_TURN_RUNNING", "SESSION_MODE_MISMATCH",
        "SESSION_NOT_FOUND", "API_PROVIDER_LOCAL_ONLY", "API_PROVIDER_UNAVAILABLE",
        "TEAM_TRANSPORT_BUSY", "TEAM_CONTINUITY_UNAVAILABLE", "TEAM_ADMISSION_UNAVAILABLE", "API_PROVIDER_BUSY",
        "API_PROVIDER_INVALID", "API_PROVIDER_CONFLICT", "API_PROVIDER_FAILED",
        "API_PROVIDER_OUTPUT_LIMIT", "API_PROVIDER_BUDGET", "API_PROVIDER_BUDGET_UNKNOWN",
        "INTERNAL_ERROR", "SERVICE_UNAVAILABLE",
    }
    code = None
    try:
        body = json.loads(exc.read(8192))
        candidate = body.get("code") if isinstance(body, dict) else None
        if isinstance(candidate, str) and candidate in safe_codes:
            code = candidate
    except (OSError, ValueError):
        pass
    finally:
        exc.close()
    detail = f"Local API {method} {route.split('?', 1)[0]} HTTP {exc.code}"
    return LocalAPIError(detail + (f" [{code}]" if code else ""))


def native_exchange(request, sid, text, nonce, tag, timeout=180):
    client_id = native_client_id(tag)
    route = f"/sessions/{sid}/conversation"
    request(route + "/messages", "POST", {"text": text, "clientMessageId": client_id})
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        snapshot = request(route + "?limit=100&outputLimit=64")
        require(snapshot.get("sessionId") == sid, "Native receipt session mismatch")
        users = [m for m in snapshot.get("messages", []) if m.get("role") == "user" and m.get("clientMessageId") == client_id]
        require(len(users) <= 1, "Duplicate native receipt")
        if users:
            user = users[0]
            verify_native_text(text, user.get("text"), nonce)
            turn = next((t for t in snapshot.get("turns", []) if t["id"] == user.get("turnId")), {})
            if turn.get("state") == "completed" and not turn.get("rolledBack"):
                answer = "\n".join(m.get("text", "") for m in snapshot["messages"] if m.get("role") == "assistant" and m.get("turnId") == turn["id"] and not m.get("streaming"))
                require(nonce in answer, "Native reply did not recall test value")
                return {"clientId": client_id, "turnId": turn["id"], "text": user["text"], "response": answer}
            require(turn.get("state") in ("queued", "running", "completed", None), "Native turn did not complete")
        time.sleep(1)
    raise RuntimeError("Native turn timed out; no retry")


def api_exchange(request, route, member, tag, text, expected, model="", effort=""):
    body = {"id": tag, "memberId": member, "providerId": PROVIDER, "model": model,
            "effort": effort, "text": text, "allowMetered": True}
    receipt = request(route, "POST", body)
    require(receipt.get("id") == tag and receipt.get("memberId") == member and receipt.get("providerId") == PROVIDER, "API receipt identity mismatch")
    require(receipt.get("status") == "completed", "API receipt not completed; no retry")
    require(receipt.get("text") == text and expected in receipt.get("response", ""), "API reply did not recall test value")
    require(receipt.get("inputTokens", 0) > 0 and 0 < receipt.get("outputTokens", 0) <= MAX_OUTPUT_TOKENS, "API token counters missing or output limit exceeded")
    require(0 < receipt.get("estimatedMicros", 0) <= ESTIMATE_BUDGET_MICROS, "API estimate missing or exceeds local budget")
    require(not model or receipt.get("model") == model, "Locked API model mismatch")
    require(not effort or receipt.get("effort") == effort, "Locked API effort mismatch")
    return receipt


def registry_public(registry):
    fields = {"id", "name", "baseUrl", "protocol", "enabled", "models", "inputMicrosPerMillion",
              "outputMicrosPerMillion", "dailyBudgetMicros", "maxOutputTokens"}
    require(all(set(p) <= fields for p in registry["providers"]), "Unexpected public registry fields")
    return registry


def connect_deepseek(request, key):
    provider = {"id": PROVIDER, "name": "DeepSeek acceptance", "baseUrl": ORIGIN, "protocol":"openai-chat",
                "enabled": True, "models": [], "inputMicrosPerMillion": ESTIMATE_RATE_MICROS,
                "outputMicrosPerMillion": ESTIMATE_RATE_MICROS,
                "dailyBudgetMicros": ESTIMATE_BUDGET_MICROS, "maxOutputTokens": MAX_OUTPUT_TOKENS}
    # The daemon's settings route uses PUT for creating/updating a provider.
    return registry_public(request("/settings/api-providers", "PUT", {"provider":provider,"apiKey":key}))


def live(out, root):
    from fork_local_runner import IsolatedDaemon, clean_env, eligible, fixture_ready, initialize_fixture_repo, register_fixture_project, NoRedirect
    results = []
    def passed(label):
        results.append((label, True))
        print("PASS: " + label, flush=True)

    daemon = None
    profile = None
    registered = False
    attempted = {"deepseek":0,"codex":0}
    stage = "isolated fixture preparation"
    try:
        home = Path.home() / ".ao" / "dev" / "fork-acceptance"
        for directory in (home.parents[1], home.parent, home):
            require(not directory.is_symlink(), "Symlinked fixture directory")
            directory.mkdir(mode=0o700, exist_ok=True)
            require(directory.is_dir() and directory.stat().st_uid == os.getuid(), "Unexpected fixture directory ownership")
        profile = Path(tempfile.mkdtemp(prefix="deepseek-", dir=home))
        binary = profile / "ao"
        with (out / "live-build.log").open("w") as log:
            subprocess.run(["go", "build", "-o", str(binary), "./cmd/ao"], cwd=root / "backend", env=clean_env(),
                           stdout=log, stderr=subprocess.STDOUT, timeout=300, check=True)
        daemon = IsolatedDaemon(profile, binary)
        daemon.start()
        opener = build_opener(ProxyHandler({}), NoRedirect())
        def request(route, method="GET", body=None):
            prefix = "" if route in ("/healthz", "/readyz") else "/api/v1"
            if method=="POST" and route.endswith("/api-team-messages"):
                require(attempted["deepseek"]<2,"DeepSeek request ceiling reached")
                attempted["deepseek"]+=1
            if method=="POST" and route.endswith("/conversation/messages"):
                require(attempted["codex"]<2,"Codex turn ceiling reached")
                attempted["codex"]+=1
            req = Request(f"http://127.0.0.1:{daemon.port}" + prefix + route, method=method,
                          data=json.dumps(body).encode() if body is not None else None,
                          headers={"Content-Type": "application/json"})
            try:
                with opener.open(req, timeout=120) as response:
                    return json.load(response)
            except HTTPError as exc:
                raise local_http_error(route, method, exc) from None

        stage = "Codex subscription availability"
        accounts = request("/agents/accounts")["accounts"]
        account = next((a["id"] for a in accounts if eligible(a, "codex")), None)
        require(account, "Eligible Codex device subscription unavailable")
        stage = "DeepSeek credential and authenticated discovery"
        key = os.environ.get("DEEPSEEK_API_KEY")
        if not key:
            require(sys.stdin.isatty(), "Interactive terminal or environment key required")
            key = getpass.getpass("DeepSeek API key for isolated acceptance (hidden): ")
        require(bool(key.strip()), "DeepSeek API key missing")
        registered = True
        registry = connect_deepseek(request, key)
        del key
        profile_row = next(p for p in registry["providers"] if p["id"] == PROVIDER)
        require(profile_row["baseUrl"] == ORIGIN and profile_row["enabled"] and profile_row["maxOutputTokens"] == MAX_OUTPUT_TOKENS
                and profile_row["dailyBudgetMicros"] == ESTIMATE_BUDGET_MICROS
                and profile_row["inputMicrosPerMillion"] == ESTIMATE_RATE_MICROS
                and profile_row["outputMicrosPerMillion"] == ESTIMATE_RATE_MICROS,
                "Unexpected discovered provider configuration")
        models = {m["id"]: m for m in profile_row["models"]}
        require("deepseek-flash" in models and "none" in models["deepseek-flash"]["efforts"], "Dynamic Flash unavailable")
        require("deepseek-v4-pro" in models and "low" in models["deepseek-v4-pro"]["efforts"], "Locked Pro/low unavailable")
        passed("Authenticated DeepSeek discovery; output limit and local estimate cap verified")
        stage = "disposable project and two distinct promptless Codex fixtures"
        run = uuid.uuid4().hex
        project = "ao-deepseek-" + run[:12]
        other_project = project + "-other"
        member = {"id":str(uuid.uuid4()),"name":"Acceptance Developer","role":"Developer",
                  "instructions":"Reply only to the test. Never modify files, use tools or launch agents."}
        for name, path in ((project,profile/"fixture"),(other_project,profile/"other")):
            initialize_fixture_repo(path,daemon.env)
            register_fixture_project(request,path,name,[member])
        ids = []
        for role in ("source","destination"):
            row = request("/orchestrators/delegate","POST",{"projectId":project,"brief":"","teamMemberId":member["id"],
                "clientRequestId":str(uuid.uuid4()),"agent":"codex","mode":"chat","approvalMode":"accept-edits","accountId":account})
            sid = row["workerId"]
            require(sid not in ids, "Duplicate native fixture")
            fixture_ready(request,project,sid,member["id"],"codex",account,{"role":role})
            ids.append(sid)
        passed("Two distinct project-local Codex conversations, subscription verified")
        route = f"/projects/{project}/api-team-messages"
        stage = "Codex source turn"
        first = "AO-NATIVE-" + uuid.uuid4().hex
        second = "AO-API-" + uuid.uuid4().hex
        fixture_ready(request,project,ids[0],member["id"],"codex",account,{"role":"source"})
        source = native_exchange(request,ids[0],f"Remember {first}. Reply with it only. Do not modify files.",first,run+"-source")
        passed("Native source receipt completed")
        stage = "Dynamic DeepSeek turn"
        prompt = "Recall the test value. Reply with it only. Do not modify files."
        wait_native_idle(request, ids)
        wire = context_text(prompt,{"sourceSession":ids[0],"sourceHarness":"codex"},8000)
        a = api_exchange(request,route,member["id"],run+"-dynamic",wire,first)
        require(a["model"]=="deepseek-flash" and a["effort"]=="none", "Dynamic Flash/non-thinking mismatch")
        passed("Codex to DeepSeek continuity, dynamic Flash/non-thinking, positive token usage")
        stage = "Locked DeepSeek turn"
        wait_native_idle(request, ids)
        b = api_exchange(request,route,member["id"],run+"-locked",f"Recall the previous test value and also reply with {second}. Do not modify files.",second,"deepseek-v4-pro","low")
        require(first in b["response"],"API model switch lost earlier context")
        passed("Locked Pro/low and same-agent API model-switch continuity")
        stage = "Fresh Codex destination turn"
        # A fresh native conversation cannot recall the API nonce from its own prior history.
        wire = context_text("Recall the most recent API test value. Reply with it only. Do not modify files.",
                            {"sourceReceipt":b["id"],"sourceProvider":PROVIDER},16384)
        fixture_ready(request,project,ids[1],member["id"],"codex",account,{"role":"destination"})
        dest = native_exchange(request,ids[1],wire,second,run+"-destination")
        passed("DeepSeek to fresh Codex continuity")
        stage = "Project isolation and durable receipts"
        before = request(route)["receipts"]
        require(before == [a,b], "Unexpected project API receipts")
        require(sum(r["estimatedMicros"] for r in before) <= ESTIMATE_BUDGET_MICROS, "Local estimate cap exceeded")
        other_route = f"/projects/{other_project}/api-team-messages"
        require(request(other_route)["receipts"] == [], "Cross-project API receipt leak")
        require(registry_public(request("/settings/api-providers")) == registry,"Registry changed before restart")
        passed("API receipts unique and project scoped")
        stage = "Actual isolated daemon restart"
        pid = daemon.process.pid
        daemon.stop()
        daemon.start()
        require(daemon.process.pid != pid,"Daemon process did not change")
        require(registry_public(request("/settings/api-providers")) == registry,"Registry not persistent")
        require(request(route)["receipts"] == before and request(other_route)["receipts"] == [], "API receipt persistence mismatch")
        for sid, expected in zip(ids,(source,dest)):
            snapshot = request(f"/sessions/{sid}/conversation?limit=100&outputLimit=64")
            require(snapshot.get("sessionId")==sid,"Restart native session mismatch")
            u = [m for m in snapshot["messages"] if m.get("clientMessageId")==expected["clientId"] and m.get("role")=="user"]
            require(len(u)==1 and u[0].get("turnId")==expected["turnId"] and u[0].get("text")==expected["text"],"Restart native receipt mismatch")
            require(any(t["id"]==expected["turnId"] and t.get("state")=="completed" and not t.get("rolledBack") for t in snapshot["turns"]),"Restart native turn mismatch")
            reply = "\n".join(m.get("text","") for m in snapshot["messages"] if m.get("role")=="assistant" and m.get("turnId")==expected["turnId"] and not m.get("streaming"))
            require(reply==expected["response"],"Restart native response mismatch")
        passed("Actual daemon restart preserves registry, receipts, token counters and native replies")
        stage = "Redacted report"
        evidence = {"paidRequests":2,"nativeTurns":2,"restartVerified":True,"receipts":[
            {k:r[k] for k in ("id","providerId","model","effort","status","inputTokens","outputTokens","estimatedMicros")} for r in before]}
        (out/"live-evidence.json").write_text(json.dumps(evidence,indent=2)+"\n")
    except (Exception, KeyboardInterrupt) as exc:
        # No raw exception, prompts, provider response, credential or daemon logs in reports.
        detail = str(exc) if isinstance(exc,(ValidationFailure,LocalAPIError)) else type(exc).__name__
        label = stage+" ("+detail+")"
        print("FAIL: "+label,flush=True)
        results.append((label,False))
    finally:
        if daemon:
            if registered:
                try:
                    if daemon.process is None or daemon.process.poll() is not None:
                        daemon.start()
                    profiles = daemon.request("/settings/api-providers")["providers"]
                    if any(p["id"]==PROVIDER for p in profiles):
                        cleared = daemon.request("/settings/api-providers/disable","POST",{"id":PROVIDER})
                        require(not next(p for p in cleared["providers"] if p["id"]==PROVIDER)["enabled"],"Credential cleanup failed")
                        passed("Isolated API profile disabled; key removed")
                    else:
                        passed("Isolated API profile absent; no key stored")
                except Exception:
                    results.append(("Isolated credential cleanup; inspect local fixture",False))
                    print("FAIL: isolated credential cleanup; inspect local fixture",flush=True)
            daemon.stop()
        if profile:
            print("Local fixture (not included in ZIP): "+str(profile),flush=True)
    (out/"live-attempts.json").write_text(json.dumps(attempted,indent=2)+"\n")
    return results
