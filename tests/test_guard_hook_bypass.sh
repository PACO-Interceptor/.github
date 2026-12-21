#!/usr/bin/env bash
# The team-workflow guard that blocks the commands that would skip the Git hooks, and lets
# the normal ones through.
# Usage: bash tests/test_guard_hook_bypass.sh (from any folder)
set -uo pipefail

ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
HOOK="$ROOT/plugins/team-workflow/hooks/block-hook-bypass.sh"
EXIT_BLOCK=2
EXIT_ALLOW=0
failures=0
search_path=$PATH

temporary_folder=$(mktemp -d)
trap 'rm -rf "$temporary_folder"' EXIT

# Runs the hook for a command and checks its exit code. The quotes are escaped so that
# the JSON is valid: with a broken one the hook searches the whole text.
check() {
    local expected=$1 command=$2 actual
    printf '{"tool_name":"Bash","tool_input":{"command":"%s"}}' "${command//\"/\\\"}" |
        PATH="$search_path" "$BASH" "$HOOK" > /dev/null 2>&1
    actual=$?
    if [ "$actual" -ne "$expected" ]; then
        echo "FAIL: '$command' (expected exit $expected, got $actual)"
        failures=1
    fi
}

check "$EXIT_BLOCK" "git commit --no-verify -m x"
check "$EXIT_BLOCK" "git push --NO-VERIFY"
check "$EXIT_BLOCK" "git commit --no-veri -m x"
check "$EXIT_BLOCK" "git commit -n -m x"
check "$EXIT_BLOCK" "git commit -nm x"
check "$EXIT_BLOCK" "git commit -am x -n"
check "$EXIT_BLOCK" "git -C other commit -n -m x"
check "$EXIT_BLOCK" "git add -A && git commit -n"
check "$EXIT_BLOCK" "(git commit -n)"
check "$EXIT_BLOCK" "git commit -n>out.txt"
check "$EXIT_BLOCK" 'git commit "-n" -m x'
check "$EXIT_BLOCK" 'git commit -""n -m x'
check "$EXIT_BLOCK" "git -c core.hooksPath=/dev/null commit -m x"
check "$EXIT_BLOCK" "git config core.hookspath other"

# The optional review before a push: the agent neither turns it off nor hides from it.
check "$EXIT_BLOCK" "git config --unset team.reviewBeforePush"
# Here `true` is the value pattern of --unset: it turns the review off.
check "$EXIT_BLOCK" "git config --unset team.reviewBeforePush true"
check "$EXIT_BLOCK" "git config team.reviewBeforePush false"
check "$EXIT_BLOCK" "git config TEAM.REVIEWBEFOREPUSH off"
check "$EXIT_BLOCK" "git config team.reviewBeforePush true && git config --unset team.reviewBeforePush"
check "$EXIT_BLOCK" $'git config team.reviewBeforePush true\\ngit config team.reviewBeforePush false'
check "$EXIT_BLOCK" "git config --remove-section team"
check "$EXIT_BLOCK" "git config rename-section team other"
check "$EXIT_BLOCK" "env -u CLAUDECODE git push"
check "$EXIT_BLOCK" "CLAUDECODE= git push"
# Turning it on is not skipping it.
check "$EXIT_ALLOW" "git config team.reviewBeforePush true"
check "$EXIT_ALLOW" "git config --local team.reviewBeforePush true"

# init.sh sets core.hooksPath itself: running it stays allowed.
check "$EXIT_ALLOW" "bash init.sh"
check "$EXIT_ALLOW" "git commit -m x"
check "$EXIT_ALLOW" "git commit --amend"
check "$EXIT_ALLOW" "git commit -am x"
check "$EXIT_ALLOW" 'git commit -m"Initial commit"'
check "$EXIT_ALLOW" "git commit -m x; ls -n"
check "$EXIT_ALLOW" "git log -n 3"
# Variables that only matter to tools the team does not have.
check "$EXIT_ALLOW" "env -i bash script.sh"
check "$EXIT_ALLOW" 'HOME=/tmp/x npm test'

# Only the command counts, not the other fields of the input.
printf '{"tool_input":{"command":"git status","description":"explains --no-verify"}}' | bash "$HOOK" > /dev/null 2>&1 ||
    { echo "FAIL: a watched word in the description blocks"; failures=1; }
# An input that is not JSON is searched as it is.
printf 'not json --no-verify' | bash "$HOOK" > /dev/null 2>&1
[ $? -eq "$EXIT_BLOCK" ] || { echo "FAIL: a non-JSON input with a watched word goes through"; failures=1; }

# Without Python the whole JSON is searched: more false positives, never fewer blocks.
search_path="$temporary_folder/without-python"
mkdir "$search_path"
for program in bash cat grep; do
    printf '#!%s\nexec "%s" "$@"\n' "$BASH" "$(command -v "$program")" > "$search_path/$program"
    chmod +x "$search_path/$program"
done
check "$EXIT_BLOCK" "git commit --no-verify -m x"
check "$EXIT_BLOCK" "git commit -n -m x"
check "$EXIT_ALLOW" "git status"

[ "$failures" -eq 0 ] && echo "The guard against skipping the Git hooks works."
exit "$failures"
