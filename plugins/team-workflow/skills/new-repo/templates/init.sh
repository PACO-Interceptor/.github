#!/usr/bin/env bash
# Checks that the project is in good shape by running its tests.
# Claude runs it when starting work and before calling something done:
# if it fails, the work is not finished.
#
# Usage: bash init.sh (from any folder)

# The last step of the pre-commit hook, so there is a single definition of "the project is
# in good shape". The command of the project's tests is written in that file.
TESTS_COMMAND='bash .githooks/run-tests'

HOOKS_FOLDER=".githooks"
EXIT_NOT_A_REPOSITORY=5

# Tests run from the project root, where this script lives, so it works from wherever it is launched.
cd "$(dirname "${BASH_SOURCE[0]}")" || exit

# Git does not turn on versioned hooks by itself, so it is done here: running init.sh once
# in each clone is enough.
if ! git config core.hooksPath "$HOOKS_FOLDER" 2> /dev/null; then
    echo "The hook cannot be turned on: this folder is not a Git repository."
    exit "$EXIT_NOT_A_REPOSITORY"
fi
echo "Turning on the Git hooks of $HOOKS_FOLDER/ (secrets and main protection) for this clone."
echo "Optional, off by default: a review of what the agent pushes (git config team.reviewBeforePush true)."
chmod +x "$HOOKS_FOLDER"/*  # without the execute permission Git ignores a hook on Linux
# A missing or old gitleaks does not stop the tests: the hooks themselves block the commits.
if ! bash "$HOOKS_FOLDER/check-gitleaks"; then
    echo "Commits will stay blocked until it is installed."
fi

echo "Running the tests: $TESTS_COMMAND"
if ! bash -c "$TESTS_COMMAND"; then
    echo "The tests fail: the work is not finished."
    exit 1
fi
echo "The tests pass."
