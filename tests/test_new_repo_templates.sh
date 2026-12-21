#!/usr/bin/env bash
# The templates of the new-repo skill leave a new repository with hooks that work: its
# init.sh fails while the test command is missing and passes once it is filled in, and on
# main a commit of code is blocked while one of documentation goes in.
#
# It needs git, python3 and gitleaks, as any repository made from the templates does.
# Usage: bash tests/test_new_repo_templates.sh (from any folder)
set -euo pipefail

ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
TEMPLATES="$ROOT/plugins/team-workflow/skills/new-repo/templates"
# The line of the template's .githooks/run-tests that the skill replaces with the command.
PLACEHOLDER_LINE="    report_missing_test_command"

temporary_folder=$(mktemp -d)
trap 'rm -rf "$temporary_folder"' EXIT
repository="$temporary_folder/repository"
project_tests_log="$temporary_folder/project-tests.log"
output="$temporary_folder/output"

fail() {
    echo "FAIL: $1" >&2
    if [ -f "$output" ]; then
        cat "$output" >&2
    fi
    exit 1
}

# Keeps the test apart from the repository that may be running it (inside a hook, Git's
# GIT_* variables point to it) and from the Git configuration of this computer.
unset $(git rev-parse --local-env-vars)
touch "$temporary_folder/gitconfig"
export GIT_CONFIG_GLOBAL="$temporary_folder/gitconfig" GIT_CONFIG_NOSYSTEM=1
export GIT_AUTHOR_NAME=Test GIT_AUTHOR_EMAIL=test@example.com
export GIT_COMMITTER_NAME=Test GIT_COMMITTER_EMAIL=test@example.com

# Writes the command of the project's tests in .githooks/run-tests, as the skill does.
fill_test_command() {
    cp "$temporary_folder/run-tests.template" "$repository/.githooks/run-tests"
    grep -qxF "$PLACEHOLDER_LINE" "$repository/.githooks/run-tests" || fail "run-tests has no placeholder line"
    sed -i "s|^$PLACEHOLDER_LINE\$|    $1|" "$repository/.githooks/run-tests"
}

[ -d "$TEMPLATES" ] || fail "there are no templates in $TEMPLATES"
git init -q -b main "$repository"
cd "$repository"
echo "# New repository" > README.md
git add README.md
git commit -q -m "Initial commit"
git switch -q -c feature/team-setup
cp -R "$TEMPLATES/." .
cp .githooks/run-tests "$temporary_folder/run-tests.template"

python3 -m json.tool .claude/settings.json > "$output" 2>&1 || fail ".claude/settings.json is not valid JSON"

if bash init.sh > "$output" 2>&1; then
    fail "init.sh passes without a test command"
fi
grep -q "test command of this project is not filled in" "$output" || fail "init.sh does not say the test command is missing"

fill_test_command "false"
if bash init.sh > "$output" 2>&1; then
    fail "init.sh passes although the tests of the project fail"
fi

fill_test_command "echo ran >> '$project_tests_log'"
bash init.sh > "$output" 2>&1 || fail "init.sh does not pass with the test command filled in"
[ -s "$project_tests_log" ] || fail "init.sh did not run the test command"
# unittest ends with success when it finds no tests, so the count is checked.
grep -qE "^Ran [1-9][0-9]* tests" "$output" || fail "init.sh did not run the tests of the hooks"

git add -A
git commit -q -m "Set up the repository" > "$output" 2>&1 || fail "the setup cannot be committed on a branch"
git switch -q main
git merge -q feature/team-setup > "$output" 2>&1 || fail "the setup cannot be merged into main"

mkdir -p src
echo "code" > src/program.txt
git add src/program.txt
if git commit -q -m "Code" > "$output" 2>&1; then
    fail "a commit of code goes straight to main"
fi
grep -q "do not go straight to main" "$output" || fail "the commit of code was blocked for another reason"
git reset -q

echo "More documentation." >> README.md
git add README.md
git commit -q -m "Documentation" > "$output" 2>&1 || fail "a commit of documentation on main is blocked"

# A made-up token with the shape of a GitHub one, put together here so that this file
# does not hold anything a secret scanner would stop.
git switch -q -c feature/secret
printf 'token = "ghp_%s"\n' "x7Kq2Lm9Rt4Vb8Nz1Pc6Hd3Wf5Js0Ga2Ye7U" | cut -c1-49 > src/settings.txt
git add src/settings.txt
if git commit -q -m "Secret" > "$output" 2>&1; then
    fail "a commit with a secret goes in"
fi
grep -qi "leaks found" "$output" || fail "the commit with a secret was blocked for another reason"

echo "The templates of the new-repo skill work."
