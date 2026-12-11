# Plane sync

Plane's own GitHub integration is a paid feature, so new GitHub issues are sent
to Plane by a reusable workflow that calls Plane's REST API. It costs a few
seconds of Actions time per issue and needs no machine to be switched on.

## What it does

When an issue is opened (in a public repository, only by an owner, organization
member or collaborator; see the limits below):

1. The Plane project is read to get its identifier (for example `INTER`).
2. A work item is created in it, with the issue title and text,
   `external_source = github` and `external_id = <owner>/<repo>#<number>`.
3. A link to the issue is added to the work item.
4. The Plane identifier (for example `INTER-41`) is commented on the issue.

Closing issues, state changes and Plane to GitHub sync are not done yet.

## Set up (each repository)

The organization is on GitHub Free and its repositories are private. On that
plan, private repositories cannot read organization-level secrets or variables
(GitHub's documentation says so), so the three values below are created **in
each repository** (Settings, Secrets and variables, Actions):

- Secret `PLANE_API_KEY`: a Plane workspace access token (Plane: Workspace
  settings, Access tokens). Never write it in a file or a message.
- Variables `PLANE_WORKSPACE_SLUG` and `PLANE_PROJECT_ID`.

If the organization moves to a plan that allows organization-level secrets,
they can be created once there and shared with the repositories instead.

Then add `.github/workflows/plane-sync.yml` to the repository:

```yaml
name: Send new issues to Plane
on:
  issues:
    types: [opened]
permissions:
  issues: write
jobs:
  plane:
    uses: PACO-Interceptor/.github/.github/workflows/plane-sync.yml@main
    secrets: inherit
```

This repository is public, so the organization's Actions settings must allow
using reusable workflows from public repositories. If a run fails because the
workflow cannot be found or is not allowed, check that setting first.

## If a step fails

The steps run in order and stop at the first error, with Plane's reason in the
log. If the work item was created and a later step failed, the log already says
which one (`Created INTER-41 (id ...)`): finish it by hand in Plane or delete it.
Do not re-run the workflow for that issue, because a repeated `external_id` may
create a duplicate: Plane's behaviour for it is not documented.

## Limits and known gaps

- Plane's API allows 60 requests per minute per key; each issue uses three.
- The description of the work item is the issue text inside a `<pre>` block, so
  Markdown is shown as plain text.
- In a private repository every issue is sent, because only people with access
  can open one; that includes issues opened by a GitHub App or a bot that has
  access. In a public repository the filter uses GitHub's author association
  (owner, member or collaborator). A member whose membership of the
  organization is private is not reported as a member: the exact value was not
  recorded, only that it was none of those three. In a public repository such
  a member is skipped; make the membership public if that matters.
- Checked on 2026-12-11 in a private test repository with a temporary private
  Plane project on the free plan: the workflow read the caller's repository
  variables and secret, created `PRUEBAS-1`, linked it to the issue and left a
  comment whose link, `app.plane.so/<workspace>/browse/<ID>/`, opens the work
  item. The first attempt, with a private-membership author, was skipped by the
  previous filter, which only accepted the three associations.
