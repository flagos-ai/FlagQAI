import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace

from workspace_server.project_usage import ProjectUsage, ProjectConflict


class ProjectUsageTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name) / "state.db"
        self.settings = SimpleNamespace(harness_port=None, external_agent_port=None)
        self.meter = ProjectUsage(self.path, self.settings)
        self.addCleanup(self.meter.close)
        self.session = dict(id="one", backendId="agent", sessionId="native", cwd="/project", status="running")

    def activity(self, session, currency="USD"):
        return dict(session=session, task=dict(turn=1, startedAt=1000, messageId="m"),
                    usage=dict(turn=1, input=50, output=10, cacheRead=20,
                               cost=dict(amount=1, currency=currency, source="estimate")))

    def test_parallel_and_restart(self):
        self.meter.report("p", dict(tokens=200, currency="USD", amount=2))
        for cwd, currency in [("/project", "USD"), ("/checkout", "CNY")]:
            session = dict(self.session, cwd=cwd, id=currency)
            self.meter.admit("p", session, "m")
            activity = self.activity(session, currency)
            activity["task"].update(outcome="completed", endedAt=3000)
            self.meter.observe(activity)
            self.meter.observe(activity)
        self.meter.close()
        restarted = ProjectUsage(self.path, self.settings)
        self.addCleanup(restarted.close)
        result = restarted.report("p")
        self.assertEqual(result["ratio"], .8)
        self.assertEqual(result["elapsed"], 4000)
        self.assertEqual(result["tokens"], 160)
        self.assertEqual(len(result["sessions"]), 2)
        self.assertEqual([c["amount"] for c in result["charges"]], [1, 1])
        self.assertTrue(all(c["estimated"] for c in result["charges"]))
        self.assertEqual(restarted.report("other")["count"], 0)

    def test_guard_and_rebind(self):
        self.meter.report("p", dict(tokens=80))
        self.meter.admit("p", self.session, "m")
        activity = self.activity(self.session)
        activity["usage"]["turn"] = 2
        self.assertIsNone(self.meter.observe(activity))
        self.assertIsNone(self.meter.report("p")["tokens"])
        activity["usage"]["turn"] = 1
        new = dict(self.session, id="two")
        self.meter.rebind(new)
        self.assertIsNone(self.meter.observe(activity))
        self.assertEqual(self.meter.observe(self.activity(new)), 1)
        self.assertIsNone(self.meter.observe(self.activity(new)))
        with self.assertRaises(ProjectConflict):
            self.meter.admit("p", new, "m")
        with self.assertRaises(ProjectConflict):
            self.meter.admit("p", new, "next")
        with self.assertRaises(ProjectConflict):
            self.meter.admit("other", new, "m")
        self.meter.report("p", {})
        self.meter.admit("p", new, "next")
        self.meter.refused(new, "next")
        self.assertEqual(self.meter.report("p")["count"], 1)

    def test_refused_parallel_submission_does_not_unbind_live_work(self):
        self.meter.report("p", dict(currency="USD", amount=1))
        self.meter.admit("p", self.session, "m")
        self.meter.admit("p", self.session, "m")
        self.meter.admit("p", self.session, "other")
        self.meter.refused(self.session, "other")
        self.assertEqual(self.meter.report("p")["count"], 1)
        self.assertEqual(self.meter.observe(self.activity(self.session)), 1)

    def test_unknown_cost_and_elapsed_limit(self):
        self.meter.report("p", dict(seconds=2))
        self.meter.admit("p", self.session, "m")
        activity = self.activity(self.session)
        del activity["usage"]["cost"]
        activity["task"].update(endedAt=3000, outcome="completed")
        self.meter.observe(activity)
        report = self.meter.report("p")
        self.assertEqual(report["charges"], [])
        self.assertEqual(report["metric"], "seconds")
        self.assertEqual(report["ratio"], 1)
        for invalid in (dict(seconds=True), dict(tokens=-1), dict(amount=1), dict(currency="USD", amount=float("nan"))):
            with self.assertRaises(ValueError):
                self.meter.report("p", invalid)
