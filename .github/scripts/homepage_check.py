"""Fetch the production homepage and reject error responses."""

import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request

from github_output import write_step_summary


ERROR_MARKERS = (
    "bad gateway",
    "gateway timeout",
    "gateway time-out",
    "service unavailable",
    "internal server error",
    "application error",
    "502 bad gateway",
    "503 service",
)


class HomepageError(ValueError):
    pass


def validate_url(url):
    parsed = urllib.parse.urlparse(url)
    if parsed.scheme not in {"http", "https"} or not parsed.hostname:
        raise HomepageError("homepage URL must be an absolute http(s) URL")


def _marker(text):
    lowered = text.lower()
    for marker in ERROR_MARKERS:
        if marker in lowered:
            return marker
    return None


def evaluate(*, status, body, content_type, requested_url, final_url):
    problems = []
    if status != 200:
        problems.append(f"HTTP {status}")
    if not body or not body.strip():
        problems.append("empty body")
    else:
        marker = _marker(body)
        if marker:
            problems.append(f"error response contains {marker}")
        title_match_start = body.lower().find("<title>")
        title_match_end = body.lower().find("</title>")
        if title_match_start >= 0 and title_match_end > title_match_start:
            title = body[title_match_start + len("<title>") : title_match_end]
            title_marker = _marker(title)
            if title_marker and f"error response contains {title_marker}" not in problems:
                problems.append(f"error response contains {title_marker}")
    if "json" in (content_type or "").lower() and body and body.strip():
        try:
            payload = json.loads(body)
        except json.JSONDecodeError:
            payload = None
        if isinstance(payload, dict) and str(payload.get("status", "")).lower() in {"error", "fail", "failed"}:
            problems.append("JSON error response")
    requested_host = (urllib.parse.urlparse(requested_url).hostname or "").lower()
    final_host = (urllib.parse.urlparse(final_url).hostname or "").lower()
    if requested_host and final_host and requested_host != final_host:
        problems.append(f"redirected to {final_url}")
    return {
        "ok": not problems,
        "status": status,
        "url": requested_url,
        "final_url": final_url,
        "detail": "ok" if not problems else "; ".join(problems),
    }


def fetch(url, timeout=20):
    validate_url(url)
    request = urllib.request.Request(url, headers={"User-Agent": "HideMail-CVE-Check"})
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            body = response.read(1_000_000).decode("utf-8", errors="replace")
            status = response.status
            final_url = response.geturl()
            content_type = response.headers.get("Content-Type", "")
    except urllib.error.HTTPError as exc:
        raw = exc.read(100_000)
        body = raw.decode("utf-8", errors="replace")
        status = exc.code
        final_url = url
        content_type = exc.headers.get("Content-Type", "") if exc.headers else ""
    except urllib.error.URLError as exc:
        return {
            "ok": False,
            "status": None,
            "url": url,
            "final_url": url,
            "detail": str(exc.reason),
        }
    return evaluate(
        status=status,
        body=body,
        content_type=content_type,
        requested_url=url,
        final_url=final_url,
    )


def render_summary(result):
    status = result.get("status")
    status_text = "n/a" if status is None else str(status)
    detail = result.get("detail") or "n/a"
    lines = [
        "## Homepage",
        "",
        "| | |",
        "| --- | --- |",
        f"| URL | {result.get('url')} |",
        f"| Final URL | {result.get('final_url')} |",
        f"| HTTP status | {status_text} |",
        f"| Result | {detail} |",
        "",
    ]
    return "\n".join(lines)


def main():
    url = os.environ.get("HOMEPAGE_URL", "").strip()
    if not url:
        print("HOMEPAGE_URL is required", file=sys.stderr)
        sys.exit(1)
    try:
        result = fetch(url)
    except HomepageError as exc:
        result = {
            "ok": False,
            "status": None,
            "url": url,
            "final_url": url,
            "detail": str(exc),
        }
    write_step_summary(render_summary(result))
    sys.exit(0 if result["ok"] else 1)


if __name__ == "__main__":
    main()
