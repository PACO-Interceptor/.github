#!/usr/bin/env bash
# Checks that the repository is in good shape by running its tests.
# Run it when starting work and before calling something done: if it fails, the work is
# not finished.
#
# Usage: bash init.sh (from any folder)
set -e

# Tests run from the root of the repository, where this script lives.
cd "$(dirname "${BASH_SOURCE[0]}")"

echo "Running the tests of the Plane webhook."
node --test plane-webhook/*.test.mjs

echo "Running the test of the templates for new repositories (needs gitleaks)."
bash tests/test_new_repo_templates.sh

echo "The tests pass."
