#!/usr/bin/env bash
# The team-workflow guard that blocks edits on main lets through exactly what the templates'
# .githooks/check-commit-on-main lets through (README.md and docs/, except the decisions).
# Usage: bash tests/test_guard_protect_main.sh (from any folder)
set -uo pipefail

ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
HOOK="$ROOT/plugins/team-workflow/hooks/protect-main.sh"
EXIT_BLOCK=2
EXIT_ALLOW=0
failures=0

temporary_folder=$(mktemp -d)
trap 'rm -rf "$temporary_folder"' EXIT

# Keeps the test apart from the repository that may be running it and from the Git
# configuration of this computer.
unset $(git rev-parse --local-env-vars)
touch "$temporary_folder/gitconfig"
export GIT_CONFIG_GLOBAL="$temporary_folder/gitconfig" GIT_CONFIG_NOSYSTEM=1

repository="$temporary_folder/repository"
outside="$temporary_folder/outside"
git init -q -b main "$repository"
mkdir -p "$repository/docs/adr" "$repository/profile" "$outside"

# Runs the hook for an edit of a path and checks its exit code.
check() {
    local expected=$1 path=$2 key=${3:-file_path} actual
    printf '{"tool_name":"Edit","tool_input":{"%s":"%s"}}' "$key" "$path" | bash "$HOOK" > /dev/null 2>&1
    actual=$?
    if [ "$actual" -ne "$expected" ]; then
        echo "FAIL: $path (expected exit $expected, got $actual)"
        failures=1
    fi
}

check "$EXIT_BLOCK" "$repository/program.py"
check "$EXIT_BLOCK" "$repository/new/sub/program.py"
check "$EXIT_BLOCK" "$repository/notebook.ipynb" notebook_path

check "$EXIT_ALLOW" "$repository/README.md"
check "$EXIT_ALLOW" "$repository/docs/guide.md"
check "$EXIT_ALLOW" "$repository/docs/img/diagram.png"
check "$EXIT_ALLOW" "$repository/docs/new/sub/page.md"

# Rules, decisions and any other .md do not go straight to main.
check "$EXIT_BLOCK" "$repository/CLAUDE.md"
check "$EXIT_BLOCK" "$repository/CONTRIBUTING.md"
check "$EXIT_BLOCK" "$repository/profile/README.md"
check "$EXIT_BLOCK" "$repository/docsx/a.md"
check "$EXIT_BLOCK" "$repository/docs/adr/0001-decision.md"
check "$EXIT_BLOCK" "$repository/docs/DECISIONS.md"
# A path that leaves docs/ through folders that do not exist yet is not documentation.
check "$EXIT_BLOCK" "$repository/docs/missing/../../program.py"

check "$EXIT_ALLOW" "$outside/program.py"

# A repository of another owner (shared disks): without safe.directory git does not say
# the branch and the edit would go through.
GIT_TEST_ASSUME_DIFFERENT_OWNER=1 check "$EXIT_BLOCK" "$repository/program.py"

git -C "$repository" switch -q -c feature/test
check "$EXIT_ALLOW" "$repository/program.py"

[ "$failures" -eq 0 ] && echo "The guard of main works."
exit "$failures"
