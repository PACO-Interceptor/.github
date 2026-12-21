#!/usr/bin/env bash
# Every guard of team-workflow is registered with a script that exists and blocks when it
# fails: without "onFailure" a broken guard lets the action through without a word.
# Usage: bash tests/test_guard_registration.sh (from any folder)
set -euo pipefail

ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)

python3 -I - "$ROOT/plugins/team-workflow" <<'PYTHON'
import json, pathlib, re, sys

plugin = pathlib.Path(sys.argv[1])
groups = json.loads((plugin / "hooks" / "hooks.json").read_text(encoding="utf-8"))["hooks"]["PreToolUse"]
registered = {}
for group in groups:
    for hook in group["hooks"]:
        script = re.search(r'\$\{CLAUDE_PLUGIN_ROOT\}/([^"]+)', hook["command"]).group(1)
        assert (plugin / script).is_file(), f"{script} does not exist"
        assert hook.get("onFailure") == "block", f"{script} does not block when it fails"
        registered[pathlib.Path(script).name] = group["matcher"]
expected = {
    "protect-main.sh": "Edit|Write|NotebookEdit",
    "ask-before-editing-hooks.sh": "Edit|Write|NotebookEdit",
    "block-hook-bypass.sh": "Bash|PowerShell",
}
assert registered == expected, f"registered: {registered}"
print("The guards are registered.")
PYTHON
