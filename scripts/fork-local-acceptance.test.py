import importlib.util
import io
import unittest
from contextlib import redirect_stdout
from pathlib import Path

spec = importlib.util.spec_from_file_location("acceptance", Path(__file__).with_name("fork-local-acceptance.py"))
acceptance = importlib.util.module_from_spec(spec)
spec.loader.exec_module(acceptance)


class AcceptanceTest(unittest.TestCase):
    def make_fixture(self):
        ids = dict(zip(acceptance.ROLES, ("a", "d", "q")))
        sessions = [
            {"id": sid, "teamMemberId": role, "harness": "codex", "mode": "chat"}
            for role, sid in ids.items()
        ]
        notes = {scope: "Original note\n" for scope in acceptance.MARKERS}
        calls = []

        def request(route, method="GET", body=None):
            calls.append((route, method, body))
            if route.startswith("/projects/"):
                return {**ids, "state": "completed", "turnIds": ["1", "2", "3"]}
            if route.startswith("/sessions?"):
                return {"sessions": sessions}
            _, _, sid, suffix = route.split("/", 3)
            role = next(role for role, value in ids.items() if value == sid)
            if suffix == "memory/local":
                return {"kind": "memory", "rootId": body["scope"], "path": "MEMORY.md", "sessionId": sid}
            if suffix.startswith("memory/file"):
                from urllib.parse import parse_qs, urlsplit
                if method == "PUT":
                    assert body["expectedFileFingerprint"] == "fingerprint"
                    notes[body["rootId"]] = body["content"]
                    return {}
                scope = parse_qs(urlsplit(route).query)["rootId"][0]
                return {"editable": True, "contentTruncated": False, "binary": False,
                        "content": notes[scope], "fileFingerprint": "fingerprint"}
            if suffix == "team-knowledge":
                nodes = [{"id": r, "kind": "agent"} for r in ids]
                nodes.append({"id": "session", "kind": "session", "label": sid})
                nodes.extend({"id": node_id, "kind": "memory", "text": notes[scope]}
                             for scope, (node_id, _) in acceptance.MARKERS.items()
                             if scope == "shared" or role == "architect")
                return {"nodes": nodes, "edges": [{"from": role, "to": "session", "relation": "owns_conversation"}]}
            marker, (_, prefix) = next((m, v) for m, v in acceptance.MESSAGES.items() if v[0] == role)
            return {"sessionId": sid, "turns": [{"id": "turn", "state": "completed"}],
                    "messages": [{"role": "user", "text": marker, "turnId": "turn", "clientMessageId": prefix + "id"},
                                 {"role": "assistant", "text": "reply", "turnId": "turn"}]}
        return request, notes, calls

    def test_seed_and_verify_are_idempotent_and_verify_is_read_only(self):
        request, notes, calls = self.make_fixture()
        with redirect_stdout(io.StringIO()):
            self.assertTrue(acceptance.verify("project", seed=True, request=request))
            self.assertTrue(acceptance.verify("project", seed=True, request=request))
        self.assertEqual(sum(method == "PUT" for _, method, _ in calls), 3)
        self.assertTrue(all(note.startswith("Original note\n") for note in notes.values()))
        calls.clear()
        with redirect_stdout(io.StringIO()):
            self.assertTrue(acceptance.verify("project", request=request))
        self.assertTrue(all(method == "GET" for _, method, _ in calls))

    def test_private_leak_and_duplicate_message_fail(self):
        marker = acceptance.MARKERS["member"][1]
        graphs = {"developer": {"nodes": [{"id": "member", "kind": "memory", "text": marker}]}}
        self.assertIn(("developer: member visibility", False), list(acceptance.memory_checks(graphs)))
        text = "GROUP-TEST-001"
        user = {"role": "user", "text": text, "turnId": "turn", "clientMessageId": "ao-team-group-id"}
        snapshot = {"messages": [user, user, {"role": "assistant", "text": "reply", "turnId": "turn"}],
                    "turns": [{"id": "turn", "state": "completed"}]}
        self.assertFalse(next(acceptance.message_checks({"architect": snapshot}))[1])

    def test_parallel_and_queue_checks(self):
        def turn(id, start, end, requested=None):
            return {"id": id, "state": "completed", "requestedAt": requested or start, "startedAt": start, "completedAt": end}
        def stamp(second):
            return f"2026-12-29T00:00:{second:02}Z"
        run = {"parallel": True, "implement": False, "turnIds": ["a", "d", "q"]}
        histories = {"architect": {"turns": [turn("a", stamp(1), stamp(5))]},
                     "developer": {"turns": [turn("d", stamp(2), stamp(6)), turn("first", stamp(10), stamp(15)), turn("second", stamp(16), stamp(18), stamp(12))],
                                   "messages": [{"role":"user","turnId":tid,"clientMessageId":"ao-team-group-"+tid,"text":marker+": question"} for tid,marker in [("first","QUEUE-TEST-001"),("second","QUEUE-TEST-002")]]},
                     "reviewer": {"turns": [turn("q", stamp(7), stamp(8))]}}
        self.assertTrue(all(ok for _,ok in acceptance.collaboration_checks(run,histories)))
        histories["developer"]["turns"][2]["requestedAt"] = stamp(16)
        self.assertFalse(dict(acceptance.collaboration_checks(run,histories))["Queue: second requested before first completed and ran after it"])

    def test_mixed_workflow_receipts_and_provider_boundary(self):
        import hashlib
        import uuid
        run = {"id": "test", "state": "completed", "implement": True,
               "architect": "a", "developer": "d", "reviewer": "q", "turnIds": ["ta", "td", "tq"]}
        sessions = [{"id": sid, "mode": "chat", "teamMemberId": sid, "harness": harness}
                    for sid, harness in [("a", "codex"), ("d", "agy"), ("q", "codex")]]
        snapshots = {}
        for i, sid in enumerate("adq"):
            tag = ("ao-team-group-workflow-" if i == 1 else "ao-team-group-readonly-") + str(uuid.UUID(bytes=hashlib.sha256(f"test:{i}".encode()).digest()[:16], version=4))
            snapshots[sid] = {"messages": [{"role": "user", "clientMessageId": tag, "turnId": "t" + sid},
                                        {"role": "assistant", "text": "result", "turnId": "t" + sid}],
                              "turns": [{"id": "t" + sid, "state": "completed",
                                         "startedAt": f"2026-12-29T00:00:0{i*2}Z",
                                         "completedAt": f"2026-12-29T00:00:0{i*2+1}Z"}]}
        def request(route):
            if route.endswith("/team-workflow"):
                return run
            if route.startswith("/sessions?"):
                return {"sessions": sessions}
            return snapshots[route.split("/")[2]]
        self.assertTrue(all(ok for _, ok in acceptance.mixed_workflow_checks("p", request)))
        sessions[0]["harness"] = "agy"
        self.assertFalse(all(ok for _, ok in acceptance.mixed_workflow_checks("p", request)))
        snapshots["d"]["messages"].append(snapshots["d"]["messages"][0])
        self.assertFalse(dict(acceptance.mixed_workflow_checks("p", request))["Mixed workflow: tagged native turns and ordered handoffs"])


    def test_new_project_receipts_and_isolation(self):
        import hashlib
        import uuid
        ids = ["a", "d", "q"]
        run = dict(zip(acceptance.ROLES, ids), id="test", state="completed",
                   goal="NEW-PROJECT-TEST-001: review database", turnIds=ids)
        sessions = [{"id": sid, "projectId": "new", "mode": "chat", "teamMemberId": sid,
                     "harness": "codex"} for sid in ids]
        graphs = [{"id": sid, "kind": "agent"} for sid in ids]
        def request(route):
            if route.endswith("/team-workflow"): return run
            if route.startswith("/sessions?"): return {"sessions": sessions if "project=new" in route else [{"id": "old"}]}
            if route == "/settings/workforce": return {"members": [{"id": sid} for sid in ids]}
            if route.endswith("/team-knowledge"): return {"nodes": graphs}
            sid = route.split("/")[2]
            tag = "ao-team-group-readonly-" + str(uuid.UUID(bytes=hashlib.sha256(f"test:{ids.index(sid)}".encode()).digest()[:16], version=4))
            return {"sessionId": sid, "messages": [{"role":"user","clientMessageId":tag,"turnId":sid},
                    {"role":"assistant","turnId":sid,"text":"result"}], "turns":[{"id":sid,"state":"completed"}]}
        self.assertTrue(all(ok for _, ok in acceptance.new_project_checks("new", "old", request)))
        graphs.append({"id":"shared","kind":"memory","text":acceptance.MARKERS["shared"][1]})
        self.assertFalse(all(ok for _, ok in acceptance.new_project_checks("new", "old", request)))
        sessions[0]["projectId"] = "old"
        self.assertFalse(next(acceptance.new_project_checks("new", "old", request))[1])

    def test_workforce_registry_checks(self):
        registry = {"revision": "abc", "members": [{"id": "a", "name": "AI Architect", "role": "Architecture"}]}
        self.assertTrue(all(ok for _, ok in acceptance.workforce_checks(lambda route: registry)))
        registry["members"][0]["secret"] = "unexpected"
        self.assertFalse(dict(acceptance.workforce_checks(lambda route: registry))["Workforce: registry contains only identity definitions"])

    def test_usage_scope_and_reconciliation(self):
        report = {"days": 7, "rows": [{"inputTokens": 10, "cacheReadTokens": 20,
                  "cacheWriteTokens": 0, "outputTokens": 5, "events": 1, "pricedEvents": 0, "costNanos": 0}],
                  "sessions": [{"projectId": "p", "sessionId": "a", "tokens": 35,
                                "events": 1, "pricedEvents": 0, "costNanos": 0}]}
        with redirect_stdout(io.StringIO()):
            self.assertTrue(all(ok for _, ok in acceptance.usage_checks("p", lambda route: report)))
            report["sessions"][0]["projectId"] = "other"
            self.assertFalse(dict(acceptance.usage_checks("p", lambda route: report))["Usage: project-scoped, unique session rows"])
            report["sessions"][0]["tokens"] = 34
            self.assertFalse(dict(acceptance.usage_checks("p", lambda route: report))["Usage: recorded project and conversation totals reconcile"])

    def test_routing_readiness_catalog_and_settings_match(self):
        ids = {"architect": "a"}
        settings = {"model": "native", "reasoningEffort": "low", "approvalMode": "accept-edits"}
        history = {"architect": {"controller": "ready", "settings": settings}}
        catalog = {"models": [{"id": "native", "efforts": ["low", "high"]}], "selected": dict(settings)}
        calls = []
        def request(route):
            calls.append(route)
            return catalog
        with redirect_stdout(io.StringIO()):
            self.assertTrue(next(acceptance.routing_checks(ids, history, request))[1])
            self.assertEqual(calls, ["/sessions/a/conversation/models"])
            catalog["selected"]["reasoningEffort"] = "high"
            self.assertFalse(next(acceptance.routing_checks(ids, history, request))[1])
            history["architect"]["controller"] = "stopped"
            calls.clear()
            self.assertIsNone(next(acceptance.routing_checks(ids, history, request))[1])
            self.assertEqual(calls, [])


    def test_unified_variable_team_exact_receipts_and_project_scope(self):
        ids = ["s1", "s2", "s3", "s4"]
        run = {"id":"run", "participants":ids, "state":"completed", "stage":4,
               "parallel":True, "implement":False, "turnIds":["t"+x for x in ids]}
        sessions = [{"id":sid,"projectId":"p","teamMemberId":"m"+sid,"mode":"chat","harness":"codex"} for sid in ids]
        def request(route):
            if route.endswith("/team-workflow"):
                return run
            if route.startswith("/sessions?"):
                return {"sessions":sessions}
            sid = route.split("/")[2]
            i = ids.index(sid)
            tid = run["turnIds"][i]
            tag = "ao-team-group-readonly-" + str(acceptance.uuid.UUID(bytes=acceptance.hashlib.sha256(f"run:{i}".encode()).digest()[:16], version=4))
            return {"sessionId":sid,"messages":[{"role":"user","clientMessageId":tag,"turnId":tid},{"role":"assistant","turnId":tid,"text":"done"}],
                    "turns":[{"id":tid,"state":"completed","startedAt":f"2026-01-01T00:00:0{4 if i==3 else 0}Z","completedAt":f"2026-01-01T00:00:0{5 if i==3 else 3}Z"}]}
        self.assertTrue(all(ok for _,ok in acceptance.unified_checks("p",request)))
        sessions[2]["projectId"]="foreign"
        self.assertFalse(dict(acceptance.unified_checks("p",request))["Unified: distinct project-local identities"])
        run["turnIds"][2]=run["turnIds"][1]
        self.assertFalse(next(acceptance.unified_checks("p",request))[1])

    def test_continuity_receipts_and_scope(self):
        sessions = [{"id":"s","projectId":"p","teamMemberId":"m","harness":"codex"},
                    {"id":"d","projectId":"p","teamMemberId":"m","harness":"agy"}]
        context = {"sourceSession":"s","sourceHarness":"codex","channel":"group","exchanges":[{"request":"CONTINUITY-SOURCE-001: remember AO-CONTINUITY-BLUE-62","response":"AO-CONTINUITY-BLUE-62"}]}
        def request(route):
            if route.startswith("/sessions?"):
                return {"sessions": sessions}
            sid = route.split("/")[2]
            text = ("CONTINUITY-SOURCE-001: remember AO-CONTINUITY-BLUE-62" if sid == "s" else
                    "CONTINUITY-HANDOFF-001: recall\n\n[AO continuity context v1]\n" + acceptance.json.dumps(context))
            return {"messages":[{"role":"user","turnId":sid,"clientMessageId":"ao-team-group-"+sid,"text":text},
                                {"role":"assistant","turnId":sid,"text":"AO-CONTINUITY-BLUE-62"}],
                    "turns":[{"id":sid,"state":"completed"}]}
        self.assertTrue(all(ok for _,ok in acceptance.continuity_checks("p",request)))
        sessions[1]["teamMemberId"]="other"
        self.assertFalse(dict(acceptance.continuity_checks("p",request))["Continuity: same agent, distinct providers and bounded source context"])
        sessions[1]["teamMemberId"]="m"
        sessions[1]["harness"]="codex"
        self.assertFalse(dict(acceptance.continuity_checks("p",request))["Continuity: same agent, distinct providers and bounded source context"])
        sessions[1]["harness"]="agy"
        context["channel"]="direct"
        self.assertFalse(dict(acceptance.continuity_checks("p",request))["Continuity: same agent, distinct providers and bounded source context"])

    def test_fresh_run_independent_switches(self):
        nonce = "AO-CONTINUITY-BLUE-62-002"
        source = {"id":"s","projectId":"p","teamMemberId":"m","harness":"codex"}
        dest = {**source,"id":"d","harness":"agy"}
        context = {"sourceSession":"s","sourceHarness":"codex","channel":"group","exchanges":[{"request":"CONTINUITY-SOURCE-002: remember " + nonce,"response":nonce}]}
        source_rows = [("CONTINUITY-SOURCE-001: old","old","high"),("CONTINUITY-SOURCE-002: remember "+nonce,"full","high"),("MODEL-SWITCH-002: acknowledge","mini","high"),("REASONING-SWITCH-002: acknowledge","mini","low")]
        dest_rows = [("CONTINUITY-HANDOFF-002: recall\n\n[AO continuity context v1]\n"+acceptance.json.dumps(context),"gemini","")]
        def request(route):
            if route.startswith("/sessions?"):
                return {"sessions":[source,dest]}
            rows = source_rows if route.split("/")[2] == "s" else dest_rows
            messages, turns = [], []
            for i,(body,model,effort) in enumerate(rows):
                turn = str(i)
                turns.append({"id":turn,"state":"completed","model":model,"reasoningEffort":effort})
                messages.extend([{"role":"user","turnId":turn,"clientMessageId":"ao-team-group-"+turn,"text":body},{"role":"assistant","turnId":turn,"text":nonce}])
            return {"messages":messages,"turns":turns}
        self.assertTrue(all(ok for _,ok in acceptance.continuity_checks("p",request,run="002",switches=True)))
        source_rows[2] = ("MODEL-SWITCH-002: acknowledge","mini","medium")
        self.assertFalse(dict(acceptance.continuity_checks("p",request,run="002",switches=True))["Continuity: same-session model switch with reasoning fixed"])

class RunnerTest(unittest.TestCase):
    def test_live_postflight_blocks_after_browser_failure(self):
        from unittest.mock import Mock
        from fork_local_runner import live_postflight
        daemon = Mock()
        with redirect_stdout(io.StringIO()):
            self.assertEqual(live_postflight("FAIL", {}, daemon, "project", {}, "run"), ["BLOCKED"])
        self.assertEqual(daemon.mock_calls, [])

    def test_live_postflight_requires_real_usage_and_receipts(self):
        from unittest.mock import Mock, patch
        from fork_local_runner import live_postflight
        verifier = {"continuity_checks": lambda *args: [], "usage_checks": lambda *args: []}
        ids = {"source": "s", "destination": "d", "reviewer": "r"}
        for actual in (False, True):
            with self.subTest(actual=actual):
                daemon = Mock()
                daemon.process.pid = 1
                daemon.start.side_effect = lambda: setattr(daemon.process, "pid", 2)
                snapshot = self.restart_fixture(actual)
                with patch("fork_local_runner.settled_snapshot", return_value=snapshot), redirect_stdout(io.StringIO()):
                    self.assertEqual(live_postflight("PASS", verifier, daemon, "project", ids, "run"),
                                     ["PASS", "PASS"] if actual else ["FAIL", "FAIL"])

    @staticmethod
    def restart_fixture(actual=True):
        rows = {"source": ["CONTINUITY-SOURCE", "MODEL-SWITCH", "REASONING-SWITCH"],
                "destination": ["CONTINUITY-HANDOFF"], "reviewer": ["DM", "FORWARD"]}
        histories = {}
        for key, tags in rows.items():
            messages, turns = [], []
            if actual:
                for i, tag in enumerate(tags):
                    tid = f"{key}-{i}"
                    prefix = "ao-team-dm-" if tag == "DM" else "ao-team-group-"
                    messages += [(tid+"-u", prefix+tid, tid, tag+"-run: test", "user"),
                                 (tid+"-a", None, tid, "ACK", "assistant")]
                    turns.append((tid, "completed", "model", "high", False))
            histories[key] = {"memory": [("shared", "note")], "messages": messages, "turns": turns}
        return {"histories": histories, "bindings": [("s", "m", "codex")],
                "roster": [{"id": "m"}], "usage": [("s", 100, 1)] if actual else []}

    def test_restart_diagnostics_identifies_exact_changed_section_without_text(self):
        from copy import deepcopy
        from fork_local_runner import restart_diagnostics, expected_receipts
        before = self.restart_fixture()
        after = deepcopy(before)
        after["histories"]["reviewer"]["messages"].pop()
        after["usage"].append(("r", 10, 1))
        diff = restart_diagnostics(before, after)
        self.assertEqual({k for k, v in diff.items() if not v["equal"]},
                         {"reviewer.messages", "usage"})
        self.assertNotIn("ACK", str(diff))
        self.assertTrue(all(expected_receipts(before, "run").values()))
        self.assertFalse(expected_receipts(after, "run")["FORWARD-run"])

    def test_restart_does_not_pass_on_new_usage_or_missing_receipt(self):
        from copy import deepcopy
        from unittest.mock import Mock, patch
        from fork_local_runner import restart_check
        before = self.restart_fixture()
        for change in ("usage", "messages"):
            after = deepcopy(before)
            if change == "usage":
                after["usage"].append(("r", 10, 1))
            else:
                after["histories"]["reviewer"]["messages"].pop()
            daemon = Mock()
            daemon.process.pid = 1
            daemon.start.side_effect = lambda: setattr(daemon.process, "pid", 2)
            with patch("fork_local_runner.settled_snapshot", return_value=after), redirect_stdout(io.StringIO()):
                self.assertEqual(restart_check(daemon, "project", {"source":"s","destination":"d","reviewer":"r"}, "run", before), "FAIL")

    def test_snapshot_waits_for_three_equal_samples(self):
        from unittest.mock import patch
        from fork_local_runner import settled_snapshot
        first = self.restart_fixture(False)
        final = self.restart_fixture()
        with patch("fork_local_runner.stable_snapshot", side_effect=[first, final, final, final]) as read:
            self.assertEqual(settled_snapshot(None, "", {}, interval=0), final)
            self.assertEqual(read.call_count, 4)

    def test_prior_fixture_rejects_other_projects_and_incomplete_runs(self):
        from tempfile import TemporaryDirectory
        import json
        from fork_local_runner import prior_fixture
        with TemporaryDirectory() as tmp:
            home = Path(tmp) / ".ao" / "dev" / "fork-acceptance"
            profile = home / "run-12345678"
            for name in ("data", "fixture"):
                (profile / name).mkdir(parents=True)
            binary = profile / "ao"
            binary.touch()
            binary.chmod(0o700)
            run = "821D9A6C8A89"
            project = "ao-acceptance-" + run.lower()
            result = {"project": project, "run": run, "results": ["PASS"]*21+["FAIL"]}
            (profile / "result.json").write_text(json.dumps(result))
            evidence = {k: {"outcome": "ready", "bindingVerified": True, "provider": p,
                            "sessionId": project+"-"+str(i)}
                        for i, (k, p) in enumerate((("source","codex"),("destination","agy"),("reviewer","codex")),1)}
            (profile / "fixture-readiness.json").write_text(json.dumps(evidence))
            self.assertEqual(prior_fixture(profile.name, home)[:3], (profile, project, run))
            for bad in ("../../autoshorts", "/tmp/other", "autoshorts"):
                with self.assertRaises(ValueError):
                    prior_fixture(bad, home)
            result["results"][8] = "FAIL"
            (profile / "result.json").write_text(json.dumps(result))
            with self.assertRaises(RuntimeError):
                prior_fixture(profile.name, home)

    def test_discovery_never_accepts_metered_or_unverified_accounts(self):
        from fork_local_runner import eligible
        base = {"id": "device-codex", "provider": "codex", "device": True, "kind": "subscription",
                "loggedIn": True, "signedIn": True}
        self.assertTrue(eligible(base, "codex"))
        for changes in ({"kind": "api_key"}, {"kind": "metered"}, {"device": False}, {"signedIn": False},
                        {"problem": "unknown"}, {"limits": {"extraUsage": {"enabled": True}}},
                        {"limits": {"windows": [{"usedPercent": 100}]}}):
            self.assertFalse(eligible({**base, **changes}, "codex"))
        self.assertFalse(eligible(base, "agy"))

    def test_independent_model_and_effort_selection_uses_live_intersection(self):
        from fork_local_runner import model_pair
        models = [{"id": "default", "efforts": ["low", "high"]},
                  {"id": "a", "efforts": ["low", "high"]},
                  {"id": "b", "efforts": ["low", "medium"]},
                  {"id": "disabled", "efforts": ["high", "medium"]}]
        self.assertEqual(model_pair(models, ["disabled"]), ("a", "b", "low", "medium"))
        with self.assertRaises(RuntimeError):
            model_pair(models, ["a", "disabled"])

    def test_live_requires_explicit_consent(self):
        from fork_local_runner import automated
        with redirect_stdout(io.StringIO()):
            self.assertEqual(automated("live", False, {}), 2)

    def test_environment_clears_profile_and_api_credentials(self):
        from fork_local_runner import clean_env
        from unittest.mock import patch
        with patch.dict("os.environ", {"AO_DATA_DIR": "/real", "VITE_AO_API_BASE_URL": "http://example.invalid",
                                       "OPENAI_API_KEY": "test", "OPENAI_BASE_URL": "test", "GH_TOKEN": "test"}):
            env = clean_env()
        for key in ("AO_DATA_DIR", "VITE_AO_API_BASE_URL", "OPENAI_API_KEY", "OPENAI_BASE_URL", "GH_TOKEN"):
            self.assertNotIn(key, env)

    def test_fixture_repo_seeds_authoritative_branch_and_three_real_worktrees(self):
        import subprocess
        import tempfile
        from fork_local_runner import initialize_fixture_repo, FIXTURE_BASE, clean_env
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            repo = root / "fixture"
            global_config = root / "gitconfig"
            global_config.write_text("[init]\n\tdefaultBranch = different\n[commit]\n\tgpgsign = true\n")
            env = {**clean_env(), "GIT_CONFIG_GLOBAL": str(global_config), "GIT_CONFIG_NOSYSTEM": "1"}
            initialize_fixture_repo(repo, env)

            def git(*args, cwd=repo):
                return subprocess.check_output(["git", *args], cwd=cwd, env=env, stderr=subprocess.PIPE, text=True).strip()

            self.assertEqual(git("symbolic-ref", "--short", "HEAD"), FIXTURE_BASE)
            self.assertEqual(git("config", "--local", "--get", "ao.defaultBranch"), FIXTURE_BASE)
            self.assertEqual(git("config", "--local", "--get", "commit.gpgsign"), "false")
            self.assertEqual(git("remote"), "")
            commit = git("rev-parse", "refs/heads/" + FIXTURE_BASE)
            git("config", "extensions.worktreeConfig", "true")
            for role in ("source", "destination", "reviewer"):
                path = root / role
                git("worktree", "add", "-b", "acceptance/" + role, str(path), "refs/heads/" + FIXTURE_BASE)
                self.assertEqual(git("rev-parse", "HEAD", cwd=path), commit)
            self.assertEqual(git("symbolic-ref", "--short", "HEAD"), FIXTURE_BASE)

    def test_fixture_registration_requires_explicit_default_branch(self):
        from fork_local_runner import register_fixture_project, FIXTURE_BASE
        from unittest.mock import Mock
        repo = Path("/fixture")
        members = [{"id": "member"}]
        row = {"id": "fixture", "path": str(repo), "defaultBranch": FIXTURE_BASE,
               "config": {"defaultBranch": FIXTURE_BASE}}
        request = Mock(return_value={"project": row})
        with redirect_stdout(io.StringIO()):
            register_fixture_project(request, repo, "fixture", members)
        request.assert_called_once_with("/projects", "POST", {"path": str(repo), "projectId": "fixture",
            "name": "fixture", "config": {"defaultBranch": FIXTURE_BASE, "teamMembers": members}})
        for changed in ({"config": {}}, {"config": {"defaultBranch": "auto"}}, {"defaultBranch": "auto"}):
            request.return_value = {"project": {**row, **changed}}
            with self.assertRaisesRegex(RuntimeError, "explicit Git default branch"):
                register_fixture_project(request, repo, "fixture", members)

    def fixture_request(self, states, *, row_changes=None, snapshot_changes=None, account="subscription"):
        calls = []
        state_iter = iter(states)
        state = None

        def request(route, method="GET", body=None):
            nonlocal state
            calls.append((route, method))
            if route.startswith("/sessions?"):
                state = next(state_iter)
                provision, controller = state
                return {"sessions": [{"id": "fixture-1", "projectId": "fixture", "teamMemberId": "member",
                    "harness": "agy", "mode": "chat", "provisionState": provision,
                    "provisionSteps": [{"id": "agent", "status": provision}], **(row_changes or {})}]}
            if route.endswith("/conversation?limit=1"):
                return {"sessionId": "fixture-1", "controller": state[1], "turns": [], "messages": [],
                        "settings": {"approvalMode": "accept-edits"}, **(snapshot_changes or {})}
            if route == "/agents/accounts/sessions/fixture-1":
                return {"agy": account}
            if route == "/sessions/fixture-1/resume-agent" and method == "POST":
                return {"ok": True, "sessionId": "fixture-1"}
            raise AssertionError(route)
        return request, calls

    def test_fixture_waits_for_provisioning_and_controller_without_resume(self):
        from fork_local_runner import fixture_ready
        from unittest.mock import patch
        request, calls = self.fixture_request([("provisioning", "stopped"), ("ready", "connecting"),
                                               ("ready", "busy"), ("ready", "ready")])
        evidence = {"role": "destination"}
        with patch("fork_local_runner.time.sleep"), redirect_stdout(io.StringIO()):
            fixture_ready(request, "fixture", "fixture-1", "member", "agy", "subscription", evidence)
        self.assertEqual(evidence["outcome"], "ready")
        self.assertTrue(evidence["bindingVerified"])
        self.assertFalse(evidence["resumeRequested"])
        self.assertEqual(len(evidence["observations"]), 4)
        self.assertFalse(any(method == "POST" for _, method in calls))

    def test_fixture_resumes_exact_verified_stopped_session_at_most_once(self):
        from fork_local_runner import fixture_ready
        request, calls = self.fixture_request([("ready", "stopped"), ("ready", "ready")])
        evidence = {"role": "destination"}
        with redirect_stdout(io.StringIO()):
            fixture_ready(request, "fixture", "fixture-1", "member", "agy", "subscription", evidence)
        self.assertEqual([r for r, m in calls if m == "POST"], ["/sessions/fixture-1/resume-agent"])
        self.assertLess(calls.index(("/agents/accounts/sessions/fixture-1", "GET")),
                        calls.index(("/sessions/fixture-1/resume-agent", "POST")))
        request, calls = self.fixture_request([("ready", "stopped")])
        with redirect_stdout(io.StringIO()), self.assertRaisesRegex(RuntimeError, "destination.*not ready"):
            fixture_ready(request, "fixture", "fixture-1", "member", "agy", "subscription", evidence, timeout=0)
        self.assertFalse(any(m == "POST" for _, m in calls))

    def test_fixture_blocks_foreign_account_settings_and_existing_turns(self):
        from fork_local_runner import fixture_ready
        cases = [
            ({"row_changes": {"projectId": "other"}}, "session binding mismatch"),
            ({"row_changes": {"teamMemberId": "other"}}, "session binding mismatch"),
            ({"snapshot_changes": {"sessionId": "other"}}, "conversation identity mismatch"),
            ({"account": "wrong"}, "subscription binding mismatch"),
            ({"snapshot_changes": {"settings": {"approvalMode": "bypass"}}}, "unsafe fixture settings"),
            ({"snapshot_changes": {"turns": [{"id": "present"}]}}, "unexpected fixture turn"),
        ]
        for kwargs, reason in cases:
            with self.subTest(reason=reason):
                request, calls = self.fixture_request([("ready", "stopped")], **kwargs)
                with redirect_stdout(io.StringIO()), self.assertRaisesRegex(RuntimeError, reason):
                    fixture_ready(request, "fixture", "fixture-1", "member", "agy", "subscription", {"role": "destination"})
                self.assertFalse(any(m == "POST" for _, m in calls))

    def test_fixture_failure_evidence_omits_raw_provider_error(self):
        import json
        from fork_local_runner import fixture_ready
        request, calls = self.fixture_request([("failed", "stopped")],
            row_changes={"provisionError": "authentication failed SECRET_TEST_VALUE"})
        evidence = {"role": "destination"}
        console = io.StringIO()
        with redirect_stdout(console), self.assertRaisesRegex(RuntimeError, "destination.*startup unavailable"):
            fixture_ready(request, "fixture", "fixture-1", "member", "agy", "subscription", evidence)
        self.assertEqual(evidence["observations"][-1]["provisionErrorCategory"], "authentication")
        self.assertNotIn("SECRET_TEST_VALUE", json.dumps(evidence) + console.getvalue())
        self.assertFalse(any(m == "POST" for _, m in calls))

    def test_fixture_reports_git_default_branch_error_without_raw_output(self):
        from fork_local_runner import fixture_ready
        request, calls = self.fixture_request([("failed", "stopped")],
            row_changes={"provisionError": "default branch unresolved: no remote or Orchestrator-recorded default"})
        evidence = {"role": "source"}
        with redirect_stdout(io.StringIO()), self.assertRaisesRegex(RuntimeError, "source.*startup unavailable"):
            fixture_ready(request, "fixture", "fixture-1", "member", "agy", "subscription", evidence)
        self.assertEqual(evidence["observations"][-1]["provisionErrorCategory"], "git-default-branch")
        self.assertFalse(any(m == "POST" for _, m in calls))


class ReportTest(unittest.TestCase):
    def test_preserves_stdout_stderr_exit_and_archive(self):
        import json
        import sys
        import tempfile
        import zipfile
        from fork_local_reports import Report
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            report = Report(root, "quick", destination=root / "downloads")
            console = io.StringIO()
            with redirect_stdout(console), report.capture():
                code = report.command("Failure fixture", [sys.executable, "-c",
                    "import sys; print('normal output'); print('actual failure', file=sys.stderr); sys.exit(7)"],
                    root, None, 10)
            self.assertEqual(code, "FAIL")
            self.assertIn("actual failure", console.getvalue())
            archive = report.finish("FAIL", 1, {"FAIL": 1})
            with zipfile.ZipFile(archive) as bundle:
                summary = json.loads(bundle.read("summary.json"))
                self.assertEqual(summary["stages"][0]["exit_code"], 7)
                self.assertIn(b"actual failure", bundle.read(summary["stages"][0]["log"]))
                self.assertIn(b"normal output", bundle.read("run.log"))
                self.assertIn("SUMMARY.md", bundle.namelist())

    def test_timeout_has_diagnostic_and_blocked_status(self):
        import sys
        import tempfile
        from fork_local_reports import Report
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            report = Report(root, "quick", destination=root / "downloads")
            with redirect_stdout(io.StringIO()), report.capture():
                status = report.command("Timeout fixture", [sys.executable, "-u", "-c",
                    "import time; print('before timeout'); time.sleep(30)"], root, None, 0.5)
            self.assertEqual(status, "BLOCKED")
            row = report.data["stages"][0]
            self.assertIn("Timed out", row["detail"])
            self.assertIn("before timeout", (report.path / row["log"]).read_text())

    def test_existing_collection_never_runs_tests_or_follows_symlink(self):
        import tempfile
        import zipfile
        from unittest.mock import patch
        from fork_local_reports import Report
        from fork_local_runner import automated
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            existing = root / "frontend" / "test-results" / "failing-case"
            existing.mkdir(parents=True)
            (existing / "error-context.md").write_text("failure snapshot")
            (existing / "unrelated.txt").write_text("not diagnostic")
            (existing.parent / "linked-case").symlink_to(existing, target_is_directory=True)
            report = Report(root, "collect-existing", destination=root / "downloads")
            self.assertEqual(report.collect_existing(), 1)
            archive = report.finish("COLLECTED", 0)
            with zipfile.ZipFile(archive) as bundle:
                self.assertEqual(bundle.read("existing-browser/failing-case/error-context.md"), b"failure snapshot")
                self.assertNotIn("existing-browser/failing-case/unrelated.txt", bundle.namelist())
                self.assertFalse(any("linked-case" in name for name in bundle.namelist()))
            with patch("fork_local_runner.ROOT", root), patch("fork_local_runner.regression") as regression, \
                    patch("fork_local_runner.live") as live, redirect_stdout(io.StringIO()):
                self.assertEqual(automated("collect-existing", False, {}, root / "downloads"), 0)
                regression.assert_not_called()
                live.assert_not_called()

    def test_browser_summary_preserves_failure_and_retry_names(self):
        import json
        import tempfile
        from fork_local_reports import Report
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            report = Report(root, "full", destination=root / "downloads")
            (report.path / "browser-results.json").write_text(json.dumps({"suites":[{"specs":[
                {"file":"e2e/fixture.spec.ts","line":1,"title":"test target",
                 "tests":[{"status":"unexpected","results":[{"errors":[{"message":"Expected visible"}]}]}]}]}]}))
            report.finish("FAIL", 1)
            summary = (report.path / "SUMMARY.md").read_text()
            self.assertIn("e2e/fixture.spec.ts", summary)
            self.assertIn("Expected visible", summary)


class BrowserRecheckTest(unittest.TestCase):
    def test_recheck_refuses_empty_or_invalid_ids(self):
        import json
        import tempfile
        from fork_local_runner import failed_browser_ids
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / ".last-run.json"
            for values in ([], ["invalid"], ["a"*20+"-"+"b"*20]*2):
                path.write_text(json.dumps({"failedTests": values}))
                with self.assertRaises(ValueError):
                    failed_browser_ids(path)

    def test_recheck_matches_exact_ids_and_never_runs_unrelated_tests(self):
        import json
        import tempfile
        from unittest.mock import patch
        from fork_local_runner import renderer_browser, BROWSER_TEST_RENAMES
        from fork_local_reports import Report
        old_id, test_id = next(iter(BROWSER_TEST_RENAMES.items()))
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            source = root / ".last-run.json"
            original = json.dumps({"failedTests": [old_id]})
            source.write_text(original)
            report = Report(root, "recheck-browser", destination=root / "downloads")
            def fake_run(label, args, cwd, env, **kwargs):
                self.assertIn("--workers=2", args)
                self.assertIn("--last-failed", args)
                self.assertEqual(env["AO_SMOKE_BUILT"], "1")
                path = Path(env["PLAYWRIGHT_JSON_OUTPUT_FILE"])
                path.write_text(json.dumps({"suites": [{"specs": [{"id": test_id, "tests": [{}]}]}],
                                            "stats": {"expected": 1, "unexpected": 0, "flaky": 0, "skipped": 0}}))
                return "PASS"
            with patch("fork_local_runner.REPORT", report), patch("fork_local_runner.ROOT", root), \
                    patch("fork_local_runner.available_port", return_value=53123), \
                    patch("fork_local_runner.run_command", side_effect=fake_run) as run:
                self.assertEqual(renderer_browser(source), "PASS")
                self.assertEqual(run.call_count, 2)
                self.assertIn("--list", run.call_args_list[0].args[1])
                self.assertNotIn("--list", run.call_args_list[1].args[1])
            self.assertEqual(source.read_text(), original)
            self.assertEqual(report.data["browser_recheck_count"], 1)
            self.assertEqual(report.data["browser_recheck_renames"], {old_id: test_id})

    def test_recheck_aborts_if_discovered_ids_change(self):
        import json
        import tempfile
        from unittest.mock import patch
        from fork_local_runner import renderer_browser
        from fork_local_reports import Report
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            source = root / ".last-run.json"
            source.write_text(json.dumps({"failedTests": ["a"*20+"-"+"b"*20]}))
            report = Report(root, "recheck-browser", destination=root / "downloads")
            def fake_run(label, args, cwd, env, **kwargs):
                Path(env["PLAYWRIGHT_JSON_OUTPUT_FILE"]).write_text(json.dumps({"suites": []}))
                return "PASS"
            with patch("fork_local_runner.REPORT", report), patch("fork_local_runner.ROOT", root), \
                    patch("fork_local_runner.available_port", return_value=53123), \
                    patch("fork_local_runner.run_command", side_effect=fake_run) as run:
                with self.assertRaises(ValueError):
                    renderer_browser(source)
                run.assert_called_once()


if __name__ == "__main__":
    unittest.main()

