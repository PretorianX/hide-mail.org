"""Tests for npm advisory parsing, fix policy, and the CVE summary."""

import json
import tempfile
import unittest
from pathlib import Path

import cve_report


def audit_payload():
    return {
        "vulnerabilities": {
            "cross-spawn": {
                "severity": "critical",
                "fixAvailable": True,
                "via": [
                    {
                        "source": 1,
                        "name": "cross-spawn",
                        "title": "cross-spawn: Command injection",
                        "url": "https://github.com/advisories/GHSA-ghv9-86vm-4v8m",
                        "severity": "critical",
                    }
                ],
            },
            "react-scripts": {
                "severity": "moderate",
                "fixAvailable": {
                    "name": "react-scripts",
                    "version": "4.0.3",
                    "isSemVerMajor": True,
                },
                "via": ["webpack"],
            },
            "webpack": {
                "severity": "moderate",
                "fixAvailable": {
                    "name": "react-scripts",
                    "version": "4.0.3",
                    "isSemVerMajor": True,
                },
                "via": [
                    "something",
                    {
                        "source": 2,
                        "name": "webpack",
                        "title": "webpack major issue",
                        "url": "https://github.com/advisories/GHSA-w3gc-668g-rf8f",
                        "severity": "high",
                    },
                ],
            },
        }
    }


class ParseAuditTests(unittest.TestCase):
    def test_fix_command_never_uses_force(self):
        self.assertNotIn("--force", cve_report.FIX_COMMAND)
        self.assertIn("fix", cve_report.FIX_COMMAND)
        self.assertIn("--package-lock-only", cve_report.FIX_COMMAND)

    def test_classify_fix(self):
        self.assertEqual(cve_report.classify_fix(True), (True, False))
        self.assertEqual(cve_report.classify_fix(False), (False, False))
        self.assertEqual(
            cve_report.classify_fix({"version": "1.2.3", "isSemVerMajor": False}),
            (True, False),
        )
        self.assertEqual(
            cve_report.classify_fix({"version": "4.0.3", "isSemVerMajor": True}),
            (False, True),
        )

    def test_collects_advisories_and_marks_major_bumps(self):
        rows = cve_report.collect_advisories(audit_payload(), "root")
        by_ghsa = {row["ghsa"]: row for row in rows}
        self.assertEqual(set(by_ghsa), {"GHSA-ghv9-86vm-4v8m", "GHSA-w3gc-668g-rf8f"})
        self.assertTrue(by_ghsa["GHSA-ghv9-86vm-4v8m"]["auto_fix"])
        self.assertFalse(by_ghsa["GHSA-w3gc-668g-rf8f"]["auto_fix"])
        self.assertTrue(by_ghsa["GHSA-w3gc-668g-rf8f"]["semver_major"])
        self.assertEqual(by_ghsa["GHSA-w3gc-668g-rf8f"]["packages"], ["webpack"])

    def test_parse_npm_json_ignores_leading_notices(self):
        payload = cve_report.parse_npm_json('npm notice\n{"vulnerabilities": {}}\n')
        self.assertEqual(payload["vulnerabilities"], {})

    def test_cve_lookup_attaches_ids(self):
        rows = cve_report.collect_advisories(audit_payload(), "root")

        def lookup(ghsa):
            return {"GHSA-ghv9-86vm-4v8m": "CVE-2026-137199"}.get(ghsa)

        cve_report.attach_cves(rows, lookup)
        found = {row["ghsa"]: row["cve"] for row in rows}
        self.assertEqual(found["GHSA-ghv9-86vm-4v8m"], "CVE-2026-137199")
        self.assertIsNone(found["GHSA-w3gc-668g-rf8f"])

    def test_trees_to_fix_are_those_with_an_applicable_advisory(self):
        report = {
            "advisories": [
                {"tree": "root", "auto_fix": True},
                {"tree": "backend", "auto_fix": False},
                {"tree": "portal", "auto_fix": True},
            ]
        }
        self.assertEqual(cve_report.trees_to_fix(report), ["root", "portal"])

    def test_registry_error_is_not_a_clean_audit(self):
        def runner(_command, _cwd):
            payload = '{"error":{"code":"EAI_AGAIN","summary":"request failed"}}'
            return 1, payload, ""

        with self.assertRaises(cve_report.AuditError) as caught:
            cve_report.build_report(Path("."), False, audit_runner=runner, lookup=lambda _ghsa: None)
        self.assertIn("request failed", str(caught.exception))


class PolicyTests(unittest.TestCase):
    def setUp(self):
        self.package = {
            "name": "temp-mail-service",
            "scripts": {"test": "craco test"},
            "dependencies": {"react": "^19.0.0"},
            "overrides": {
                "js-yaml@3": "3.15.2",
                "js-yaml@4": "4.3.2",
                "uuid": "^11.1.1",
            },
        }
        self.lock = {
            "packages": {
                "": {"name": "temp-mail-service"},
                "node_modules/uuid": {"name": "uuid", "version": "11.1.1"},
                "node_modules/cross-spawn": {"name": "cross-spawn", "version": "7.0.6"},
            }
        }

    def test_lockfile_bump_is_allowed(self):
        after_lock = json.loads(json.dumps(self.lock))
        after_lock["packages"]["node_modules/cross-spawn"]["version"] = "7.1.2"
        cve_report.validate_tree_change("root", self.package, self.package, self.lock, after_lock)
        changes = cve_report.lock_changes("root", self.lock, after_lock)
        self.assertEqual(changes[0]["package"], "cross-spawn")
        self.assertEqual(changes[0]["from"], "7.0.6")
        self.assertEqual(changes[0]["to"], "7.1.2")

    def test_nested_package_names_keep_their_parent(self):
        before = {"packages": {}}
        after = {
            "packages": {
                "node_modules/@babel/core/node_modules/semver": {
                    "name": "semver",
                    "version": "7.8.6",
                }
            }
        }
        changes = cve_report.lock_changes("root", before, after)
        self.assertEqual(changes[0]["package"], "semver (under @babel/core)")
        self.assertEqual(changes[0]["from"], "added")

    def test_js_yaml_pin_change_is_rejected(self):
        after = json.loads(json.dumps(self.package))
        after["overrides"]["js-yaml@4"] = "4.9.9"
        with self.assertRaises(cve_report.PolicyError):
            cve_report.validate_tree_change("root", self.package, after, self.lock, self.lock)

    def test_uuid_major_bump_is_rejected(self):
        after = json.loads(json.dumps(self.package))
        after["overrides"]["uuid"] = "^12.0.0"
        with self.assertRaises(cve_report.PolicyError):
            cve_report.validate_tree_change("root", self.package, after, self.lock, self.lock)

    def test_backend_uuid_dependency_must_stay_on_11(self):
        before = {"dependencies": {"uuid": "^11.1.1"}, "scripts": {"start": "node server.js"}}
        after = {"dependencies": {"uuid": "^14.0.0"}, "scripts": {"start": "node server.js"}}
        lock = {"packages": {"node_modules/uuid": {"name": "uuid", "version": "11.1.1"}}}
        with self.assertRaises(cve_report.PolicyError):
            cve_report.validate_tree_change("backend", before, after, lock, lock)

    def test_script_edits_are_rejected(self):
        after = json.loads(json.dumps(self.package))
        after["scripts"]["test"] = "exit 0"
        with self.assertRaises(cve_report.PolicyError):
            cve_report.validate_tree_change("root", self.package, after, self.lock, self.lock)

    def test_apply_fixes_restores_nothing_on_success_and_reports_bumps(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            pkg_path = root / "package.json"
            lock_path = root / "package-lock.json"
            pkg_path.write_text(json.dumps(self.package))
            lock_path.write_text(json.dumps(self.lock))

            def npm(tree_dir):
                self.assertEqual(tree_dir, root)
                lock = json.loads(lock_path.read_text())
                lock["packages"]["node_modules/cross-spawn"]["version"] = "7.1.2"
                lock_path.write_text(json.dumps(lock))

            restored = []
            changes = cve_report.apply_fixes(root, ["root"], npm, restored.append)
            self.assertEqual(restored, [])
            self.assertEqual(changes[0]["to"], "7.1.2")

    def test_apply_fixes_rejects_policy_break_and_asks_for_restore(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "package.json").write_text(json.dumps(self.package))
            (root / "package-lock.json").write_text(json.dumps(self.lock))

            def npm(tree_dir):
                pkg = json.loads((tree_dir / "package.json").read_text())
                pkg["overrides"]["uuid"] = "^12.0.0"
                (tree_dir / "package.json").write_text(json.dumps(pkg))

            restored = []
            with self.assertRaises(cve_report.PolicyError):
                cve_report.apply_fixes(root, ["root"], npm, restored.append)
            self.assertEqual(restored, [root])


class SummaryTests(unittest.TestCase):
    def test_summary_lists_cves_pr_and_packages(self):
        report = {
            "dry_run": False,
            "advisories": [
                {
                    "tree": "root",
                    "severity": "critical",
                    "title": "cross-spawn: Command injection",
                    "url": "https://github.com/advisories/GHSA-ghv9-86vm-4v8m",
                    "ghsa": "GHSA-ghv9-86vm-4v8m",
                    "cve": "CVE-2026-137199",
                    "auto_fix": True,
                    "semver_major": False,
                    "packages": ["cross-spawn"],
                }
            ],
        }
        changes = [{"tree": "root", "package": "cross-spawn", "from": "7.0.6", "to": "7.1.2"}]
        pr = {"action": "opened", "number": 12, "url": "https://github.com/PretorianX/hide-mail.org/pull/12"}
        text = cve_report.render_summary(
            report,
            changes,
            pr,
            {"status": "passed", "detail": "all checks passed"},
            merged=True,
            event_name="schedule",
        )
        self.assertIn("CVE-2026-137199", text)
        self.assertIn("GHSA-ghv9-86vm-4v8m", text)
        self.assertIn("#12", text)
        self.assertIn("merged", text)
        self.assertIn("cross-spawn", text)
        self.assertIn("7.0.6", text)
        self.assertIn("7.1.2", text)

    def test_dry_run_summary_does_not_claim_a_pull_request(self):
        report = {"dry_run": True, "advisories": []}
        text = cve_report.render_summary(report, [], None, None, merged=False, event_name="workflow_dispatch")
        self.assertIn("dry run", text)
        self.assertIn("not opened", text)
        self.assertIn("Homepage check", text)

    def test_missing_fix_output_is_not_described_as_an_unchanged_lockfile(self):
        report = {"dry_run": False, "advisories": [{"auto_fix": True}], "trees_to_fix": ["root"]}
        text = cve_report.render_summary(
            report, [], None, None, merged=False, event_name="schedule", changes_recorded=False
        )
        self.assertIn("fix step did not finish", text)

    def test_changed_lockfile_without_a_pull_request_is_a_failed_publish(self):
        report = {"dry_run": False, "advisories": [{"auto_fix": True}], "trees_to_fix": ["root"]}
        changes = [{"tree": "root", "package": "cross-spawn", "from": "7.0.6", "to": "7.1.2"}]
        text = cve_report.render_summary(
            report, changes, None, None, merged=False, event_name="schedule", changes_recorded=True
        )
        self.assertIn("publish did not finish", text)


if __name__ == "__main__":
    unittest.main()
