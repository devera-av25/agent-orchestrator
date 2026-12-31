#!/usr/bin/env python3
"""Verify existing local team communication and scoped memory without model turns."""
import argparse
import hashlib
import uuid
import json
import re
import sys
from urllib.error import HTTPError
from urllib.parse import quote, urlencode
from urllib.request import Request, ProxyHandler, build_opener

BASE = "http://127.0.0.1:3579/api/v1"
MARKERS = {
    "shared": ("shared", "AO-SHARED-TEST-001"),
    "member": ("member", "AO-ARCHITECT-TEST-001"),
    "session": ("session-note", "AO-CONVERSATION-TEST-001"),
}
MESSAGES = {
    "GROUP-TEST-001": ("architect", "ao-team-group-"),
    "FORWARD-TEST-001": ("developer", "ao-team-group-"),
    "DM-TEST-001": ("reviewer", "ao-team-dm-"),
}
ROLES = ("architect", "developer", "reviewer")
OPENER = build_opener(ProxyHandler({}))


def call(route, method="GET", body=None):
    req = Request(
        BASE + route, method=method,
        data=json.dumps(body).encode() if body is not None else None,
        headers={"Content-Type": "application/json"},
    )
    try:
        with OPENER.open(req, timeout=30) as response:
            return json.load(response)
    except HTTPError as error:
        raise RuntimeError(f"{method} {route}: HTTP {error.code}") from error


def session_route(session, suffix):
    return "/sessions/" + quote(session, safe="") + suffix


def seed_memory(architect, request=call):
    pending = []
    for scope, (_, marker) in MARKERS.items():
        note = request(session_route(architect, "/memory/local"), "POST", {"scope": scope})
        if note["kind"] != "memory" or not note.get("rootId") or note["sessionId"] != architect:
            raise RuntimeError("Unexpected local memory resolution")
        params = {"path": note["path"], "rootId": note["rootId"]}
        file_route = session_route(architect, "/memory/file")
        original = request(file_route + "?" + urlencode(params))
        if not original["editable"] or original["contentTruncated"] or original["binary"]:
            raise RuntimeError(f"Cannot safely edit {scope} memory")
        if marker in original["content"].splitlines():
            continue
        content = original["content"] + "\n\n" + marker + "\n"
        if len(content.encode("utf-8")) > 4096:
            raise RuntimeError(f"{scope} note would exceed knowledge read limit")
        pending.append((file_route, {
            **params, "content": content,
            "expectedFileFingerprint": original["fileFingerprint"],
        }))
    for route, body in pending:
        request(route, "PUT", body)
    print("Memory test notes seeded (existing content preserved; no model turns).")


def message_checks(histories):
    for marker, (expected_role, prefix) in MESSAGES.items():
        matches = [
            (role, message) for role, snapshot in histories.items()
            for message in snapshot["messages"]
            if message["role"] == "user" and marker in message.get("text", "").split("\n\n[AO continuity context v1]\n", 1)[0]
        ]
        passed = False
        if len(matches) == 1:
            role, message = matches[0]
            turn_id = message.get("turnId")
            snapshot = histories[role]
            passed = (
                role == expected_role
                and (message.get("clientMessageId") or "").startswith(prefix)
                and bool(turn_id)
                and any(m["role"] == "assistant" and m.get("turnId") == turn_id
                        and m.get("text") and not m.get("streaming")
                        for m in snapshot["messages"])
                and any(t["id"] == turn_id and t["state"] in ("completed", "recovered")
                        for t in snapshot["turns"])
            )
        yield f"{marker}: {expected_role}, exactly one tagged completed turn", passed


def memory_checks(graphs):
    for role, graph in graphs.items():
        memories = [n for n in graph["nodes"] if n["kind"] == "memory"]
        for scope, (node_id, marker) in MARKERS.items():
            found = [n["id"] for n in memories if marker in n.get("text", "").splitlines()]
            expected = [node_id] if scope == "shared" or role == "architect" else []
            yield f"{role}: {scope} visibility", found == expected


def usage_checks(project, request=call):
    report = request("/usage/report?" + urlencode({"projectId": project, "days": 7, "offset": 0, "tz": "UTC"}))
    rows, sessions = report["rows"], report["sessions"]
    counts = ("inputTokens", "cacheReadTokens", "cacheWriteTokens", "outputTokens", "events", "pricedEvents", "costNanos")
    numeric = lambda item, keys: all(type(item.get(key)) is int and item[key] >= 0 for key in keys)
    valid_rows = all(numeric(row, counts) and row["pricedEvents"] <= row["events"] for row in rows)
    valid_sessions = all(numeric(row, ("tokens", "events", "pricedEvents", "costNanos")) and row["pricedEvents"] <= row["events"] for row in sessions)
    yield "Usage: seven-day report and nonnegative recorded counters", report["days"] == 7 and valid_rows and valid_sessions
    yield "Usage: project-scoped, unique session rows", all(row.get("projectId") == project and row.get("sessionId") for row in sessions) and len({row["sessionId"] for row in sessions}) == len(sessions)
    if valid_rows and valid_sessions:
        total = sum(row[key] for row in rows for key in counts[:4])
        print(f"Recorded project tokens (UTC window): {total}; recorded sessions: {len(sessions)}")
        if not rows:
            print("No recorded usage in this window; collection not yet proven.")
    else:
        print("Usage counters invalid; no totals calculated.")
    yield "Usage: recorded project and conversation totals reconcile", valid_rows and valid_sessions and sum(row[key] for row in rows for key in counts[:4]) == sum(row["tokens"] for row in sessions)


def routing_checks(ids, histories, request=call):
    for role, sid in ids.items():
        snapshot = histories[role]
        settings = snapshot.get("settings", {})
        ready = (snapshot.get("controller") == "ready"
                 and settings.get("approvalMode") == "accept-edits"
                 and not settings.get("fastMode") and not settings.get("planMode"))
        if not ready:
            print(f"{role}: controller {snapshot.get('controller')}; live model routing not exercised.")
            yield f"{role}: live native model and effort choices", None if snapshot.get("controller") == "stopped" else False
            continue
        try:
            catalog = request(session_route(sid, "/conversation/models"))
            models = catalog["models"]
            selected = catalog["selected"]
            keys = ("model", "reasoningEffort", "approvalMode", "autoCompactWindow")
            same = all((selected.get(k) or "") == (settings.get(k) or "") for k in keys)
            same = same and not selected.get("fastMode") and not selected.get("planMode")
            usable = [m for m in models if m.get("id") and m["id"] != "default"
                      and m.get("efforts") and all(isinstance(e, str) and e for e in m["efforts"])]
            current = settings.get("model")
            eligible = any(m["id"] == current if current and current != "default" else m.get("default") for m in usable)
            if usable:
                print(f"{role}: {len(usable)} advertised models with reasoning choices; current: {current or 'provider default'}")
            yield f"{role}: live native model and effort choices", bool(same and eligible)
        except (OSError, RuntimeError, ValueError, KeyError, TypeError) as error:
            print(f"{role}: catalog unavailable ({error})")
            yield f"{role}: live native model and effort choices", False


def workforce_checks(request):
    registry = request("/settings/workforce")
    members = registry["members"]
    ids = [item["id"] for item in members]
    names = [item["name"].strip().lower() for item in members if not item.get("archived")]
    yield "Workforce: reusable global identity registry", bool(registry["revision"] and members and len(ids) == len(set(ids)) and len(names) == len(set(names)))
    yield "Workforce: registry contains only identity definitions", all(set(member) <= {"id", "name", "role", "instructions", "archived", "model", "effort"} for member in members)
    yield "Workforce: stable read without mutation", registry == request("/settings/workforce")


def collaboration_checks(run, histories):
    turns = [next((t for t in histories[role]["turns"] if t["id"] == tid), None)
             for role, tid in zip(ROLES, run["turnIds"])]
    yield "Collaboration: explicit read-only parallel run", run.get("parallel") is True and not run.get("implement")
    yield "Collaboration: three distinct completed native turns", len(turns) == 3 and len(set(run["turnIds"])) == 3 and all(t and t["state"] == "completed" for t in turns)
    if len(turns) == 3 and all(t and t.get("startedAt") and t.get("completedAt") for t in turns):
        from datetime import datetime
        parse = lambda value: datetime.fromisoformat(value.replace("Z", "+00:00"))
        a, d, q = turns
        yield "Collaboration: independent participants overlapped", max(parse(a["startedAt"]), parse(d["startedAt"])) < min(parse(a["completedAt"]), parse(d["completedAt"]))
        yield "Collaboration: synthesis started after both finished", parse(q["startedAt"]) >= max(parse(a["completedAt"]), parse(d["completedAt"]))
    else:
        yield "Collaboration: independent participants overlapped", False
        yield "Collaboration: synthesis started after both finished", False
    queue = histories["developer"]
    markers = ["QUEUE-TEST-001", "QUEUE-TEST-002"]
    found = [[m for m in queue["messages"] if m["role"] == "user" and m["text"].startswith(marker + ":") and m.get("clientMessageId", "").startswith(("ao-team-group-", "ao-team-dm-"))] for marker in markers]
    pair = [next((t for t in queue["turns"] if t["id"] == matches[0]["turnId"]), None) if len(matches) == 1 else None for matches in found]
    yield "Queue: exactly one completed native turn per tagged request", all(t and t["state"] == "completed" for t in pair) and pair[0]["id"] != pair[1]["id"]
    if all(t and t.get("startedAt") and t.get("completedAt") for t in pair):
        from datetime import datetime
        parse = lambda value: datetime.fromisoformat(value.replace("Z", "+00:00"))
        yield "Queue: second requested before first completed and ran after it", parse(pair[1]["requestedAt"]) < parse(pair[0]["completedAt"]) <= parse(pair[1]["startedAt"])
    else:
        yield "Queue: second requested before first completed and ran after it", False


def mixed_workflow_checks(project, request=call):
    run = request("/projects/" + quote(project, safe="") + "/team-workflow")
    sessions = request("/sessions?" + urlencode({"project": project, "kind": "worker"}))["sessions"]
    by_id = {s["id"]: s for s in sessions}
    bound = [by_id.get(run.get(role), {}) for role in ROLES]
    yield "Mixed workflow: explicit sequential implementation and three distinct bound native identities", (
        run.get("implement") is True and not run.get("parallel") and
        all(s.get("mode") == "chat" and not s.get("isTerminated") and s.get("teamMemberId") for s in bound) and
        len({s.get("teamMemberId") for s in bound}) == 3)
    yield "Mixed workflow: Codex read-only stages and a distinct native Developer provider", (
        [s.get("harness") for s in bound][0::2] == ["codex", "codex"] and
        bound[1].get("harness") in ("claude-code", "agy"))
    ids = run.get("turnIds", [])
    completed = run.get("state") == "completed" and len(ids) == 3 and len(set(ids)) == 3
    yield "Mixed workflow: exactly three distinct completed receipts", completed
    if not completed or not all(s.get("id") for s in bound):
        yield "Mixed workflow: tagged native turns and ordered handoffs", False
        return
    turns = []
    for i, session in enumerate(bound):
        snapshot = request(session_route(session["id"], "/conversation?limit=100&outputLimit=64"))
        digest = hashlib.sha256(f"{run['id']}:{i}".encode()).digest()[:16]
        tag = ("ao-team-group-workflow-" if i == 1 else "ao-team-group-readonly-") + str(uuid.UUID(bytes=digest, version=4))
        matches = [m for m in snapshot["messages"] if m.get("role") == "user" and m.get("clientMessageId") == tag]
        turn = next((t for t in snapshot["turns"] if t["id"] == ids[i]), None)
        turns.append(turn if len(matches) == 1 and matches[0].get("turnId") == ids[i] and
                     turn and turn["state"] == "completed" and any(
                     m.get("role") == "assistant" and m.get("turnId") == ids[i] and m.get("text")
                     for m in snapshot["messages"]) else None)
    from datetime import datetime
    parse = lambda value: datetime.fromisoformat(value.replace("Z", "+00:00"))
    yield "Mixed workflow: tagged native turns and ordered handoffs", (
        all(t and t.get("startedAt") and t.get("completedAt") for t in turns) and
        all(parse(turns[i]["completedAt"]) <= parse(turns[i + 1]["startedAt"]) for i in range(2)))


def provider_inventory_checks(request=call):
    inventory = request("/agents")
    accounts = request("/agents/accounts?cached=true")["accounts"]
    installed = {a["id"] for a in inventory["installed"]}
    authorized = {a["id"] for a in inventory["authorized"]}
    print("Installed harnesses:", ", ".join(sorted(installed)) or "none")
    print("Authorized harnesses (advisory):", ", ".join(sorted(authorized)) or "none")
    print("Linked account providers:", ", ".join(sorted({a["provider"] for a in accounts})) or "none")
    yield "Provider inventory: authorized harnesses are installed", authorized.issubset(installed)
    yield "Provider inventory: distinct linked account IDs", len({a["id"] for a in accounts}) == len(accounts)


def new_project_checks(project, previous_project, request=call):
    run = request("/projects/" + quote(project, safe="") + "/team-workflow")
    sessions = request("/sessions?" + urlencode({"project": project, "kind": "worker"}))["sessions"]
    previous = request("/sessions?" + urlencode({"project": previous_project, "kind": "worker"}))["sessions"]
    registry = request("/settings/workforce")["members"]
    global_ids = {m["id"] for m in registry if not m.get("archived")}
    ids = [run.get(role) for role in ROLES]
    bound = [next((s for s in sessions if s["id"] == sid), {}) for sid in ids]
    yield "New project: three distinct project-local workforce conversations", (
        len(set(ids)) == 3 and all(s.get("projectId") == project and s.get("mode") == "chat" and
        s.get("teamMemberId") in global_ids and s.get("harness") == "codex" for s in bound) and
        len({s.get("teamMemberId") for s in bound}) == 3 and not set(ids).intersection(s["id"] for s in previous))
    turns = run.get("turnIds", [])
    yield "New project: marked completed read-only workflow", (
        run.get("state") == "completed" and not run.get("implement") and
        "NEW-PROJECT-TEST-001" in run.get("goal", "") and len(turns) == len(set(turns)) == 3)
    for i, role in enumerate(ROLES):
        if not bound[i] or len(turns) != 3 or not run.get("id"):
            yield f"New project: {role} exact native receipt and scoped roster", False
            continue
        sid = ids[i]
        snapshot = request(session_route(sid, "/conversation?limit=100&outputLimit=64"))
        graph = request(session_route(sid, "/team-knowledge"))
        tag = "ao-team-group-readonly-" + str(uuid.UUID(bytes=hashlib.sha256(f"{run['id']}:{i}".encode()).digest()[:16], version=4))
        messages = [m for m in snapshot["messages"] if m["role"] == "user"]
        roster = {s.get("teamMemberId") for s in bound}
        yield f"New project: {role} exact native receipt and scoped roster", (
            snapshot.get("sessionId") == sid and len(messages) == 1 and
            messages[0].get("clientMessageId") == tag and messages[0].get("turnId") == turns[i] and
            any(t["id"] == turns[i] and t["state"] == "completed" for t in snapshot["turns"]) and
            any(m["role"] == "assistant" and m.get("turnId") == turns[i] and m.get("text") for m in snapshot["messages"]) and
            roster.issubset({n["id"] for n in graph["nodes"] if n["kind"] == "agent"}) and
            not any(marker in n.get("text", "") for n in graph["nodes"] if n["kind"] == "memory" for _, marker in MARKERS.values()))


def unified_checks(project, request=call):
    run = request("/projects/" + quote(project, safe="") + "/team-workflow")
    ids = run.get("participants") or [run.get(role) for role in ROLES]
    receipts = run.get("turnIds", [])
    valid = (2 <= len(ids) <= 6 and len(set(ids)) == len(ids) and all(ids)
             and run.get("state") == "completed" and run.get("stage") == len(ids)
             and len(receipts) == len(ids) and len(set(receipts)) == len(ids))
    yield "Unified: completed bounded collaboration with unique native receipts", valid
    if not valid:
        return
    listed = request("/sessions?" + urlencode({"project": project, "kind": "worker"}))["sessions"]
    by_id = {s["id"]: s for s in listed}
    members = [by_id.get(sid, {}) for sid in ids]
    yield "Unified: distinct project-local identities", (
        all(m.get("projectId") == project and m.get("mode") == "chat" and m.get("teamMemberId") for m in members)
        and len({m.get("teamMemberId") for m in members}) == len(ids))
    turns = []
    for i, sid in enumerate(ids):
        snapshot = request(session_route(sid, "/conversation?limit=100&outputLimit=64"))
        readonly = not run.get("implement") or i != 1
        prefix = "ao-team-group-readonly-" if readonly else "ao-team-group-workflow-"
        tag = prefix + str(uuid.UUID(bytes=hashlib.sha256(f"{run['id']}:{i}".encode()).digest()[:16], version=4))
        users = [m for m in snapshot["messages"] if m["role"] == "user" and m.get("clientMessageId") == tag]
        turn = next((t for t in snapshot["turns"] if t["id"] == receipts[i]), None)
        turns.append(turn)
        yield f"Unified: participant {i+1} exact group receipt and completed response", (
            snapshot.get("sessionId") == sid and len(users) == 1 and users[0].get("turnId") == receipts[i]
            and turn is not None and turn.get("state") == "completed"
            and any(m["role"] == "assistant" and m.get("turnId") == receipts[i] and m.get("text") and not m.get("streaming") for m in snapshot["messages"])
            and (not readonly or members[i].get("harness") == "codex"))
    from datetime import datetime
    def parse(value):
        return datetime.fromisoformat(value.replace("Z", "+00:00"))
    if all(t and t.get("startedAt") and t.get("completedAt") for t in turns):
        if run.get("parallel"):
            yield "Unified: final synthesis follows all independent participants", (
                not run.get("implement") and parse(turns[-1]["startedAt"]) >= max(parse(t["completedAt"]) for t in turns[:-1]))
        else:
            yield "Unified: sequential stages respect dependencies", all(
                parse(b["startedAt"]) >= parse(a["completedAt"]) for a, b in zip(turns, turns[1:]))
    else:
        yield "Unified: stage timing available", False


def print_checks(checks):
    checks = list(checks)
    for name, passed in checks:
        print(f"{'SKIP' if passed is None else 'PASS' if passed else 'FAIL'}: {name}")
    total = sum(bool(passed) for _, passed in checks)
    skipped = sum(passed is None for _, passed in checks)
    print(f"Result: {total}/{len(checks)-skipped} executed checks passed; {skipped} skipped; no model turns.")
    return total == len(checks)-skipped


def verify(project, seed=False, request=call, usage=False, routing=False, workforce=False, collaboration=False, provider_inventory=False, new_project=None):
    run = request("/projects/" + quote(project, safe="") + "/team-workflow")
    if run["state"] != "completed" or len(run["turnIds"]) != 3:
        raise RuntimeError("Existing completed three-turn workflow required; do not rerun it just for this test")
    ids = {role: run[role] for role in ROLES}
    listed = request("/sessions?" + urlencode({"project": project, "kind": "worker"}))["sessions"]
    sessions = {s["id"]: s for s in listed}
    bound = [sessions.get(s) for s in ids.values()]
    if any(s is None or s.get("harness") != "codex" or s.get("mode") != "chat"
           or not s.get("teamMemberId") or s.get("isTerminated") for s in bound):
        raise RuntimeError("Existing active team conversations not found in this project")
    if len({s["teamMemberId"] for s in bound}) != 3 or len(set(ids.values())) != 3:
        raise RuntimeError("Three distinct bound identities required")
    if seed:
        seed_memory(ids["architect"], request)
    histories = {
        role: request(session_route(sid, "/conversation?limit=100&outputLimit=64"))
        for role, sid in ids.items()
    }
    if any(history["sessionId"] != ids[role] for role, history in histories.items()):
        raise RuntimeError("Conversation response identity mismatch")
    graphs = {role: request(session_route(sid, "/team-knowledge")) for role, sid in ids.items()}
    roster = {s["teamMemberId"] for s in bound}
    checks = [("Existing distinct bound native conversations", True), ("Completed workflow (three turns)", True)]
    for role, graph in graphs.items():
        nodes = graph["nodes"]
        edges = graph["edges"]
        checks.append((f"{role}: roster and own conversation",
                       roster.issubset({n["id"] for n in nodes if n["kind"] == "agent"})
                       and any(n["kind"] == "session" and n["label"] == ids[role] for n in nodes)
                       and any(e["from"] == sessions[ids[role]]["teamMemberId"] and e["to"] == "session"
                               and e["relation"] == "owns_conversation" for e in edges)))
    checks += list(message_checks(histories)) + list(memory_checks(graphs))
    if usage:
        checks += list(usage_checks(project, request))
    if routing:
        checks += list(routing_checks(ids, histories, request))
    if workforce:
        checks += list(workforce_checks(request))
    if collaboration:
        checks += list(collaboration_checks(run, histories))
    if provider_inventory:
        checks += list(provider_inventory_checks(request))
    if new_project:
        checks += list(new_project_checks(new_project, project, request))
    return print_checks(checks)


def execution_checks(project, expected_model, expected_effort, expected_provider, request=call):
    """Validate real completed turns, never send or resume anything."""
    sessions = request("/sessions?" + urlencode({"project": project, "kind": "worker"}))["sessions"]
    markers = ("EXEC-DYNAMIC-SIMPLE-001", "EXEC-DYNAMIC-COMPLEX-001", "EXEC-LOCKED-001")
    found = {marker: [] for marker in markers}
    for session in sessions:
        if not session.get("teamMemberId") or session.get("projectId") != project:
            continue
        history = request(session_route(session["id"], "/conversation?limit=100&outputLimit=64"))
        turns = {t["id"]: t for t in history.get("turns", [])}
        for message in history.get("messages", []):
            if message.get("role") != "user" or not message.get("clientMessageId", "").startswith(("ao-team-group-", "ao-team-dm-")):
                continue
            for marker in markers:
                if message.get("text", "").startswith(marker + ":"):
                    found[marker].append((session, turns.get(message.get("turnId"), {})))
    for marker, rows in found.items():
        ok = len(rows) == 1 and rows[0][1].get("state") == "completed"
        yield f"Execution: {marker} unique completed native receipt", ok
        if ok:
            session, turn = rows[0]
            print(f"{marker}: {session['id']} / {session.get('harness')} / {turn.get('model')} / {turn.get('reasoningEffort')}")
    pair = [found[m][0] for m in markers[:2] if len(found[m]) == 1]
    yield "Execution: same logical agent for dynamic requests", len(pair) == 2 and pair[0][0]["teamMemberId"] == pair[1][0]["teamMemberId"]
    yield "Execution: dynamic routes recorded", len(pair) == 2 and all(t.get("model") and t.get("state") == "completed" for _, t in pair)
    locked = found[markers[2]]
    yield "Execution: locked provider, model and reasoning exactly recorded", (
        len(locked) == 1 and locked[0][0].get("harness") == expected_provider
        and locked[0][1].get("model") == expected_model
        and (locked[0][1].get("reasoningEffort") or "") == expected_effort
        and locked[0][1].get("state") == "completed")



def continuity_checks(project, request=call, run="001", switches=False):
    marker = "\n\n[AO continuity context v1]\n"
    source_tag = "CONTINUITY-SOURCE-" + run
    handoff_tag = "CONTINUITY-HANDOFF-" + run
    model_tag, effort_tag = "MODEL-SWITCH-" + run, "REASONING-SWITCH-" + run
    found = {source_tag: [], handoff_tag: []}
    if switches:
        found.update({model_tag: [], effort_tag: []})
    sessions = request("/sessions?" + urlencode({"project": project, "kind": "worker"}))["sessions"]
    for session in sessions:
        if session.get("projectId") != project or not session.get("teamMemberId"):
            continue
        history = request(session_route(session["id"], "/conversation?limit=100&outputLimit=64"))
        turns = {turn["id"]: turn for turn in history.get("turns", [])}
        for message in history.get("messages", []):
            if message.get("role") != "user" or not (message.get("clientMessageId") or "").startswith("ao-team-group-"):
                continue
            body = message.get("text", "")
            for tag in found:
                if body.startswith(tag + ":"):
                    turn = turns.get(message.get("turnId"), {})
                    completed = turn.get("state") == "completed" and not turn.get("rolledBack") and any(
                        m.get("role") == "assistant" and m.get("turnId") == turn.get("id")
                        and m.get("text") and not m.get("streaming") for m in history["messages"])
                    found[tag].append((session, body, completed, "\n".join(m.get("text", "") for m in history["messages"] if m.get("role") == "assistant" and m.get("turnId") == turn.get("id") and not m.get("streaming")), turn))
    for tag, rows in found.items():
        yield f"Continuity: {tag} unique completed group receipt", len(rows) == 1 and rows[0][2]
    a, b = found[source_tag], found[handoff_tag]
    if switches:
        def switched(first, second, field, fixed):
            if len(first) != 1 or len(second) != 1:
                return False
            s1, _, done1, _, t1 = first[0]
            s2, _, done2, _, t2 = second[0]
            return (done1 and done2 and s1["id"] == s2["id"]
                    and s1["teamMemberId"] == s2["teamMemberId"]
                    and s1["harness"] == s2["harness"]
                    and bool(t1.get(field)) and bool(t2.get(field))
                    and t1[field] != t2[field] and bool(t1.get(fixed))
                    and t1[fixed] == t2.get(fixed))
        yield "Continuity: same-session model switch with reasoning fixed", switched(a, found[model_tag], "model", "reasoningEffort")
        yield "Continuity: same-session reasoning switch with model fixed", switched(found[model_tag], found[effort_tag], "reasoningEffort", "model")
    if len(a) != 1 or len(b) != 1:
        yield "Continuity: same agent, distinct providers and bounded source context", False
        yield "Continuity: destination recalls the source test value", False
        return
    source, source_body, _, source_reply, _ = a[0]
    destination, body, _, destination_reply, _ = b[0]
    try:
        context = json.loads(body.split(marker, 1)[1])
        valid = (source["teamMemberId"] == destination["teamMemberId"]
                 and source["id"] != destination["id"]
                 and source["harness"] != destination["harness"]
                 and context["sourceSession"] == source["id"]
                 and context.get("sourceHarness") == source["harness"]
                 and context["channel"] == "group"
                 and 1 <= len(context["exchanges"]) <= 4
                 and any(e["request"].startswith(source_tag + ":") for e in context["exchanges"])
                 and len((marker + body.split(marker, 1)[1]).encode("utf-8")) <= 6000
                 and len(body.encode("utf-8")) <= 16384)
    except (IndexError, KeyError, TypeError, ValueError):
        valid = False
    yield "Continuity: same agent, distinct providers and bounded source context", valid
    nonce = "AO-CONTINUITY-BLUE-62" if run == "001" else "AO-CONTINUITY-BLUE-62-" + run
    yield "Continuity: destination recalls the source test value", nonce in source_body and nonce in source_reply and nonce not in body.split(marker, 1)[0] and nonce in destination_reply


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("project", nargs="?", help="Existing project ID for read-only verification, e.g. autoshorts")
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument("--quick", action="store_true", help="Focused offline regression (no model turns)")
    modes.add_argument("--live", action="store_true", help="Isolated live acceptance; requires --allow-live")
    modes.add_argument("--full", action="store_true", help="Full regression; live only with --allow-live")
    modes.add_argument("--collect-existing", action="store_true", help="Bundle existing browser diagnostics without running tests")
    modes.add_argument("--recheck-browser", action="store_true", help="Rerun only previously failed renderer browser tests")
    modes.add_argument("--recheck-restart", metavar="RUN", help="Recheck persistence using an existing isolated live acceptance run (no model turns)")
    parser.add_argument("--browser-failures-from", help="Prior Playwright .last-run.json (default: frontend/test-results/.last-run.json)")
    parser.add_argument("--report-dir", help="Report parent directory (default: ~/Downloads)")
    parser.add_argument("--allow-live", action="store_true", help="Authorize up to six test messages via verified device subscriptions")
    parser.add_argument("--seed-memory", action="store_true",
                        help="Append harmless test markers to the Architect's three local notes")
    parser.add_argument("--usage", action="store_true", help="Also verify the upstream local project usage report (no model turns)")
    parser.add_argument("--routing", action="store_true", help="Also read live model catalogs for the three ready recipients (no model turns or setting changes)")
    parser.add_argument("--workforce", action="store_true", help="Also verify the global workforce registry without mutation")
    parser.add_argument("--collaboration", action="store_true", help="Verify a completed parallel run and two queued marker turns (no model turns)")
    parser.add_argument("--provider-inventory", action="store_true", help="Include read-only installed/authenticated provider inventory checks")
    parser.add_argument("--mixed-workflow", action="store_true", help="Standalone check of a completed mixed-provider implementation workflow")
    parser.add_argument("--unified", action="store_true", help="Verify the current project’s latest bounded collaboration without historical fixtures")
    parser.add_argument("--new-project", help="Also verify a fresh project with a completed NEW-PROJECT-TEST-001 read-only workflow")
    parser.add_argument("--execution-routing", action="store_true", help="Verify three tagged native execution receipts; use with --unified")
    parser.add_argument("--continuity", action="store_true", help="Verify two completed cross-provider continuity receipts (no model turns); use with --unified")
    parser.add_argument("--switches", action="store_true", help="Also verify independent tagged model and reasoning changes within the source session")
    parser.add_argument("--continuity-run", default="001", help="Unique marker suffix for a fresh continuity run (e.g. 002)")
    parser.add_argument("--locked-model")
    parser.add_argument("--locked-effort")
    parser.add_argument("--locked-harness", choices=("codex", "claude-code", "agy"))
    args = parser.parse_args()
    if args.browser_failures_from and not args.recheck_browser:
        parser.error("--browser-failures-from requires --recheck-browser")
    if args.quick or args.live or args.full or args.collect_existing or args.recheck_browser or args.recheck_restart:
        if args.project or args.seed_memory or args.usage or args.routing or args.workforce or args.collaboration or args.provider_inventory or args.mixed_workflow or args.unified or args.new_project or args.execution_routing or args.continuity or args.switches or args.locked_model or args.locked_effort or args.locked_harness or args.continuity_run != "001":
            parser.error("Automated modes do not accept existing-project verification options")
        if (args.quick or args.collect_existing or args.recheck_browser or args.recheck_restart) and args.allow_live:
            parser.error("Offline modes never run model turns")
        from fork_local_runner import automated
        return automated("recheck-restart" if args.recheck_restart else "recheck-browser" if args.recheck_browser else "collect-existing" if args.collect_existing else "quick" if args.quick else "live" if args.live else "full",
                         args.allow_live, globals(), args.report_dir, args.browser_failures_from, args.recheck_restart)
    if args.report_dir:
        parser.error("--report-dir is for automated or collection modes")
    if not args.project or args.allow_live:
        parser.error("Select an automated mode or specify an existing project ID")
    if not re.fullmatch(r"[A-Z0-9]{1,16}", args.continuity_run):
        parser.error("--continuity-run must contain 1–16 uppercase letters or digits")
    if args.switches and not args.continuity:
        parser.error("--switches requires --continuity")
    if args.continuity and not args.unified:
        parser.error("--continuity requires --unified")
    if args.execution_routing and (not args.unified or not args.locked_model or args.locked_effort is None or not args.locked_harness):
        parser.error("--execution-routing requires --unified, --locked-model, --locked-effort and --locked-harness")
    try:
        if args.unified:
            checks = list(unified_checks(args.project))
            if args.usage:
                checks += list(usage_checks(args.project))
            if args.workforce:
                checks += list(workforce_checks(call))
            if args.provider_inventory:
                checks += list(provider_inventory_checks(call))
            if args.continuity:
                checks += list(continuity_checks(args.project, run=args.continuity_run, switches=args.switches))
            if args.execution_routing:
                checks += list(execution_checks(args.project, args.locked_model, args.locked_effort, args.locked_harness))
            return 0 if print_checks(checks) else 1
        if args.mixed_workflow:
            return 0 if print_checks(mixed_workflow_checks(args.project)) else 1
        return 0 if verify(args.project, args.seed_memory, usage=args.usage, routing=args.routing, workforce=args.workforce, collaboration=args.collaboration, provider_inventory=args.provider_inventory, new_project=args.new_project) else 1
    except (OSError, KeyError, ValueError, RuntimeError, TypeError) as error:
        print("Acceptance stopped:", error, file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())

