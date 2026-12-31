"""Ensure failure reports are useful and do not archive model or file content."""
import importlib.util
import json
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location("acceptance", Path(__file__).with_name("fork-api-agent-acceptance.py"))
acceptance = importlib.util.module_from_spec(spec)
spec.loader.exec_module(acceptance)


class WorkflowEvidenceTest(unittest.TestCase):
    def test_records_individual_gate_and_links_without_content(self):
        def receipt(id_, **audit):
            return {"id": id_, "status": "completed", "text": "SECRET-PROMPT",
                    "response": "SECRET-PROSE" + acceptance.AUDIT_MARKER +
                    json.dumps({"proposals": {"fixture.txt": "SECRET-FILE"}, **audit}) + "\n```"}
        receipts = [
            receipt("a", checks={"git-diff-check": "failed"}, workspace="SECRET-PATH"),
            receipt("b", reviewReceipt="a", reviewGate="changes"),
            receipt("c", baseReceipt="a", reviewReceipt="b", checks={"git-diff-check": "passed"}),
            receipt("d", reviewReceipt="c", reviewGate="unverified"),
        ]
        result = acceptance.workflow_evidence(receipts)
        self.assertEqual(result["receiptCount"], 4)
        self.assertEqual([r["reviewGate"] for r in result["stages"]], ["absent-or-invalid", "changes", "absent-or-invalid", "unverified"])
        self.assertTrue(result["stages"][2]["baseReceiptMatchesInitial"])
        self.assertTrue(result["stages"][3]["reviewReceiptMatchesPrevious"])
        self.assertNotIn("SECRET", json.dumps(result))

    def test_missing_or_malformed_audit_is_captured(self):
        for response in ("", "SECRET", acceptance.AUDIT_MARKER+"broken\n```"):
            result = acceptance.workflow_evidence([{"status": "uncertain", "response": response}])
            self.assertFalse(result["stages"][0]["auditPresent"])
            self.assertFalse(result["stages"][0]["completed"])
            self.assertNotIn("SECRET", json.dumps(result))


if __name__ == "__main__":
    unittest.main()
