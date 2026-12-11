# Every pull request has an issue

The norm of the team is that every pull request is tied to an issue, so the
usual order is: create the issue first, then its pull request or pull requests.
This reusable workflow checks it.

## What it checks

The description of the pull request must contain, on any line, one of these
words, then a space or a colon and a space, then `#<number>` of an issue
(`owner/repo#<number>` for an issue of another repository):

- `Closes`, `Fixes` or `Resolves` (also `Close`, `Closed`, `Fix`, `Fixed`,
  `Resolve`, `Resolved`): GitHub closes the issue when the pull request is
  merged into the default branch.
- `Ref` or `Refs`: for pull requests that contribute to an issue without
  finishing it. It only mentions the pull request in the issue; it does not
  appear in the Development section of the sidebar.

The words are not case sensitive. Forms such as `Closes:#7`, `Closes\t#6` or
`Fixes [#11](url)` do not count. Text inside HTML comments does not count, so
the comments of the pull request template are ignored. A number that is a pull
request, the pull request itself, or a number that does not exist in the
repository does not count either. Pull requests opened by a bot, such as
Dependabot, are not checked, because they do not link issues.

If there is no reference the check is red and its message says how to fix it.
It runs again every time the description is edited. If the GitHub API fails
for a reason other than "not found" (permissions, rate limit, network) the
check fails with that error instead of saying the reference is missing.

## It does not block the merge

A red check does not stop anyone from merging: that needs branch protection
with required checks, which private repositories do not have on GitHub Free
(not verified for this organization). If the team wants a real block, the
organization would have to change plan. If the check ever becomes required,
note that a skipped job (bots) counts as passed.

## Set up (each repository)

Add `.github/workflows/pr-requires-issue.yml`:

```yaml
name: Require an issue on every pull request
on:
  pull_request:
    types: [opened, edited, reopened, synchronize]
permissions:
  issues: read
  pull-requests: read
jobs:
  issue-reference:
    uses: PACO-Interceptor/.github/.github/workflows/pr-requires-issue.yml@main
```

Both permissions are needed: with `issues: read` alone GitHub answers 403 when
the number in the description is a pull request. The organization's Actions
settings must allow reusable workflows from public
repositories (the default policy does). It needs no secret. In a private
repository, pull requests from forks run only if the organization allows
workflows from forks; otherwise the check does not appear.

## Limits and known gaps

- A reference to an issue of another repository is accepted without checking
  that it exists.
- Only the description is read, not the issues linked from the sidebar of the
  pull request.
- Only a number right after a keyword is looked at: in `Closes #9, #10` the
  number `#10` is ignored. `Closes #12abc` counts as `#12`, and an unclosed
  `<!--` hides nothing, so a reference after it still counts.
- The exemption of bots has not been tested with a real bot.
