#!/usr/bin/env bash
# The optional review of the template's pre-push hook: when it runs, what it sends to the
# reviewer and when it blocks a push. The reviewer is a fake `claude`, because the real one
# is external and paid.
# Usage: bash tests/test_pre_push_review.sh (from any folder)
set -uo pipefail

ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
HOOK="$ROOT/plugins/team-workflow/skills/new-repo/templates/.githooks/pre-push"
UNSET_HINT="git config --unset team.reviewBeforePush"
# Far above any size a review should take.
HUGE_FILE_BYTES=1000000
ESCAPE_CHARACTER=$'\033'

temporary_folder=$(mktemp -d)
trap 'rm -rf "$temporary_folder"' EXIT
remote="$temporary_folder/remote.git"
repository="$temporary_folder/repository"
fake_folder="$temporary_folder/fake-claude"
output="$temporary_folder/output"
failures=0

# Keeps the test apart from the repository that may be running it (inside a hook, Git's
# GIT_* variables point to it), from the Git configuration of this computer and from the
# agent that may be running it.
unset $(git rev-parse --local-env-vars) CLAUDECODE
touch "$temporary_folder/gitconfig"
export GIT_CONFIG_GLOBAL="$temporary_folder/gitconfig" GIT_CONFIG_NOSYSTEM=1
export GIT_AUTHOR_NAME=Test GIT_AUTHOR_EMAIL=test@example.com
export GIT_COMMITTER_NAME=Test GIT_COMMITTER_EMAIL=test@example.com

# The fake reviewer keeps what it receives and answers what the test wrote. It fails if it
# inherits the mark of the agent, as a real one must not.
mkdir "$fake_folder"
cat > "$fake_folder/claude" << 'FAKE'
#!/usr/bin/env bash
folder=$(dirname "${BASH_SOURCE[0]}")
[ -z "${CLAUDECODE:-}" ] || { echo "the reviewer inherited the mark of the agent" >&2; exit 1; }
echo call >> "$folder/calls"
printf '%s\n' "$@" > "$folder/arguments"
cat > "$folder/input"
cat "$folder/answer"
exit "$(cat "$folder/status")"
FAKE
chmod +x "$fake_folder/claude"
PATH="$fake_folder:$PATH"

fail() {
    echo "FAIL: $1" >&2
    cat "$output" >&2 2> /dev/null
    failures=1
}

# Sets what the reviewer answers and with which exit code, and forgets the previous calls.
reviewer_answers() {
    printf '%s' "$1" > "$fake_folder/answer"
    echo "${2:-0}" > "$fake_folder/status"
    rm -f "$fake_folder/calls" "$fake_folder/input" "$fake_folder/arguments"
}

reviewer_calls() {
    cat "$fake_folder/calls" 2> /dev/null | wc -l | tr -d ' '
}

# Commits a file with the given content on a new branch that starts at main.
new_branch() {
    git switch -q -c "$1" main && echo "$2" > "$1.txt" && git add "$1.txt" && git commit -q -m "Add $1"
}

agent_push() {
    CLAUDECODE=1 git push "$@" > "$output" 2>&1
}

remote_has() {
    git -C "$remote" rev-parse -q --verify "$1" > /dev/null
}

# The push of a new branch is blocked, the remote does not get it and the person is told how
# to turn the review off. Receives the branch and what is being tested.
expect_blocked() {
    if agent_push origin "$1"; then
        fail "$2: the push goes through"
    fi
    ! remote_has "$1" || fail "$2: the remote got the branch"
    grep -qF -e "$UNSET_HINT" "$output" || fail "$2: it does not say how to turn the review off"
}

git init -q --bare -b main "$remote"
git init -q -b main "$repository"
cd "$repository" || exit 1
echo "already-on-main" > main.txt
git add main.txt
git commit -q -m "Initial commit"
git remote add origin "$remote"
git push -q origin main
cp "$HOOK" .git/hooks/pre-push
chmod +x .git/hooks/pre-push

reviewer_answers "FAIL"
new_branch not-turned-on text
agent_push origin not-turned-on || fail "without turning it on, a push is blocked"
[ "$(reviewer_calls)" -eq 0 ] || fail "without turning it on, the reviewer is called"

git config team.reviewBeforePush true

new_branch by-hand text
git push origin by-hand > "$output" 2>&1 || fail "a push by hand is blocked"
[ "$(reviewer_calls)" -eq 0 ] || fail "a push by hand is reviewed"

# A new branch: only what it adds is sent, and coloured output does not reach the reviewer.
reviewer_answers "PASS"
git config color.ui always
new_branch approved first-change
agent_push origin approved || fail "an approved push is blocked"
git config --unset color.ui
remote_has approved || fail "an approved push does not reach the remote"
[ "$(reviewer_calls)" -eq 1 ] || fail "an approved push does not call the reviewer once"
grep -q "first-change" "$fake_folder/input" || fail "the reviewer does not receive the change"
grep -q "Add approved" "$fake_folder/input" || fail "the reviewer does not receive the commits"
grep -q "already-on-main" "$fake_folder/input" && fail "a new branch sends what main already has"
grep -q "$ESCAPE_CHARACTER" "$fake_folder/input" && fail "the reviewer receives colour codes"
grep -qx "opus" "$fake_folder/arguments" || fail "the reviewer is not asked for opus"

# A branch the remote already has: only the new commit.
reviewer_answers "PASS"
echo second-change > second.txt
git add second.txt
git commit -q -m "Second"
agent_push origin approved || fail "the second push of a branch is blocked"
grep -q "second-change" "$fake_folder/input" || fail "the second push does not send the new commit"
grep -q "first-change" "$fake_folder/input" && fail "the second push sends what the remote already has"

# Several references in one push.
reviewer_answers "PASS"
new_branch one-of-two change-of-one
new_branch two-of-two change-of-two
agent_push origin one-of-two two-of-two || fail "a push of two branches is blocked"
grep -q "change-of-one" "$fake_folder/input" || fail "the first of two branches is not sent"
grep -q "change-of-two" "$fake_folder/input" || fail "the second of two branches is not sent"

reviewer_answers $'PASS \r\nA note for later.'
new_branch with-notes text
agent_push origin with-notes || fail "a PASS with notes below is blocked"

reviewer_answers $'FAIL\nThe reason of the reviewer.'
new_branch rejected text
expect_blocked rejected "a FAIL"
grep -q "The reason of the reviewer." "$output" || fail "a FAIL does not show the reasons"

number=0
for answer in '**PASS**' 'PASS, but FAIL' $'Looks fine.\nPASS' ''; do
    number=$((number + 1))
    reviewer_answers "$answer"
    new_branch "unclear-$number" text
    expect_blocked "unclear-$number" "the answer '$answer'"
done

reviewer_answers "PASS" 1
new_branch reviewer-error text
expect_blocked reviewer-error "a reviewer that ends with an error"

reviewer_answers "PASS"
new_branch too-large small
head -c "$HUGE_FILE_BYTES" /dev/zero | tr '\0' x > huge.txt
git add huge.txt
git commit -q -m "Huge"
expect_blocked too-large "a diff above the limit"
[ "$(reviewer_calls)" -eq 0 ] || fail "a diff above the limit is sent to the reviewer"

# Nothing new to upload: deleting a branch and tagging a commit of main.
reviewer_answers "FAIL"
agent_push origin --delete approved || fail "deleting a branch is blocked"
git tag -a -m "Tag" on-main main
agent_push origin on-main || fail "a tag of a commit of main is blocked"
[ "$(reviewer_calls)" -eq 0 ] || fail "the reviewer is called with nothing new to upload"

# Something that is not a commit cannot be reviewed.
git tag on-a-file "$(git rev-parse main:main.txt)"
expect_blocked on-a-file "a tag of a file"

# The remote has a commit that this clone does not: what is new cannot be known.
git clone -q "$remote" "$temporary_folder/other"
git -C "$temporary_folder/other" switch -q one-of-two
git -C "$temporary_folder/other" commit -q --allow-empty -m "Somebody else"
git -C "$temporary_folder/other" push -q origin one-of-two
reviewer_answers "PASS"
git switch -q one-of-two
agent_push --force origin one-of-two && fail "a push over an unknown commit goes through"
grep -q "git fetch" "$output" || fail "a push over an unknown commit does not ask to fetch"

# Without claude there is no review, so no push. Every folder of the PATH that holds one is
# left out, the fake one included.
reviewer_answers "PASS"
new_branch without-claude text
path_without_claude=""
IFS=':' read -r -a path_folders <<< "$PATH"
for folder in "${path_folders[@]}"; do
    [ -e "$folder/claude" ] || [ -e "$folder/claude.exe" ] || path_without_claude+="${path_without_claude:+:}$folder"
done
PATH="$path_without_claude" expect_blocked without-claude "a missing claude"
grep -q "claude.*is not in the PATH" "$output" || fail "a missing claude is not named"

[ "$failures" -eq 0 ] && echo "The optional review before a push works."
exit "$failures"
