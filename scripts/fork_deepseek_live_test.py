import json
import unittest
from fork_deepseek_live import MARKER, PROVIDER, api_exchange, context_text, native_exchange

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
