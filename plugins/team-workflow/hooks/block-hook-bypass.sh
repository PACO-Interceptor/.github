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
#    script, so running it is not blocked;
#  - what would turn off or hide from the optional review before a push (the pre-push hook of
#    the templates): `CLAUDECODE`, the variable it recognises the agent by; `remove-section`
#    or `rename-section` of `team`; and any line that names `team.reviewBeforePush` other
#    than the command that turns it on. Not caught: a command that empties the whole
#    environment.
#
# Claude Code sends a JSON with tool_input.command on standard input.
# Exit 2 = block (Claude reads stderr); 0 = allow.

EXIT_BLOCK=2
PYTHON_PROGRAMS="python3 python"
FORBIDDEN_WORDS='--no-veri|core\.hooksPath|CLAUDECODE|team\.reviewBeforePush|(remove|rename)-section[^;&|]*team'
# The one line that may name the setting of the review: the command that turns it on, alone.
TURNING_THE_REVIEW_ON='[[:space:]]*git config( --local)? team\.reviewBeforePush true[[:space:]]*'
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

# The lines that only turn the review on are left out of the search.
other_lines=$(printf '%s\n' "$searched_text" | grep -Eivx -e "$TURNING_THE_REVIEW_ON")
filter_result=$?
# 1 = no other line. Anything above means grep failed: fail, which blocks.
[ "$filter_result" -le 1 ] || exit "$filter_result"

printf '%s\n' "$other_lines" | grep -Eiq -e "$FORBIDDEN_WORDS|$COMMIT_WITHOUT_VERIFYING"
search_result=$?
# 1 = nothing found. Anything else that is not 0 means grep failed: fail, which blocks.
[ "$search_result" -eq 1 ] && exit 0
[ "$search_result" -eq 0 ] || exit "$search_result"

echo "Blocked: the command mentions something that skips the Git hooks (--no-verify, git commit -n, core.hooksPath, CLAUDECODE, team.reviewBeforePush), which check secrets, the main branch and the tests and review what is pushed. Turning that review off is the decision of the person. If it is a false positive (you only mention it in a text, or want to read the setting: read .git/config instead), tell the person; do not try to get around the hooks." >&2
exit "$EXIT_BLOCK"
