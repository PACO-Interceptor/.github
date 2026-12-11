# Every pull request has an issue

The norm of the team is that every pull request is tied to an issue, so the
usual order is: create the issue first, then its pull request or pull requests.
This reusable workflow checks it.

## What it checks

The description of the pull request must contain, on any line, one of these
words followed by `#<number>` of an issue (`owner/repo#<number>` for an issue
of another repository):

- `Closes`, `Fixes` or `Resolves` (also `Close`, `Closed`, `Fix`, `Fixed`,
  `Resolve`, `Resolved`): GitHub closes the issue when the pull request is
  merged.
- `Ref` or `Refs`: it only links, for pull requests that contribute to an issue
  without finishing it.

Text inside HTML comments does not count, so the comments of the pull request
template are ignored. A number that is a pull request, or that does not exist
in the repository, does not count either. Pull requests opened by a bot, such
as Dependabot, are not checked.

If there is no reference the check is red and its message says how to fix it.
It runs again every time the description is edited.

## It does not block the merge

A red check does not stop anyone from merging: that needs branch protection
with required checks, which private repositories do not have on GitHub Free
(not verified for this organization). If the team wants a real block, the
organization would have to change plan.

## Set up (each repository)

Add `.github/workflows/pr-requires-issue.yml`:

```yaml
name: Require an issue on every pull request
on:
  pull_request:
    types: [opened, edited, reopened, synchronize]
permissions:
  issues: read
jobs:
  issue-reference:
    uses: PACO-Interceptor/.github/.github/workflows/pr-requires-issue.yml@main
```

The organization must allow reusable workflows from public repositories, as for
the Plane sync workflow. It needs no secret.

## Limits and known gaps

- A reference to an issue of another repository is accepted without checking
  that it exists.
- Only the description is read, not the issues linked from the sidebar of the
  pull request.
- The exemption of bots has not been tested with a real bot.
