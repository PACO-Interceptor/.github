#!/usr/bin/env bash
# PreToolUse hook of Bash and PowerShell: keeps the agent from skipping the Git hooks (the
# secret scan, the protection of main and the tests). It watches for slips, not sabotage: it
# is a search for words, not a parser of the shell. It accepts false positives.
#
# What it blocks (ignoring case):
#  - `--no-veri` (Git takes any abbreviation of `--no-verify` from there on);
#  - `-n`, or a group of letters with n (`-nm`, `-an`), after `git ... commit` and before a
#    `;`, `&` or `|` (another command): the short form of --no-verify;
#  - `core.hooksPath`, which points Git to other hooks. `bash init.sh` sets it inside the
#    script, so running it is not blocked.
#
# Claude Code sends a JSON with tool_input.command on standard input.
# Exit 2 = block (Claude reads stderr); 0 = allow.

EXIT_BLOCK=2
PYTHON_PROGRAMS="python3 python"
FORBIDDEN_WORDS='--no-veri|core\.hooksPath'
# `git`, anything up to the word commit and, without leaving that command, a short option
# with n. Quotes are accepted before the dash and around the group of letters (`"-n"`,
# `-"n"`, `-nm"x"`) but not between its letters: so `-m"Initial commit"` reads as the group
# `m`, without n.
COMMIT_WITHOUT_VERIFYING='git[^;&|]*[[:space:]]commit[^;&|]*[[:space:]]['"'"'"]*-['"'"'"]*[a-zA-Z]*n[a-zA-Z]*['"'"'"]*([^a-zA-Z]|$)'

input=$(cat)

# With Python only the command is searched (so a description or another field does not
# block). Without it, or if the input is not JSON, the whole text is searched: more false
# positives, never fewer blocks.
searched_text="$input"
for program in $PYTHON_PROGRAMS; do
    command_text=$(printf '%s' "$input" | "$program" -I -c 'import json, sys; print(json.loads(sys.stdin.buffer.read().decode("utf-8")).get("tool_input", {}).get("command", ""))' 2> /dev/null) &&
        { searched_text="$command_text"; break; }
done

printf '%s\n' "$searched_text" | grep -Eiq -e "$FORBIDDEN_WORDS|$COMMIT_WITHOUT_VERIFYING"
search_result=$?
# 1 = nothing found. Anything else that is not 0 means grep failed: fail, which blocks.
[ "$search_result" -eq 1 ] && exit 0
[ "$search_result" -eq 0 ] || exit "$search_result"

echo "Blocked: the command mentions something that skips the Git hooks (--no-verify, git commit -n, core.hooksPath), which check secrets, the main branch and the tests. If it is a false positive (you only mention it in a text, or want to read the setting: read .git/config instead), tell the person; do not try to get around the hooks." >&2
exit "$EXIT_BLOCK"
