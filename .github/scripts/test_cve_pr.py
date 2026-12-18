"""Tests for the CVE fix branch and pull request commands."""

import json
import subprocess
import tempfile
import unittest
from pathlib import Path

import cve_pr


def git(repo, *args):
    subprocess.run(["git", *args], cwd=repo, check=True, capture_output=True, text=True)


class BranchGuardTests(unittest.TestCase):
    def test_bot_branch_is_accepted(self):
        cve_pr.assert_bot_branch("cve/daily-autofix")

    def test_default_branches_are_rejected(self):
        for name in ("main", "master", "feature/cve", ""):
            with self.assertRaises(cve_pr.PolicyError):
                cve_pr.assert_bot_branch(name)

    def test_unexpected_paths_are_rejected(self):
        with self.assertRaises(cve_pr.PolicyError):
            cve_pr.guard_paths(["package-lock.json", "changelog.md"])

    def test_lockfile_paths_are_accepted(self):
        cve_pr.guard_paths(
            [
                "package-lock.json",
                "backend/package-lock.json",
                "portal/package.json",
            ]
        )

    def test_porcelain_parser(self):
        text = " M package-lock.json\n M backend/package-lock.json\n"
        self.assertEqual(
            cve_pr.parse_porcelain(text),
            ["package-lock.json", "backend/package-lock.json"],
        )

    def test_untracked_report_files_are_not_commit_candidates(self):
        text = " M package-lock.json\n?? cve-out/report.json\n?? cve-out/pr-body.md\n"
        self.assertEqual(cve_pr.parse_porcelain(text), ["package-lock.json"])

    def test_create_and_edit_commands(self):
        create = cve_pr.pr_command(None, "cve/daily-autofix", "main", "fix(deps): resolve reported CVEs", "body.md")
        self.assertEqual(create[:3], ["pr", "create", "--base"])
        self.assertIn("cve/daily-autofix", create)
        edit = cve_pr.pr_command(12, "cve/daily-autofix", "main", "fix(deps): resolve reported CVEs", "body.md")
        self.assertEqual(edit[:3], ["pr", "edit", "12"])

    def test_commit_message_uses_the_conventional_subject(self):
        message = cve_pr.commit_message("fix(deps): resolve reported CVEs", "body line")
        self.assertTrue(message.startswith("fix(deps): resolve reported CVEs\n\nbody line"))


class CommitTests(unittest.TestCase):
    def test_commit_moves_the_bot_branch_only(self):
        with tempfile.TemporaryDirectory() as tmp:
            repo = Path(tmp)
            git(repo, "init", "-b", "main")
            git(repo, "config", "user.email", "dev@example.com")
            git(repo, "config", "user.name", "Dev")
            (repo / "package-lock.json").write_text("{}\n")
            git(repo, "add", "package-lock.json")
            git(repo, "commit", "-m", "init")
            main_sha = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=repo, text=True).strip()
            lock = {"packages": {"node_modules/cross-spawn": {"version": "7.1.2"}}}
            (repo / "package-lock.json").write_text(json.dumps(lock) + "\n")

            sha = cve_pr.create_commit(
                repo,
                "cve/daily-autofix",
                "fix(deps): resolve reported CVEs",
                "Updated lockfiles.",
            )

            head = subprocess.check_output(["git", "rev-parse", "--abbrev-ref", "HEAD"], cwd=repo, text=True).strip()
            main_after = subprocess.check_output(["git", "rev-parse", "main"], cwd=repo, text=True).strip()
            self.assertEqual(head, "cve/daily-autofix")
            self.assertEqual(main_after, main_sha)
            self.assertNotEqual(sha, main_sha)
            subject = subprocess.check_output(["git", "log", "-1", "--format=%s"], cwd=repo, text=True).strip()
            self.assertEqual(subject, "fix(deps): resolve reported CVEs")


if __name__ == "__main__":
    unittest.main()
