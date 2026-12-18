"""Commit lockfile fixes onto the bot branch and open or update the pull request."""

import json
import os
import subprocess
import tempfile
from pathlib import Path

import cve_report
from github_output import set_output


PolicyError = cve_report.PolicyError

GIT_NAME = "github-actions[bot]"
GIT_EMAIL = "41898282+github-actions[bot]@users.noreply.github.com"
SUBJECT = "fix(deps): resolve reported CVEs"


def assert_bot_branch(branch):
    if not branch.startswith("cve/"):
        raise PolicyError(f"refusing to publish {branch!r}")


def guard_paths(paths):
    unexpected = [path for path in paths if path not in cve_report.ALLOWED_PATHS]
    if unexpected:
        raise PolicyError("refusing to commit unexpected files: " + ", ".join(unexpected))


def parse_porcelain(text):
    paths = []
    for line in text.splitlines():
        if not line.strip():
            continue
        if line.startswith("??"):
            continue
        if " -> " in line:
            raise PolicyError(f"unexpected rename: {line}")
        if len(line) < 4:
            raise PolicyError(f"unexpected git status line: {line}")
        path = line[3:]
        if path.startswith('"') and path.endswith('"'):
            path = path[1:-1]
        paths.append(path)
    return paths


def pr_command(existing_number, branch, base, title, body_file):
    if existing_number is None:
        return [
            "pr",
            "create",
            "--base",
            base,
            "--head",
            branch,
            "--title",
            title,
            "--body-file",
            body_file,
            "--label",
            "dependencies",
            "--label",
            "security",
        ]
    return ["pr", "edit", str(existing_number), "--title", title, "--body-file", body_file]


def commit_message(subject, body):
    return f"{subject}\n\n{body.strip()}\n"


def _git(repo, args, *, check=True):
    return subprocess.run(
        ["git", *args],
        cwd=repo,
        check=check,
        capture_output=True,
        text=True,
    )


def create_commit(repo, branch, subject, body):
    repo = Path(repo)
    assert_bot_branch(branch)
    status = _git(repo, ["status", "--porcelain"])
    paths = parse_porcelain(status.stdout)
    if not paths:
        return None
    guard_paths(paths)
    _git(repo, ["checkout", "-B", branch])
    head = _git(repo, ["rev-parse", "--abbrev-ref", "HEAD"])
    if head.stdout.strip() != branch:
        raise PolicyError(f"refusing to commit on {head.stdout.strip()}")
    _git(repo, ["add", "--", *paths])
    message_file = Path(tempfile.mkstemp(prefix="cve-msg-", suffix=".txt")[1])
    message_file.write_text(commit_message(subject, body))
    try:
        _git(
            repo,
            [
                "-c",
                f"user.name={GIT_NAME}",
                "-c",
                f"user.email={GIT_EMAIL}",
                "-c",
                "commit.gpgsign=false",
                "commit",
                "-F",
                str(message_file),
            ],
        )
    finally:
        message_file.unlink(missing_ok=True)
    return _git(repo, ["rev-parse", "HEAD"]).stdout.strip()


def push_branch(repo, branch):
    assert_bot_branch(branch)
    _git(repo, ["push", "--force", "origin", f"HEAD:{branch}"])


def _gh(args):
    return subprocess.run(["gh", *args], check=True, capture_output=True, text=True)


def upsert_pr(branch, base, title, body_file, owner):
    head = f"{owner}:{branch}" if owner else branch
    listed = _gh(["pr", "list", "--head", head, "--state", "open", "--json", "number,url"])
    existing = json.loads(listed.stdout)
    if existing:
        number = existing[0]["number"]
        url = existing[0]["url"]
        _gh(pr_command(number, branch, base, title, body_file))
        return number, url, "updated"
    created = _gh(pr_command(None, branch, base, title, body_file))
    url = created.stdout.strip().splitlines()[-1]
    number = int(url.rstrip("/").split("/")[-1])
    return number, url, "opened"


def _write_pr(payload):
    path = Path("cve-out/pr.json")
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload, indent=2) + "\n")


def publish(repo, branch, subject, base, owner):
    report = json.loads(Path("cve-out/report.json").read_text())
    changes = json.loads(Path("cve-out/changes.json").read_text())
    body = cve_report.render_pr_body(report, changes.get("packages", []))
    body_path = Path("cve-out/pr-body.md")
    body_path.write_text(body)
    sha = create_commit(repo, branch, subject, body)
    if sha is None:
        _write_pr({"action": "skipped"})
        set_output("action", "skipped")
        set_output("number", "")
        set_output("url", "")
        set_output("sha", "")
        return
    push_branch(repo, branch)
    number, url, action = upsert_pr(branch, base, subject, str(body_path), owner)
    _write_pr({"action": action, "number": number, "url": url, "sha": sha})
    set_output("action", action)
    set_output("number", number)
    set_output("url", url)
    set_output("sha", sha)


def main():
    repo = Path(os.environ.get("REPO", "."))
    branch = os.environ.get("FIX_BRANCH", "cve/daily-autofix")
    subject = os.environ.get("COMMIT_SUBJECT", SUBJECT)
    base = os.environ.get("BASE_BRANCH", "main")
    owner = os.environ.get("GITHUB_REPOSITORY_OWNER", "")
    try:
        publish(repo, branch, subject, base, owner)
    except Exception as exc:
        _write_pr({"action": "error", "detail": str(exc)})
        raise


if __name__ == "__main__":
    main()
