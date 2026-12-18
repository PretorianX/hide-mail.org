"""Wait until a pull request's checks pass, then let the workflow merge it."""

import json
import os
import subprocess
import sys
import time
from pathlib import Path

from github_output import set_output


FAIL_STATES = {
    "failure",
    "action_required",
    "cancelled",
    "timed_out",
    "startup_failure",
    "stale",
}
FAIL_BUCKETS = {"fail", "cancel"}
PASS_BUCKETS = {"pass", "skipping"}


class ChecksError(RuntimeError):
    pass


class ChecksFailed(ChecksError):
    pass


class ChecksTimeout(ChecksError):
    pass


def decision(checks):
    if not checks:
        return "pending"
    for item in checks:
        state = (item.get("state") or "").lower()
        bucket = (item.get("bucket") or "").lower()
        if state in FAIL_STATES or bucket in FAIL_BUCKETS:
            return "fail"
    for item in checks:
        bucket = (item.get("bucket") or "").lower()
        if bucket not in PASS_BUCKETS:
            return "pending"
    return "pass"


def parse_checks_output(stdout, stderr):
    start = stdout.find("[")
    if start >= 0:
        try:
            data = json.loads(stdout[start:])
        except json.JSONDecodeError as exc:
            raise ChecksError("unexpected checks payload") from exc
        if not isinstance(data, list):
            raise ChecksError("unexpected checks payload")
        return data
    combined = f"{stdout}\n{stderr}".lower()
    if "no checks reported" in combined:
        return []
    raise ChecksError(stderr.strip() or stdout.strip() or "gh pr checks failed")


def format_checks(checks):
    if not checks:
        return "no checks reported"
    return ", ".join(f"{item.get('name')}: {item.get('state')}" for item in checks)


def wait_for_checks(fetch, sleep, monotonic, timeout_s, interval_s):
    start = monotonic()
    last = []
    while True:
        last = fetch()
        state = decision(last)
        if state == "pass":
            return last
        if state == "fail":
            raise ChecksFailed(format_checks(last))
        if monotonic() - start >= timeout_s:
            raise ChecksTimeout(format_checks(last) or "checks still pending")
        sleep(interval_s)


def fetch_checks(pr_number):
    completed = subprocess.run(
        ["gh", "pr", "checks", str(pr_number), "--json", "name,state,bucket,link"],
        capture_output=True,
        text=True,
    )
    return parse_checks_output(completed.stdout, completed.stderr)


def _write_checks(payload):
    path = Path("cve-out/checks.json")
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload, indent=2) + "\n")


def main():
    pr_number = os.environ["PR_NUMBER"]
    timeout_s = int(os.environ.get("WAIT_SECONDS", "5400"))
    interval_s = int(os.environ.get("WAIT_INTERVAL", "30"))
    try:
        wait_for_checks(
            lambda: fetch_checks(pr_number),
            time.sleep,
            time.monotonic,
            timeout_s,
            interval_s,
        )
    except (ChecksFailed, ChecksTimeout) as exc:
        detail = str(exc)
        _write_checks({"status": "failed", "detail": detail})
        set_output("status", "failed")
        set_output("detail", detail)
        print(detail, file=sys.stderr)
        sys.exit(1)
    _write_checks({"status": "passed", "detail": "all checks passed"})
    set_output("status", "passed")
    set_output("detail", "all checks passed")


if __name__ == "__main__":
    main()
