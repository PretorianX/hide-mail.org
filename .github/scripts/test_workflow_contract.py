"""The workflow file stays aligned with the daily CVE check contract."""

import unittest
from pathlib import Path


WORKFLOW = Path(__file__).resolve().parents[1] / "workflows" / "daily-cve-check.yml"


class WorkflowContractTests(unittest.TestCase):
    def setUp(self):
        self.text = WORKFLOW.read_text()

    def test_schedule_dispatch_and_homepage(self):
        self.assertIn("0 6 * * *", self.text)
        self.assertIn("workflow_dispatch:", self.text)
        self.assertIn("dry_run:", self.text)
        self.assertIn("vars.HOMEPAGE_URL", self.text)
        self.assertIn("https://hide-mail.org", self.text)
        self.assertIn("GITHUB_STEP_SUMMARY", self.text)

    def test_merge_waits_for_checks_and_uses_the_cve_subject(self):
        self.assertIn("gh pr merge", self.text)
        self.assertIn("fix(deps): resolve reported CVEs", self.text)
        self.assertIn("cve/daily-autofix", self.text)
        self.assertIn("HEAD_SHA: ${{ steps.pr.outputs.sha }}", self.text)
        self.assertIn("python3 .github/scripts/check_status.py", self.text)
        self.assertNotIn("--force", self.text)
        self.assertNotIn("npm audit fix --force", self.text)

    def test_required_workflows_can_be_dispatched(self):
        workflows = Path(__file__).resolve().parents[1] / "workflows"
        for name in ("ci.yml", "codeql.yml"):
            text = (workflows / name).read_text()
            self.assertIn("workflow_dispatch:", text)

    def test_autofix_dispatch_builds_without_publishing_images(self):
        text = (Path(__file__).resolve().parents[1] / "workflows" / "ci.yml").read_text()
        publish = (
            "github.event_name == 'push' || (github.event_name == 'workflow_dispatch' "
            "&& github.ref == format('refs/heads/{0}', github.event.repository.default_branch))"
        )
        self.assertIn(publish, text)
        self.assertNotIn("push: ${{ github.event_name != 'pull_request' }}", text)

    def test_push_trigger_recognizes_the_merge_commit(self):
        self.assertIn("startsWith(github.event.head_commit.message, 'fix(deps): resolve reported CVEs')", self.text)

    def test_scan_uses_the_default_branch_and_starts_the_image_build(self):
        self.assertIn("ref: ${{ github.event.repository.default_branch }}", self.text)
        self.assertIn("gh workflow run ci.yml --ref", self.text)
        self.assertIn("actions: write", self.text)


if __name__ == "__main__":
    unittest.main()
