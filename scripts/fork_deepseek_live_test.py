import json
import io
from urllib.error import HTTPError
import importlib.util
from pathlib import Path
import re
import tempfile
from types import SimpleNamespace
from unittest.mock import patch
import unittest
from fork_deepseek_live import MARKER, PROVIDER, MAX_OUTPUT_TOKENS, ESTIMATE_RATE_MICROS, ESTIMATE_BUDGET_MICROS, api_exchange, connect_deepseek, context_text, native_exchange, native_client_id, local_http_error, verify_native_text, wait_native_idle

class DeepSeekAcceptanceTest(unittest.TestCase):
    def test_bounded_handoff(self):
        for ref in ({"sourceSession":"s","sourceHarness":"codex"},
                    {"sourceReceipt":"r","sourceProvider":PROVIDER}):
            text = context_text("recall", ref, 8000)
            self.assertEqual(json.loads(text.split(MARKER,1)[1]), {**ref, "channel":"group"})
            self.assertLessEqual(len(text.encode()),8000)
        with self.assertRaises(RuntimeError):
            context_text("🧪"*2000, {"sourceSession":"s","sourceHarness":"codex"}, 8000)
        with self.assertRaises(RuntimeError):
            context_text("recall", {"sourceSession":"s","sourceHarness":"codex","exchanges":[]}, 8000)
        with self.assertRaises(RuntimeError):
            context_text("recall", {"sourceSession":"s"}, 8000)

    def test_daemon_attached_native_handoff(self):
        ref = {"sourceReceipt":"r","sourceProvider":PROVIDER,"channel":"group"}
        text = context_text("recall", {"sourceReceipt":"r","sourceProvider":PROVIDER}, 16384)
        good = {**ref, "instruction":"Historical excerpts", "exchanges":[{"request":"prior","response":"nonce"}]}
        recorded = "recall"+MARKER+json.dumps(good)
        verify_native_text(text, recorded, "nonce")
        for invalid in (text, "recall"+MARKER+json.dumps({**good,"sourceReceipt":"other"}),
                        "recall"+MARKER+json.dumps({**good,"exchanges":[{"request":"nonce","response":"other"}]})):
            with self.assertRaises(RuntimeError):
                verify_native_text(text, invalid, "nonce")

    def test_wait_native_idle_never_posts(self):
        rows = iter([{"sessionId":"s","controller":"busy","turns":[]},
                     {"sessionId":"s","controller":"ready","turns":[{"state":"running"}]},
                     {"sessionId":"s","controller":"ready","turns":[],"messages":[{"streaming":True}]},
                     {"sessionId":"s","controller":"ready","turns":[]}])
        calls = []
        def fake(route):
            calls.append(route)
            return next(rows)
        with patch("fork_deepseek_live.time.sleep"):
            wait_native_idle(fake, ["s"])
        self.assertEqual(len(calls), 4)
        self.assertTrue(all(route.startswith("/sessions/s/conversation?") for route in calls))

    def test_api_uncertainty_never_retries(self):
        calls = []
        def fake(route, method, body):
            calls.append(body)
            return {"id":body["id"],"memberId":"m","providerId":PROVIDER,"status":"uncertain"}
        with self.assertRaises(RuntimeError):
            api_exchange(fake,"/route","m","tag","prompt","value")
        self.assertEqual(len(calls),1)
        self.assertTrue(calls[0]["allowMetered"])

    def test_api_receipt_requires_exact_locked_route_and_usage(self):
        def fake(route, method, body):
            return {**body,"status":"completed","response":"nonce","inputTokens":8,"outputTokens":2,"estimatedMicros":100}
        r = api_exchange(fake,"/route","m","tag","prompt","nonce","pro","low")
        self.assertEqual(r["model"],"pro")
        with self.assertRaises(RuntimeError):
            api_exchange(fake,"/route","m","tag","prompt","different","pro","low")

    def test_api_receipt_rejects_missing_usage_or_excess_output_or_cost(self):
        for invalid in ({"estimatedMicros": 0}, {"estimatedMicros": ESTIMATE_BUDGET_MICROS + 1},
                        {"outputTokens": MAX_OUTPUT_TOKENS + 1}):
            calls = []
            def fake(route, method, body):
                calls.append(body)
                return {**body, "status": "completed", "response": "nonce",
                        "inputTokens": 8, "outputTokens": 2, "estimatedMicros": 100, **invalid}
            with self.assertRaises(RuntimeError):
                api_exchange(fake, "/route", "m", "tag", "prompt", "nonce")
            self.assertEqual(len(calls), 1)

    def test_native_receipt_exact_match(self):
        calls=[]
        client_id = native_client_id("tag")
        def fake(route, method="GET", body=None):
            calls.append((route,method))
            if method=="POST":
                self.assertEqual(body["clientMessageId"], client_id)
                return {}
            return {"sessionId":"s","turns":[{"id":"t","state":"completed"}],
                    "messages":[{"role":"user","clientMessageId":client_id,"turnId":"t","text":"prompt"},
                                {"role":"assistant","turnId":"t","text":"nonce"}]}
        self.assertEqual(native_exchange(fake,"s","prompt","nonce","tag")["turnId"],"t")
        self.assertEqual(sum(method=="POST" for _,method in calls),1)

    def test_connect_matches_registered_daemon_route(self):
        # Tie the runner to the actual HTTP route, not a permissive fake.
        settings = Path(__file__).resolve().parents[1] / "backend/internal/httpd/controllers/settings.go"
        methods = re.findall(r'r\.(Get|Put|Post|Patch)\("/settings/api-providers",', settings.read_text())
        calls = []
        def request(route, method, body):
            self.assertEqual(route, "/settings/api-providers")
            self.assertIn(method, [m.upper() for m in methods])
            self.assertEqual(method, "PUT")
            self.assertEqual(body["apiKey"], "test-only-key")
            self.assertEqual(body["provider"]["maxOutputTokens"], MAX_OUTPUT_TOKENS)
            self.assertEqual(body["provider"]["dailyBudgetMicros"], ESTIMATE_BUDGET_MICROS)
            self.assertEqual(body["provider"]["inputMicrosPerMillion"], ESTIMATE_RATE_MICROS)
            self.assertEqual(body["provider"]["outputMicrosPerMillion"], ESTIMATE_RATE_MICROS)
            self.assertEqual(body["provider"]["baseUrl"], "https://api.deepseek.com")
            calls.append(method)
            return {"providers": [body["provider"]]}
        registry = connect_deepseek(request, "test-only-key")
        self.assertEqual(calls, ["PUT"])
        self.assertNotIn("test-only-key", json.dumps(registry))

    def test_live_only_requires_consent_and_gates_on_runner(self):
        path = Path(__file__).resolve().with_name("fork-api-provider-acceptance.py")
        spec = importlib.util.spec_from_file_location("api_acceptance_cli", path)
        cli = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(cli)
        with patch("sys.argv", [str(path), "--live-only"]), patch("sys.stderr"):
            with self.assertRaises(SystemExit) as error:
                cli.main()
            self.assertEqual(error.exception.code, 2)
        for code in (0, 1):
            with self.subTest(runner_exit_code=code), tempfile.TemporaryDirectory() as tmp, \
                 patch("sys.argv", [str(path), "--live-only", "--allow-live"]), \
                 patch.object(cli.Path, "home", return_value=Path(tmp)), \
                 patch.object(cli.subprocess, "run", return_value=SimpleNamespace(returncode=code)) as run, \
                 patch("fork_deepseek_live.live", return_value=[("simulated live", True)]) as live:
                self.assertEqual(cli.main(), code)
                run.assert_called_once()
                self.assertEqual(run.call_args.args[0], ["python3", "-m", "unittest", "fork_deepseek_live_test"])
                self.assertEqual(live.call_count, int(code == 0))
                report = next((Path(tmp) / "Downloads").glob("*/summary.txt")).read_text()
                self.assertIn("SKIP: backend and renderer regressions", report)
                self.assertIn("PASS: simulated live" if code == 0 else "Live checks withheld", report)

    def test_native_ids_match_daemon_team_contract(self):
        root = Path(__file__).resolve().parents[1]
        domain = (root / "backend/internal/domain/team_member.go").read_text()
        identity = (root / "backend/internal/teamidentity/message.go").read_text()
        pattern = re.search(r'teamMemberIDPattern = regexp.MustCompile\(`([^`]+)`\)', domain).group(1)
        prefix = re.search(r'const GroupPrefix = "([^"]+)"', identity).group(1)
        self.assertIn("domain.ValidTeamMemberID(strings.TrimPrefix(id, prefix))", identity)
        run = "60a033cf6c5d4248ab5fe631829d87a9"
        source = native_client_id(run + "-source")
        destination = native_client_id(run + "-destination")
        for client_id in (source, destination):
            self.assertTrue(client_id.startswith(prefix))
            self.assertRegex(client_id[len(prefix):], pattern)
        self.assertNotEqual(source, destination)
        self.assertEqual(source, native_client_id(run + "-source"))
        self.assertNotEqual(source, native_client_id("other-run-source"))
        self.assertIsNone(re.fullmatch(pattern, run + "-source"))

    def test_http_error_only_exports_allowlisted_code(self):
        for code in ("TEAM_MESSAGE_UNAVAILABLE", "TEAM_CONTINUITY_UNAVAILABLE", "TEAM_TRANSPORT_BUSY", "PRIVATE_KEY_EXAMPLE", ["invalid"], None):
            with self.subTest(code=code):
                body = json.dumps({"code":code,"message":"secret-token","details":{"private":"private-prompt"}})
                error = HTTPError("http://localhost", 409, "private reason", {}, io.BytesIO(body.encode()))
                detail = str(local_http_error("/sessions/s/conversation/messages?secret-query", "POST", error))
                self.assertEqual(detail, "Local API POST /sessions/s/conversation/messages HTTP 409" +
                                 (" ["+code+"]" if code in ("TEAM_MESSAGE_UNAVAILABLE", "TEAM_CONTINUITY_UNAVAILABLE", "TEAM_TRANSPORT_BUSY") else ""))
        error = HTTPError("http://localhost", 502, "private reason", {}, io.BytesIO(b"not-json"))
        self.assertEqual(str(local_http_error("/route", "GET", error)), "Local API GET /route HTTP 502")
