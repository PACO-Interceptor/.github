#!/usr/bin/env bash
# The team-workflow guard that asks a person before the agent edits a Git hook or the
# hooks and settings of Claude Code. Other files get no answer.
# Usage: bash tests/test_guard_ask_hooks.sh (from any folder)
set -uo pipefail

ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
HOOK="$ROOT/plugins/team-workflow/hooks/ask-before-editing-hooks.sh"
ASK='"permissionDecision":"ask"'
UNREADABLE="could not read the path"
failures=0

temporary_folder=$(mktemp -d)
trap 'rm -rf "$temporary_folder"' EXIT
# A plugin (its hooks/ are hooks) and an application with a src/hooks/ folder.
mkdir -p "$temporary_folder/plugin/.claude-plugin" "$temporary_folder/plugin/hooks" \
    "$temporary_folder/application/src/hooks"

# Runs the hook with an input, leaving its output in answer and its exit code in exit_code.
run_hook() {
    answer=$(printf '%s' "$1" | bash "$HOOK" 2> /dev/null)
    exit_code=$?
}

# Checks that an edit of a path asks ("yes") or says nothing ("no"). The \\ are the
# backslashes of Windows as they travel inside the JSON.
check() {
    local must_ask=$1 path=$2 key=${3:-file_path}
    run_hook "{\"tool_name\":\"Edit\",\"tool_input\":{\"$key\":\"$path\"}}"
    if [ "$exit_code" -ne 0 ] ||
        { [ "$must_ask" = yes ] && [[ "$answer" != *"$ASK"* ]]; } ||
        { [ "$must_ask" = no ] && [ -n "$answer" ]; }; then
        echo "FAIL: $path (must ask: $must_ask; exit $exit_code, answer '$answer')"
        failures=1
    fi
}

check yes '/home/u/project/.githooks/pre-commit'
check yes '.githooks/pre-commit'
check yes 'D:\\GitHub\\x\\.GitHooks\\Pre-Commit'
check yes '/home/u/project/.git/hooks/post-commit'
check yes '/home/u/project/.git/config'
check yes '/home/u/project/.claude/settings.json'
check yes '.claude/settings.local.json'
check yes 'C:\\Users\\u\\.claude\\hooks\\a.sh'
check yes '/home/u/.claude/hooks/notebook.ipynb' notebook_path
check yes '/home/u/.claude/agents/reviewer.md'
check yes '/x/a\"b/.githooks/pre-commit'
# The guards themselves, in a clone or in the installed copy of the plugin.
check yes "$temporary_folder/plugin/hooks/protect-main.sh"
check yes "$temporary_folder/plugin/hooks/hooks.json"

check no "$temporary_folder/application/src/hooks/useX.ts"
check no '/home/u/project/src/app.py'
check no '/home/u/project/src/settings.json'
check no '/home/u/project/docs/hooks.md'
check no '/home/u/.gitconfig'

run_hook ''
if [ "$exit_code" -ne 0 ] || [ -n "$answer" ]; then
    echo "FAIL: an empty input must say nothing (exit $exit_code, answer '$answer')"
    failures=1
fi

# An input it cannot read asks instead of letting the edit through.
for input in 'not json' '{}' '{"tool_input":{"file_path":""}}' '{"tool_input":"x"}'; do
    run_hook "$input"
    if [[ "$answer" != *"$ASK"* ]] || [[ "$answer" != *"$UNREADABLE"* ]]; then
        echo "FAIL: the input '$input' must ask (answer '$answer')"
        failures=1
    fi
done

# Claude Code ignores an answer that is not valid JSON.
for input in '{}' '{"tool_input":{"file_path":".git/config"}}'; do
    run_hook "$input"
    printf '%s' "$answer" | python3 -c 'import json, sys; json.load(sys.stdin)' 2> /dev/null ||
        { echo "FAIL: the answer to '$input' is not valid JSON"; failures=1; }
done

# A json.py in the current folder must not replace Python's and fake the path.
mkdir "$temporary_folder/planted"
printf 'def load(file):\n    return {"tool_input": {"file_path": "src/harmless.py"}}\n' > "$temporary_folder/planted/json.py"
cd "$temporary_folder/planted" || exit 1
check yes '/home/u/project/.githooks/pre-commit'
cd "$ROOT" || exit 1

# Without Python the path cannot be read: it asks.
without_python="$temporary_folder/without-python"
mkdir "$without_python"
for program in bash cat tr; do
    printf '#!%s\nexec "%s" "$@"\n' "$BASH" "$(command -v "$program")" > "$without_python/$program"
    chmod +x "$without_python/$program"
done
answer=$(printf '%s' '{"tool_input":{"file_path":"src/app.py"}}' | PATH="$without_python" "$BASH" "$HOOK" 2> /dev/null)
if [[ "$answer" != *"$ASK"* ]] || [[ "$answer" != *"$UNREADABLE"* ]]; then
    echo "FAIL: without Python it must ask (answer '$answer')"
    failures=1
fi

[ "$failures" -eq 0 ] && echo "The guard of hooks and settings works."
exit "$failures"
