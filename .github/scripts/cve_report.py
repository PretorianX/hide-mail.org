"""Parse npm audit output and apply lockfile fixes that stay in range.

The daily workflow uses this module to report advisories, reject semver-major
bumps, and keep the backend uuid 11.x line and the split js-yaml pins.
"""

import argparse
import json
import os
import re
import subprocess
import sys
from pathlib import Path

from github_output import set_output, write_step_summary


TREE_DIRS = {
    "root": ".",
    "backend": "backend",
    "portal": "portal",
}

ALLOWED_PATHS = frozenset(
    {
        "package.json",
        "package-lock.json",
        "backend/package.json",
        "backend/package-lock.json",
        "portal/package.json",
        "portal/package-lock.json",
    }
)

AUDIT_COMMAND = ["npm", "audit", "--json", "--package-lock-only"]
FIX_COMMAND = ["npm", "audit", "fix", "--package-lock-only"]

MUTABLE_PACKAGE_KEYS = {"dependencies", "devDependencies", "overrides"}
SEVERITY_ORDER = {"critical": 0, "high": 1, "moderate": 2, "low": 3, "info": 4}
_VERSION_RE = re.compile(r"(\d+)\.")
_GHSA_RE = re.compile(r"GHSA-[0-9a-z]{4}-[0-9a-z]{4}-[0-9a-z]{4}", re.IGNORECASE)


class AuditError(RuntimeError):
    pass


class PolicyError(RuntimeError):
    pass


class CveLookupError(RuntimeError):
    pass


def classify_fix(fix_available):
    """Return (auto_fix, semver_major) for one npm fixAvailable value."""
    if fix_available is True:
        return True, False
    if isinstance(fix_available, dict):
        major = bool(fix_available.get("isSemVerMajor"))
        return (not major), major
    return False, False


def parse_npm_json(stdout):
    start = stdout.find("{")
    if start < 0:
        raise AuditError("npm audit did not return JSON")
    try:
        return json.loads(stdout[start:])
    except json.JSONDecodeError as exc:
        raise AuditError("npm audit returned invalid JSON") from exc


def collect_advisories(payload, tree):
    grouped = {}
    for package, info in (payload.get("vulnerabilities") or {}).items():
        if not isinstance(info, dict):
            continue
        auto_fix, semver_major = classify_fix(info.get("fixAvailable"))
        for via in info.get("via") or []:
            if not isinstance(via, dict):
                continue
            url = via.get("url") or ""
            match = _GHSA_RE.search(url)
            ghsa = match.group(0) if match else None
            key = ghsa or f"{package}:{via.get('title') or url}"
            row = grouped.get(key)
            if row is None:
                row = {
                    "tree": tree,
                    "severity": (via.get("severity") or info.get("severity") or "unknown").lower(),
                    "title": via.get("title") or package,
                    "url": url,
                    "ghsa": ghsa,
                    "cve": None,
                    "auto_fix": False,
                    "semver_major": False,
                    "packages": [],
                }
                grouped[key] = row
            if package not in row["packages"]:
                row["packages"].append(package)
            row["auto_fix"] = row["auto_fix"] or auto_fix
            row["semver_major"] = row["semver_major"] or semver_major
    return list(grouped.values())


def attach_cves(rows, lookup):
    cache = {}
    for row in rows:
        ghsa = row.get("ghsa")
        if not ghsa:
            row["cve"] = None
            continue
        if ghsa not in cache:
            cache[ghsa] = lookup(ghsa)
        row["cve"] = cache[ghsa]


def trees_to_fix(report):
    ordered = []
    for row in report.get("advisories") or []:
        tree = row.get("tree")
        if row.get("auto_fix") and tree not in ordered:
            ordered.append(tree)
    return ordered


def tree_path(repo, tree):
    relative = TREE_DIRS[tree]
    if relative == ".":
        return repo
    return repo / relative


def spec_major(spec):
    match = _VERSION_RE.search(spec or "")
    if not match:
        return None
    return int(match.group(1))


def js_yaml_overrides(package):
    overrides = package.get("overrides") or {}
    return {
        key: value
        for key, value in overrides.items()
        if key == "js-yaml" or str(key).startswith("js-yaml@")
    }


def uuid_lock_versions(lock):
    versions = []
    for path, meta in (lock.get("packages") or {}).items():
        if not isinstance(meta, dict):
            continue
        name = meta.get("name") or ""
        if name == "uuid" or path == "node_modules/uuid" or str(path).endswith("/node_modules/uuid"):
            version = meta.get("version")
            if isinstance(version, str):
                versions.append(version)
    return versions


def _assert_uuid_11(spec, *, required, label):
    if spec is None:
        if required:
            raise PolicyError(f"{label} is missing")
        return
    if spec_major(spec) != 11:
        raise PolicyError(f"{label} must stay on 11.x, found {spec}")


def assert_manifest_shape(before, after):
    keys = set(before) | set(after)
    for key in keys - MUTABLE_PACKAGE_KEYS:
        if before.get(key) != after.get(key):
            raise PolicyError(f"package.json field {key} changed")


def validate_tree_change(tree, before_pkg, after_pkg, before_lock, after_lock):
    assert_manifest_shape(before_pkg, after_pkg)
    if js_yaml_overrides(before_pkg) != js_yaml_overrides(after_pkg):
        raise PolicyError(f"{tree} js-yaml overrides changed")

    before_overrides = before_pkg.get("overrides") or {}
    after_overrides = after_pkg.get("overrides") or {}
    _assert_uuid_11(
        after_overrides.get("uuid"),
        required="uuid" in before_overrides,
        label=f"{tree} uuid override",
    )
    if before_overrides.get("uuid") is not None and after_overrides.get("uuid") != before_overrides.get("uuid"):
        if spec_major(after_overrides.get("uuid") or "") != 11:
            raise PolicyError(f"{tree} uuid override changed")

    before_deps = before_pkg.get("dependencies") or {}
    after_deps = after_pkg.get("dependencies") or {}
    _assert_uuid_11(
        after_deps.get("uuid"),
        required=tree == "backend" or "uuid" in before_deps,
        label=f"{tree} uuid dependency",
    )

    for version in uuid_lock_versions(after_lock):
        if spec_major(version) != 11:
            raise PolicyError(f"{tree} resolved uuid must stay on 11.x, found {version}")
    # before_lock is part of the contract so callers can pass the snapshot.
    _ = before_lock


def display_name(path, name):
    top = f"node_modules/{name}"
    if path == top:
        return name
    suffix = f"node_modules/{name}"
    if path.endswith(suffix):
        prefix = path[: -len(suffix)]
        prefix = prefix.removeprefix("node_modules/").removesuffix("/")
        if prefix.endswith("/node_modules"):
            prefix = prefix[: -len("/node_modules")]
        if prefix:
            return f"{name} (under {prefix})"
    return name


def lock_index(lock):
    found = {}
    for path, meta in (lock.get("packages") or {}).items():
        if not path or not isinstance(meta, dict):
            continue
        version = meta.get("version")
        if not isinstance(version, str):
            continue
        name = meta.get("name")
        if not isinstance(name, str) or not name:
            name = path.split("node_modules/")[-1]
        found[path] = (name, version)
    return found


def lock_changes(tree, before_lock, after_lock):
    before = lock_index(before_lock)
    after = lock_index(after_lock)
    rows = []
    for path in sorted(set(before) | set(after)):
        old = before.get(path)
        new = after.get(path)
        if old == new:
            continue
        name = (new or old)[0]
        rows.append(
            {
                "tree": tree,
                "package": display_name(path, name),
                "from": old[1] if old else "added",
                "to": new[1] if new else "removed",
            }
        )
    return rows


def manifest_changes(tree, before_pkg, after_pkg):
    rows = []
    for field in ("dependencies", "devDependencies"):
        before = before_pkg.get(field) or {}
        after = after_pkg.get(field) or {}
        for name in sorted(set(before) | set(after)):
            if before.get(name) == after.get(name):
                continue
            rows.append(
                {
                    "tree": tree,
                    "package": f"{name} ({field})",
                    "from": before.get(name) or "added",
                    "to": after.get(name) or "removed",
                }
            )
    return rows


def _read_json(path):
    return json.loads(path.read_text())


def apply_fixes(repo, trees, npm_runner, restore):
    repo = Path(repo)
    snapshots = {}
    for tree in trees:
        directory = tree_path(repo, tree)
        snapshots[tree] = (
            _read_json(directory / "package.json"),
            _read_json(directory / "package-lock.json"),
        )
    for tree in trees:
        npm_runner(tree_path(repo, tree))

    changes = []
    try:
        for tree in trees:
            directory = tree_path(repo, tree)
            before_pkg, before_lock = snapshots[tree]
            after_pkg = _read_json(directory / "package.json")
            after_lock = _read_json(directory / "package-lock.json")
            validate_tree_change(tree, before_pkg, after_pkg, before_lock, after_lock)
            changes.extend(lock_changes(tree, before_lock, after_lock))
            changes.extend(manifest_changes(tree, before_pkg, after_pkg))
    except PolicyError:
        restore(repo)
        raise
    return changes


def run_command(command, cwd):
    completed = subprocess.run(
        command,
        cwd=cwd,
        capture_output=True,
        text=True,
    )
    return completed.returncode, completed.stdout, completed.stderr


def gh_cve_lookup(ghsa):
    code, stdout, stderr = run_command(
        ["gh", "api", f"/advisories/{ghsa}", "--jq", ".cve_id"],
        Path("."),
    )
    if code != 0:
        raise CveLookupError(stderr.strip() or f"gh api exited {code} for {ghsa}")
    cve = stdout.strip()
    if not cve or cve == "null":
        return None
    return cve


def build_report(repo, dry_run, audit_runner=None, lookup=None):
    repo = Path(repo)
    runner = audit_runner or run_command
    resolve = lookup or gh_cve_lookup
    advisories = []
    failed = []

    def cached_lookup(ghsa):
        try:
            return resolve(ghsa)
        except CveLookupError as exc:
            failed.append(ghsa)
            print(f"CVE lookup failed for {ghsa}: {exc}", file=sys.stderr)
            return None

    for tree in TREE_DIRS:
        code, stdout, stderr = runner(AUDIT_COMMAND, tree_path(repo, tree))
        if code not in (0, 1):
            raise AuditError(stderr.strip() or f"npm audit exited {code} in {tree}")
        payload = parse_npm_json(stdout)
        if "vulnerabilities" not in payload:
            error = payload.get("error")
            detail = error.get("summary") if isinstance(error, dict) else ""
            raise AuditError(detail or stderr.strip() or f"npm audit failed in {tree}")
        advisories.extend(collect_advisories(payload, tree))

    attach_cves(advisories, cached_lookup)
    advisories.sort(
        key=lambda row: (
            SEVERITY_ORDER.get(row["severity"], 9),
            row["tree"],
            row["title"],
        )
    )
    report = {
        "dry_run": dry_run,
        "advisories": advisories,
        "cve_lookup_failed": failed,
    }
    report["trees_to_fix"] = trees_to_fix(report)
    return report


def _cell(value):
    text = "n/a" if value is None or value == "" else str(value)
    return text.replace("\r", " ").replace("\n", " ").replace("|", "\\|")


def _action_label(advisory):
    if advisory.get("auto_fix"):
        return "apply"
    if advisory.get("semver_major"):
        return "not applied (major bump)"
    return "not applied (no fix)"


def _advisory_link(advisory):
    ghsa = advisory.get("ghsa")
    url = advisory.get("url")
    if ghsa and url:
        return f"[{ghsa}]({url})"
    return url or "n/a"


def advisory_table(advisories):
    lines = [
        "| Tree | Severity | CVE | Advisory | Action |",
        "| --- | --- | --- | --- | --- |",
    ]
    if not advisories:
        lines.append("| n/a | n/a | n/a | none | n/a |")
        return lines
    for row in advisories:
        lines.append(
            "| {tree} | {severity} | {cve} | {link} | {action} |".format(
                tree=_cell(row.get("tree")),
                severity=_cell(row.get("severity")),
                cve=_cell(row.get("cve")),
                link=_cell(_advisory_link(row)),
                action=_cell(_action_label(row)),
            )
        )
    return lines


def package_table(changes):
    lines = [
        "| Tree | Package | From | To |",
        "| --- | --- | --- | --- |",
    ]
    if not changes:
        lines.append("| n/a | none | n/a | n/a |")
        return lines
    for row in changes:
        lines.append(
            "| {tree} | {package} | {old} | {new} |".format(
                tree=_cell(row.get("tree")),
                package=_cell(row.get("package")),
                old=_cell(row.get("from")),
                new=_cell(row.get("to")),
            )
        )
    return lines


def _pr_line(report, pr, checks, merged, changes, changes_recorded):
    if report.get("dry_run"):
        return "not opened (dry run)"
    if pr and pr.get("action") == "error":
        return f"not opened ({pr.get('detail') or 'publish failed'})"
    if pr and pr.get("number"):
        number = pr.get("number")
        url = pr.get("url")
        link = f"[#{number}]({url})" if url else f"#{number}"
        if merged:
            return f"{link} merged"
        if checks and checks.get("status") == "failed":
            return f"{link} opened, not merged ({checks.get('detail')})"
        return f"{link} {pr.get('action')}, not merged"
    if not report.get("trees_to_fix"):
        return "not opened (no fixable advisory)"
    if not changes_recorded:
        return "not opened (fix step did not finish)"
    if changes:
        return "not opened (publish did not finish)"
    return "not opened (lockfile unchanged)"


def _homepage_line(event_name, merged):
    if event_name == "workflow_dispatch" or merged:
        return "see Homepage section"
    return "not run"


def render_summary(report, changes, pr, checks, *, merged, event_name, changes_recorded=True):
    advisories = report.get("advisories") or []
    fixable = sum(1 for row in advisories if row.get("auto_fix"))
    mode = "dry run" if report.get("dry_run") else "apply"
    lines = [
        "## Daily CVE check",
        "",
        "| | |",
        "| --- | --- |",
        f"| Mode | {mode} |",
        f"| Advisories | {len(advisories)} |",
        f"| Fixable without a major bump | {fixable} |",
        f"| Pull request | {_pr_line(report, pr, checks, merged, changes, changes_recorded)} |",
        f"| Homepage check | {_homepage_line(event_name, merged)} |",
        "",
        "### Advisories",
        "",
        *advisory_table(advisories),
        "",
        "### Packages updated",
        "",
        *package_table(changes or []),
        "",
    ]
    failed = report.get("cve_lookup_failed") or []
    if failed:
        lines.append(f"CVE id lookup failed for: {', '.join(failed)}.")
        lines.append("")
    return "\n".join(lines)


def render_pr_body(report, changes):
    lines = [
        "Automated daily CVE check.",
        "",
        "Lockfiles were updated with `npm audit fix --package-lock-only` for advisories that can be fixed inside the current version ranges.",
        "Semver-major updates are listed and were not applied.",
        "Backend `uuid` stays on 11.x. The separate `js-yaml@3` and `js-yaml@4` pins are unchanged.",
        "",
        "### Advisories",
        "",
        *advisory_table(report.get("advisories") or []),
        "",
        "### Packages updated",
        "",
        *package_table(changes or []),
        "",
    ]
    return "\n".join(lines)


def git_restore(repo):
    subprocess.run(
        ["git", "checkout", "--", *sorted(ALLOWED_PATHS)],
        cwd=repo,
        check=True,
    )


def _write_json(path, payload):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload, indent=2) + "\n")


def _load_json(path):
    file = Path(path)
    if not file.exists():
        return None
    return json.loads(file.read_text())


def audit_main(repo, out, dry_run):
    report = build_report(repo, dry_run)
    _write_json(Path(out), report)
    set_output("fixable", "true" if report["trees_to_fix"] else "false")
    set_output("dry_run", "true" if dry_run else "false")
    print(
        f"advisories={len(report['advisories'])} "
        f"fixable_trees={','.join(report['trees_to_fix']) or 'none'}"
    )


def _real_npm_fix(tree_dir):
    code, _stdout, stderr = run_command(FIX_COMMAND, tree_dir)
    if code not in (0, 1):
        raise AuditError(stderr.strip() or f"npm audit fix exited {code}")
    if stderr.strip():
        print(stderr, file=sys.stderr)


def fix_main(repo, report_path, out):
    report = json.loads(Path(report_path).read_text())
    trees = report.get("trees_to_fix") or []
    if report.get("dry_run"):
        raise PolicyError("refusing to apply fixes during a dry run")
    changes = apply_fixes(repo, trees, _real_npm_fix, git_restore) if trees else []
    _write_json(Path(out), {"packages": changes})
    set_output("changed", "true" if changes else "false")
    print(f"package_updates={len(changes)}")


def summary_main(event_name):
    report = _load_json("cve-out/report.json")
    if report is None:
        write_step_summary("## Daily CVE check\n\nAudit did not complete.\n")
        return
    changes_doc = _load_json("cve-out/changes.json")
    pr = _load_json("cve-out/pr.json")
    checks = _load_json("cve-out/checks.json")
    merge = _load_json("cve-out/merge.json") or {}
    changes_recorded = isinstance(changes_doc, dict)
    changes = changes_doc.get("packages", []) if changes_recorded else []
    text = render_summary(
        report,
        changes,
        pr,
        checks,
        merged=bool(merge.get("merged")),
        event_name=event_name,
        changes_recorded=changes_recorded,
    )
    write_step_summary(text)


def main(argv=None):
    parser = argparse.ArgumentParser()
    sub = parser.add_subparsers(dest="command", required=True)

    audit = sub.add_parser("audit")
    audit.add_argument("--repo", default=".")
    audit.add_argument("--out", default="cve-out/report.json")
    audit.add_argument("--dry-run", action="store_true")

    fix = sub.add_parser("fix")
    fix.add_argument("--repo", default=".")
    fix.add_argument("--report", default="cve-out/report.json")
    fix.add_argument("--out", default="cve-out/changes.json")

    summary = sub.add_parser("summary")
    summary.add_argument("--event-name", default=os.environ.get("GITHUB_EVENT_NAME", ""))

    args = parser.parse_args(argv)
    if args.command == "audit":
        audit_main(Path(args.repo), args.out, args.dry_run)
        return
    if args.command == "fix":
        fix_main(Path(args.repo), args.report, args.out)
        return
    summary_main(args.event_name)


if __name__ == "__main__":
    main()
