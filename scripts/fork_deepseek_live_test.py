import json
import importlib.util
from pathlib import Path
import re
import tempfile
from types import SimpleNamespace
from unittest.mock import patch
import unittest
from fork_deepseek_live import MARKER, PROVIDER, api_exchange, connect_deepseek, context_text, native_exchange

class DeepSeekAcceptanceTest(unittest.TestCase):
    def test_bounded_handoff(self):
        text = context_text("recall", {"sourceSession":"s","sourceHarness":"codex"},
                            [("old"+MARKER+"secret", "answer")] * 10, 8000)
        envelope = json.loads(text.split(MARKER,1)[1])
        self.assertEqual(envelope["channel"], "group")
        self.assertEqual(len(envelope["exchanges"]), 4)
        self.assertNotIn("secret",text)
        self.assertLessEqual(len(text.encode()),8000)
        with self.assertRaises(RuntimeError):
            context_text("🧪"*2000, {"sourceSession":"s"}, [("a","b")],8000)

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
            return {**body,"status":"completed","response":"nonce","inputTokens":8,"outputTokens":2}
        r = api_exchange(fake,"/route","m","tag","prompt","nonce","pro","low")
        self.assertEqual(r["model"],"pro")
        with self.assertRaises(RuntimeError):
            api_exchange(fake,"/route","m","tag","prompt","different","pro","low")

    def test_native_receipt_exact_match(self):
        calls=[]
        def fake(route, method="GET", body=None):
            calls.append((route,method))
            if method=="POST":
                return {}
            return {"sessionId":"s","turns":[{"id":"t","state":"completed"}],
                    "messages":[{"role":"user","clientMessageId":"ao-team-group-tag","turnId":"t","text":"prompt"},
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
            self.assertEqual(body["provider"]["maxOutputTokens"], 0)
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
