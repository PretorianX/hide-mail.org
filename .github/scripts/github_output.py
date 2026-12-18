"""GitHub Actions step outputs and the workflow summary page."""

import os


def set_output(name, value):
    text = str(value).replace("\n", " ").replace("\r", " ")
    path = os.environ.get("GITHUB_OUTPUT")
    if not path:
        print(f"{name}={text}")
        return
    with open(path, "a", encoding="utf-8") as handle:
        handle.write(f"{name}={text}\n")


def write_step_summary(text):
    print(text)
    path = os.environ.get("GITHUB_STEP_SUMMARY")
    if not path:
        return
    with open(path, "a", encoding="utf-8") as handle:
        if not text.endswith("\n"):
            text = text + "\n"
        handle.write(text)
