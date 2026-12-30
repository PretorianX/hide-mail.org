"""Dispatch required test workflows and merge only after those runs succeed."""

import json
import os
import subprocess
import sys
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path

from github_output import set_output


REQUIRED_WORKFLOWS = (
    {"file": "ci.yml", "name": "Test, Build & Push"},
    {"file": "codeql.yml", "name": "CodeQL"},
)
REQUIRED_CHECK_NAMES = tuple(item["name"] for item in REQUIRED_WORKFLOWS)
WORKFLOW_NAMES = {item["file"]: item["name"] for item in REQUIRED_WORKFLOWS}


class GateError(RuntimeError):
    pass


class GateFailed(GateError):
    pass


class GateTimeout(GateError):
    pass


def _parse_time(value):
    return datetime.fromisoformat(value.replace("Z", "+00:00"))


def _check_matches(name, required):
    return name == required or name.startswith(required + " /")


def pr_checks_allow_merge(checks):
    """Cursor-only or missing required workflow checks must not authorize a merge."""
    if not checks:
        return False
    for required in REQUIRED_CHECK_NAMES:
        matched = [item for item in checks if _check_matches(item.get("name") or "", required)]
        if not matched:
            return False
        for item in matched:
            bucket = (item.get("bucket") or "").lower()
            state = (item.get("state") or "").lower()
            if bucket == "fail" or state in {"failure", "cancelled", "timed_out", "action_required"}:
                return False
            if bucket not in {"pass", "skipping"} and state not in {"success", "skipped"}:
                return False
    return True


def select_dispatched_run(runs, head_sha, not_before):
    started = _parse_time(not_before) - timedelta(minutes=2)
    matched = []
    for item in runs:
        if item.get("headSha") != head_sha:
            continue
        if item.get("event") != "workflow_dispatch":
            continue
        created = item.get("createdAt")
        if not created or _parse_time(created) < started:
            continue
        matched.append(item)
    if not matched:
        return None
    matched.sort(key=lambda item: item.get("createdAt") or "")
    return matched[-1]


def conclusion_state(run):
    if run is None:
        return "missing"
    status = (run.get("status") or "").lower()
    if status != "completed":
        return "pending"
    if (run.get("conclusion") or "").lower() == "success":
        return "pass"
    return "fail"


def gate_outcome(states):
    if not states or set(states) != {item["file"] for item in REQUIRED_WORKFLOWS}:
        return "fail"
    values = list(states.values())
    if any(value == "fail" for value in values):
        return "fail"
    if any(value in {"pending", "missing"} for value in values):
        return "pending"
    if all(value == "pass" for value in values):
        return "pass"
    return "fail"


def format_run(workflow, run, state):
    name = WORKFLOW_NAMES.get(workflow, workflow)
    if run is None:
        return f"{name}: could not be found"
    conclusion = run.get("conclusion") or run.get("status") or state
    url = run.get("url") or ""
    detail = f"{name}: {conclusion}"
    if url:
        detail = f"{detail} ({url})"
    return detail


def wait_for_dispatched_runs(list_runs, head_sha, not_before, sleep, monotonic, timeout_s, interval_s):
    start = monotonic()
    latest = {}
    while True:
        states = {}
        for item in REQUIRED_WORKFLOWS:
            workflow = item["file"]
            selected = select_dispatched_run(list_runs(workflow), head_sha, not_before)
            latest[workflow] = selected
            states[workflow] = conclusion_state(selected)
        outcome = gate_outcome(states)
        if outcome == "pass":
            return latest
        detail = "; ".join(format_run(workflow, latest[workflow], states[workflow]) for workflow in states)
        if outcome == "fail":
            raise GateFailed(detail)
        if monotonic() - start >= timeout_s:
            missing = [workflow for workflow, state in states.items() if state == "missing"]
            if missing:
                raise GateTimeout(f"dispatched run could not be found: {detail}")
            raise GateTimeout(detail or "dispatched runs still pending")
        sleep(interval_s)


def failure_comment(head_sha, detail):
    return (
        "Daily CVE check did not merge this pull request.\n\n"
        f"The merge gate requires `workflow_dispatch` runs of Test, Build & Push and CodeQL "
        f"on `{head_sha}` to conclude success.\n\n"
        f"{detail}\n\n"
        "The pull request was left open."
    )


def enforce_merge_gate(
    pr_number,
    branch,
    head_sha,
    dispatch,
    list_runs,
    comment,
    sleep,
    monotonic,
    now,
    timeout_s,
    interval_s,
):
    not_before = now()
    try:
        for item in REQUIRED_WORKFLOWS:
            try:
                dispatch(item["file"], branch)
            except GateError:
                raise
            except Exception as exc:
                raise GateFailed(f"could not start {item['name']}: {exc}") from exc
        return wait_for_dispatched_runs(
            list_runs,
            head_sha,
            not_before,
            sleep,
            monotonic,
            timeout_s,
            interval_s,
        )
    except GateError as exc:
        comment(pr_number, failure_comment(head_sha, str(exc)))
        raise


def _gh(args):
    completed = subprocess.run(["gh", *args], capture_output=True, text=True)
    if completed.returncode != 0:
        raise GateFailed(completed.stderr.strip() or completed.stdout.strip() or "gh command failed")
    return completed.stdout


def dispatch_workflow(workflow, ref):
    _gh(["workflow", "run", workflow, "--ref", ref])


def list_workflow_runs(workflow, head_sha):
    stdout = _gh(
        [
            "run",
            "list",
            "--workflow",
            workflow,
            "--commit",
            head_sha,
            "--limit",
            "20",
            "--json",
            "databaseId,status,conclusion,headSha,event,createdAt,url",
        ]
    )
    try:
        data = json.loads(stdout or "[]")
    except json.JSONDecodeError as exc:
        raise GateFailed("unexpected workflow run payload") from exc
    if not isinstance(data, list):
        raise GateFailed("unexpected workflow run payload")
    return data


def comment_pr(pr_number, body):
    _gh(["pr", "comment", str(pr_number), "--body", body])


def _utc_now():
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def _write_result(payload):
    path = Path("cve-out/checks.json")
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload, indent=2) + "\n")


def main():
    pr_number = os.environ["PR_NUMBER"]
    branch = os.environ["FIX_BRANCH"]
    head_sha = os.environ["HEAD_SHA"]
    timeout_s = int(os.environ.get("WAIT_SECONDS", "5400"))
    interval_s = int(os.environ.get("WAIT_INTERVAL", "30"))
    try:
        runs = enforce_merge_gate(
            pr_number=pr_number,
            branch=branch,
            head_sha=head_sha,
            dispatch=dispatch_workflow,
            list_runs=lambda workflow: list_workflow_runs(workflow, head_sha),
            comment=comment_pr,
            sleep=time.sleep,
            monotonic=time.monotonic,
            now=_utc_now,
            timeout_s=timeout_s,
            interval_s=interval_s,
        )
    except GateError as exc:
        detail = str(exc)
        _write_result({"status": "failed", "detail": detail})
        set_output("status", "failed")
        set_output("detail", detail)
        print(detail, file=sys.stderr)
        sys.exit(1)
    detail = "; ".join(
        format_run(workflow, runs[workflow], "pass") for workflow in runs
    )
    _write_result({"status": "passed", "detail": detail})
    set_output("status", "passed")
    set_output("detail", detail)


if __name__ == "__main__":
    main()
