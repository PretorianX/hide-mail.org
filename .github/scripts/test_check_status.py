"""Tests for waiting on pull request checks before a merge."""

import unittest

import check_status


def check(name, bucket, state):
    return {"name": name, "bucket": bucket, "state": state}


class DecisionTests(unittest.TestCase):
    def test_no_checks_is_pending(self):
        self.assertEqual(check_status.decision([]), "pending")

    def test_passing_and_skipped_checks_pass(self):
        checks = [
            check("Frontend Tests", "pass", "success"),
            check("CodeQL", "skipping", "skipped"),
        ]
        self.assertEqual(check_status.decision(checks), "pass")

    def test_pending_check_waits(self):
        checks = [
            check("Frontend Tests", "pass", "success"),
            check("Backend Tests", "pending", "in_progress"),
        ]
        self.assertEqual(check_status.decision(checks), "pending")

    def test_failed_check_fails(self):
        checks = [check("Frontend Tests", "fail", "failure")]
        self.assertEqual(check_status.decision(checks), "fail")

    def test_action_required_fails_closed(self):
        checks = [check("Frontend Tests", "fail", "action_required")]
        self.assertEqual(check_status.decision(checks), "fail")

    def test_parse_json_and_empty_report(self):
        self.assertEqual(check_status.parse_checks_output("[]\n", ""), [])
        self.assertEqual(
            check_status.parse_checks_output("", "no checks reported on the branch\n"),
            [],
        )
        with self.assertRaises(check_status.ChecksError):
            check_status.parse_checks_output("", "authentication failed")

    def test_wait_returns_when_checks_pass(self):
        states = [[], [check("CI", "pending", "queued")], [check("CI", "pass", "success")]]

        def fetch():
            return states.pop(0)

        slept = []
        clock = {"now": 0.0}

        def sleep(seconds):
            slept.append(seconds)
            clock["now"] += seconds

        result = check_status.wait_for_checks(
            fetch,
            sleep,
            lambda: clock["now"],
            timeout_s=100,
            interval_s=30,
        )
        self.assertEqual(result[0]["state"], "success")
        self.assertEqual(slept, [30, 30])

    def test_wait_times_out_while_pending(self):
        def fetch():
            return []

        clock = {"now": 0.0}

        def sleep(seconds):
            clock["now"] += seconds

        with self.assertRaises(check_status.ChecksTimeout):
            check_status.wait_for_checks(fetch, sleep, lambda: clock["now"], timeout_s=50, interval_s=30)

    def test_failure_detail_names_the_check(self):
        detail = check_status.format_checks([check("Frontend Tests", "fail", "failure")])
        self.assertIn("Frontend Tests", detail)
        self.assertIn("failure", detail)


if __name__ == "__main__":
    unittest.main()
