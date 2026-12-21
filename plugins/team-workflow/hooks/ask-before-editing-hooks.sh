#!/usr/bin/env bash
# PreToolUse hook of Edit, Write and NotebookEdit: asks the person before the agent edits a
# Git hook or the hooks and settings of Claude Code. Those are what watches the agent: if it
# could edit them unseen, it could switch the watch off. It only sees these three tools, so
# a shell command can still edit a hook.
#
# Claude Code sends a JSON with tool_input.file_path (or notebook_path) on standard input.
# To ask, answer with exit 0 and an "ask" decision; to allow, exit 0 without output.

ASK='{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"ask","permissionDecisionReason":"This edits a hook or the settings that watch the agent: a person has to see it."}}'
ASK_WITHOUT_PATH='{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"ask","permissionDecisionReason":"The guard could not read the path of the file being edited, so it does not know whether it is a hook or a setting that watches the agent: a person has to see it."}}'
# A real parser: sed would cut the path at its first escaped quote. It fails when the JSON
# is not valid or carries no path.
PROGRAM_THAT_READS_THE_PATH='
import json, sys
tool_input = json.load(sys.stdin)["tool_input"]
path = tool_input.get("file_path") or tool_input.get("notebook_path")
if not path:
    sys.exit(1)
sys.stdout.write(path)
'

input=$(cat)
# Nothing on input: nothing is being edited. With any other input the path has to be read;
# if it cannot be (odd JSON, no path, no Python), ask instead of letting it through.
[ -z "$input" ] && exit 0

file_path=""
# python3 and else python: on Windows there is often only one of them.
# -I keeps Python from loading a json.py of the current folder that would fake the path, and
# -X utf8 keeps Windows from writing the path in its local encoding.
for interpreter in python3 python; do
    file_path=$(printf '%s' "$input" | "$interpreter" -I -X utf8 -c "$PROGRAM_THAT_READS_THE_PATH" 2> /dev/null) && [ -n "$file_path" ] && break
    file_path=""
done
if [ -z "$file_path" ]; then
    printf '%s\n' "$ASK_WITHOUT_PATH"
    exit 0
fi

# On Windows Python may end the line with \r. Compared ignoring case, as Windows does.
file_path=$(printf '%s' "$file_path" | tr -d '\r')
file_path="${file_path//\\//}"
lower_path="${file_path,,}"

# The leading slash lets the patterns match relative paths too. .git/config can turn every
# Git hook off, and .claude/agents/ fixes the model and effort of the reviewer.
case "/$lower_path" in
    */.githooks/* | */.git/hooks/* | */.git/config | \
        */.claude/hooks/* | */.claude/agents/* | */.claude/settings.json | */.claude/settings.local.json)
        printf '%s\n' "$ASK"
        exit 0
        ;;
esac

# The hooks/ folder of a plugin (the one with .claude-plugin/ next to it), these guards
# included: so an application's src/hooks/ does not ask. Every "hooks" folder of the path
# is checked, from the deepest to the outermost.
[[ "$lower_path" == hooks/* ]] && file_path="./$file_path" && lower_path="./$lower_path"
pending_path="$lower_path"
while [[ "$pending_path" == */hooks/* ]]; do
    lower_parent="${pending_path%/hooks/*}"
    if [ -d "${file_path:0:${#lower_parent}}/.claude-plugin" ]; then
        printf '%s\n' "$ASK"
        exit 0
    fi
    pending_path="$lower_parent"
done
exit 0
