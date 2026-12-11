# Plane sync

Plane's own GitHub integration is a paid feature, so new GitHub issues are sent
to Plane by a reusable workflow that calls Plane's REST API. It costs a few
seconds of Actions time per issue and needs no machine to be switched on.

## What it does

When a team member (owner, organization member or collaborator) opens an issue:

1. A work item is created in the Plane project, with the issue title and text,
   `external_source = github` and `external_id = <owner>/<repo>#<number>`.
2. A link to the issue is added to the work item.
3. The Plane identifier (for example `INTER-41`) is commented on the issue.

Closing issues, state changes and Plane to GitHub sync are not done yet.

## Set up (once per organization)

- Organization secret `PLANE_API_KEY`: a Plane workspace access token
  (Plane: Workspace settings, Access tokens), shared with the repositories that
  use the workflow. Never write it in a file.
- Organization variables `PLANE_WORKSPACE_SLUG` and `PLANE_PROJECT_ID`.
  A repository can define a variable with the same name to use another project.
- If GitHub does not let private repositories read organization secrets on this
  plan, create `PLANE_API_KEY` in each repository instead.

## Set up (each repository)

Add `.github/workflows/plane-sync.yml`:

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

Private repositories can call it only if this repository allows it:
Settings, Actions, General, Access, "Accessible from repositories in the
organization".

## Limits and known gaps

- Plane's API allows 60 requests per minute per key; each issue uses four.
- Re-running the workflow for an issue that already has a work item may create
  a duplicate or fail: Plane's behaviour for a repeated `external_id` is not
  documented.
- The link to the Plane page in the issue comment follows Plane's
  `app.plane.so/<workspace>/browse/<ID>/` format; check it after the first run.
