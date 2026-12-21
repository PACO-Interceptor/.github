---
name: new-repo
description: Use when someone asks to set up a new code repository of the team, or to give an existing one the team's CLAUDE.md, Git hooks, init.sh and plugin settings.
---

# New repository

Gives a repository the common setup of the team, from the files of the
`templates/` folder next to this file. The hooks stay inside each repository:
from then on they are its own.

## Before copying

The repository needs git, `python3` (the tests of the hooks use only its
standard library) and gitleaks 8.19 or newer.

Ask the person one question at a time, with a recommended answer taken from what
the repository already has:

1. The name of the project.
2. The command that runs its tests, from the root of the repository. It must
   check something: never fill in `true` or any command that passes whatever the
   code does. If there are no tests yet, say so and let the person decide what
   goes there; while it is missing, `init.sh` and every commit fail.

## Steps

1. If the repository has no commit yet, commit a `README.md` alone to `main`,
   with the person's yes, before copying anything: it gives the pull request of
   the setup a branch to go into. Publishing it needs another yes.
2. Create a branch for the setup (for example `feature/team-setup`). Do not work
   on `main`.
3. Copy every file under `templates/`, hidden ones included, to the same path of
   the repository. **Never overwrite a file that exists** without asking: show
   what would change and propose how to merge the two (a `CLAUDE.md`, a
   `.gitattributes` or a `.claude/settings.json` usually keep their own content
   and add ours). Ask too if the repository already has Git hooks or sets
   `core.hooksPath`: the setup replaces them. Look for it by reading
   `.git/config`: the plugin's guard blocks a command that names it.
4. Fill in the two gaps: `{{PROJECT_NAME}}` in `CLAUDE.md`, and in
   `.githooks/run-tests` replace the line `report_missing_test_command` inside
   `run_project_tests` with the test command, one command per line.
5. Run `bash init.sh` until it passes. It also turns on the hooks of this clone.
   The copied `.githooks/pre-push`, a review of what the agent pushes, stays off:
   each person decides whether to turn it on in their clone (see "Review before a
   push" in the plugin's `README.md`). Tell them; do not turn it on for them.
6. Check with `git status` that no file was left out (an ignore rule may hide
   `.claude/`), then commit on the branch. If the project uses `.claude/` for
   local files too, version only `.claude/settings.json`.
7. These are hooks and settings, a sensitive change: show the person the code,
   recommend a second reviewer and wait for approval before pushing or opening
   the pull request. The pull request references an issue.

## What a person still has to set up

`.github/workflows/pr-requires-issue.yml` works once it is copied. `plane-sync.yml`
does not until a person does the following (until then its runs fail with
`Secret PLANE_API_KEY is required`, so say so); it involves keys, so never ask for
their values or write them anywhere. Give them this list, from `docs/plane-sync.md`
of `PACO-Interceptor/.github`:

1. In the repository (Settings, Secrets and variables, Actions): the secret
   `PLANE_API_KEY` and the variables `PLANE_WORKSPACE_SLUG` and `PLANE_PROJECT_ID`.
2. For changes made in Plane to reach GitHub: install the GitHub App of the sync
   in the repository, add the repository to `REPOS` in the Cloudflare Worker (and
   to the project filter of the Plane webhook, if there is one), and to
   `REPOSITORY_LABELS` and `DESCRIPTION_SYNC_REPOS` if it needs them.

Each person who works in the repository runs `bash init.sh` in their clone and
installs the plugin with the commands of its `CLAUDE.md`.
