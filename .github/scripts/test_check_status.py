"""Tests for the merge gate that waits on dispatched test workflows."""

import unittest

import check_status


SHA = "abc123def456"
OTHER_SHA = "fff000111222"


def run(
    *,
    sha=SHA,
    event="workflow_dispatch",
    status="completed",
    conclusion="success",
    created="2026-12-24T13:40:00Z",
    url="https://example.test/run/1",
    run_id=1,
):
    return {
        "databaseId": run_id,
        "headSha": sha,
        "event": event,
        "status": status,
        "conclusion": conclusion,
        "createdAt": created,
        "url": url,
    }


def check(name, bucket, state):
    return {"name": name, "bucket": bucket, "state": state}


class CursorCheckTests(unittest.TestCase):
    def test_only_cursor_checks_are_not_a_pass(self):
        checks = [
            check("Cursor Security Agent: Security Reviewer", "pass", "success"),
            check("Cursor Approval Agent: Pull Request Router and Approver", "pass", "success"),
        ]
        self.assertFalse(check_status.pr_checks_allow_merge(checks))

    def test_missing_checks_are_not_a_pass(self):
        self.assertFalse(check_status.pr_checks_allow_merge([]))

    def test_required_workflow_success_allows_merge(self):
        checks = [
            check("Cursor Security Agent: Security Reviewer", "pass", "success"),
            check("Test, Build & Push", "pass", "success"),
            check("CodeQL", "pass", "success"),
        ]
        self.assertTrue(check_status.pr_checks_allow_merge(checks))

    def test_failed_required_workflow_blocks_merge(self):
        checks = [
            check("Cursor Approval Agent: Pull Request Router and Approver", "pass", "success"),
            check("Test, Build & Push", "fail", "failure"),
            check("CodeQL", "pass", "success"),
        ]
        self.assertFalse(check_status.pr_checks_allow_merge(checks))


class RunSelectionTests(unittest.TestCase):
    def test_selects_newest_dispatch_for_the_head_sha(self):
        runs = [
            run(created="2026-12-24T13:30:00Z", run_id=1, url="https://example.test/old"),
            run(created="2026-12-24T13:41:00Z", run_id=2, url="https://example.test/new"),
            run(sha=OTHER_SHA, created="2026-12-24T13:42:00Z", run_id=3),
            run(event="pull_request", created="2026-12-24T13:43:00Z", run_id=4),
        ]
        selected = check_status.select_dispatched_run(runs, SHA, "2026-12-24T13:39:00Z")
        self.assertEqual(selected["databaseId"], 2)

    def test_ignores_runs_created_before_dispatch(self):
        runs = [run(created="2026-12-24T13:10:00Z")]
        self.assertIsNone(check_status.select_dispatched_run(runs, SHA, "2026-12-24T13:39:00Z"))

    def test_success_passes_and_failure_fails(self):
        self.assertEqual(check_status.conclusion_state(run()), "pass")
        self.assertEqual(check_status.conclusion_state(run(conclusion="failure")), "fail")
        self.assertEqual(check_status.conclusion_state(run(status="in_progress", conclusion="")), "pending")
        self.assertEqual(check_status.conclusion_state(None), "missing")

    def test_empty_or_partial_gate_does_not_pass(self):
        self.assertEqual(check_status.gate_outcome({}), "fail")
        self.assertEqual(
            check_status.gate_outcome({"ci.yml": "pass", "codeql.yml": "missing"}),
            "pending",
        )
        self.assertEqual(
            check_status.gate_outcome({"ci.yml": "fail", "codeql.yml": "pending"}),
            "fail",
        )
        self.assertEqual(
            check_status.gate_outcome({"ci.yml": "pass", "codeql.yml": "pass"}),
            "pass",
        )


class GateWaitTests(unittest.TestCase):
    def test_waits_until_both_dispatched_runs_succeed(self):
        polls = {"ci.yml": 0, "codeql.yml": 0}

        def list_runs(workflow):
            polls[workflow] += 1
            if polls[workflow] == 1:
                return [run(status="queued", conclusion="", url=f"https://example.test/{workflow}")]
            return [run(url=f"https://example.test/{workflow}")]

        slept = []
        clock = {"now": 0.0}

        def sleep(seconds):
            slept.append(seconds)
            clock["now"] += seconds

        result = check_status.wait_for_dispatched_runs(
            list_runs,
            SHA,
            "2026-12-24T13:39:00Z",
            sleep,
            lambda: clock["now"],
            timeout_s=100,
            interval_s=30,
        )
        self.assertEqual(result["ci.yml"]["conclusion"], "success")
        self.assertEqual(result["codeql.yml"]["conclusion"], "success")
        self.assertEqual(slept, [30])

    def test_failed_run_stops_the_gate(self):
        def list_runs(workflow):
            if workflow == "ci.yml":
                return [run(conclusion="failure", url="https://example.test/ci")]
            return [run(status="in_progress", conclusion="")]

        with self.assertRaises(check_status.GateFailed) as raised:
            check_status.wait_for_dispatched_runs(
                list_runs,
                SHA,
                "2026-12-24T13:39:00Z",
                lambda seconds: None,
                lambda: 0.0,
                timeout_s=100,
                interval_s=30,
            )
        self.assertIn("Test, Build & Push", str(raised.exception))
        self.assertIn("failure", str(raised.exception))

    def test_missing_run_times_out(self):
        clock = {"now": 0.0}

        def sleep(seconds):
            clock["now"] += seconds

        with self.assertRaises(check_status.GateTimeout) as raised:
            check_status.wait_for_dispatched_runs(
                lambda workflow: [],
                SHA,
                "2026-12-24T13:39:00Z",
                sleep,
                lambda: clock["now"],
                timeout_s=50,
                interval_s=30,
            )
        self.assertIn("could not be found", str(raised.exception))


class GateExecutionTests(unittest.TestCase):
    def test_dispatch_failure_comments_and_does_not_merge(self):
        comments = []

        def dispatch(workflow, ref):
            raise check_status.GateFailed(f"could not start {workflow}")

        with self.assertRaises(check_status.GateFailed):
            check_status.enforce_merge_gate(
                pr_number="300",
                branch="cve/daily-autofix",
                head_sha=SHA,
                dispatch=dispatch,
                list_runs=lambda workflow: [],
                comment=lambda number, body: comments.append((number, body)),
                sleep=lambda seconds: None,
                monotonic=lambda: 0.0,
                now=lambda: "2026-12-24T13:39:00Z",
                timeout_s=10,
                interval_s=1,
            )
        self.assertEqual(comments[0][0], "300")
        self.assertIn("could not start", comments[0][1])
        self.assertIn("left open", comments[0][1])

    def test_successful_dispatch_does_not_comment(self):
        dispatched = []
        comments = []

        def dispatch(workflow, ref):
            dispatched.append((workflow, ref))

        check_status.enforce_merge_gate(
            pr_number="300",
            branch="cve/daily-autofix",
            head_sha=SHA,
            dispatch=dispatch,
            list_runs=lambda workflow: [run(url=f"https://example.test/{workflow}")],
            comment=lambda number, body: comments.append(body),
            sleep=lambda seconds: None,
            monotonic=lambda: 0.0,
            now=lambda: "2026-12-24T13:39:00Z",
            timeout_s=10,
            interval_s=1,
        )
        self.assertEqual(
            dispatched,
            [("ci.yml", "cve/daily-autofix"), ("codeql.yml", "cve/daily-autofix")],
        )
        self.assertEqual(comments, [])


if __name__ == "__main__":
    unittest.main()
