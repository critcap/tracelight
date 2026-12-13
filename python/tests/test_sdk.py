import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from tracelight import record, replay, save


class TestTracelight(unittest.TestCase):
    def setUp(self):
        self.cases = [{"id": "case", "input": 42}]

    def test_roundtrip(self):
        calls = []

        def run(value, ctx):
            result = ctx.tool("lookup", {"id": value}, lambda: calls.append(value) or "ok")
            return ctx.generate("original", result, lambda m: {"text": m, "costUsd": 0.05})

        baseline = record(self.cases, run)
        trace = replay(baseline, run, model="new")["traces"][0]
        self.assertEqual(calls, [42])
        self.assertTrue(trace["steps"][0]["replayed"])
        self.assertEqual(trace["output"], "new")
        self.assertEqual(trace["costUsd"], 0.05)
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "base.json"
            save(path, baseline)
            self.assertEqual(json.loads(path.read_text()), baseline)
            with self.assertRaises(FileExistsError):
                save(path, baseline)

    def test_mismatch_and_error(self):
        base = record(self.cases, lambda value, ctx: ctx.mcp("first", {}, lambda: "ok"))
        result = replay(base, lambda value, ctx: ctx.mcp("other", {}, lambda: self.fail()))
        self.assertIn("does not match", result["traces"][0]["error"])

    def test_empty_and_duplicate_cases(self):
        for cases in ([], self.cases * 2):
            with self.assertRaises(ValueError):
                record(cases, lambda value, ctx: "ok")
