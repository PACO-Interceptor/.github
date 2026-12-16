# Plane sync

Plane's own GitHub integration is a paid feature, so GitHub issues are sent to
Plane, and their title, text, state, assignees, labels, priority, dates and comments
are kept in step, and pull requests move the state of the work items of their
issues, by a reusable workflow that calls
Plane's REST API. It costs a few seconds of Actions time per event and needs no
machine to be switched on.

## What it does

When an issue is opened (in a public repository, only by an owner, organization
member or collaborator; see the limits below):

1. The Plane project is read to get its identifier (for example `INTER`).
2. A work item is created in it, with the issue title and text,
   `external_source = github` and `external_id = <owner>/<repo>#<number>`. If
   the issue is opened already assigned, it is created in To do (the state an
   assignment gives) instead of Backlog. Its assignees are assigned too (see
   Assignees).
3. A link to the issue is added to the work item.
4. The Plane identifier (for example `INTER-41`) is commented on the issue.

### Title and text

Editing the title of an issue updates the name of its work item; editing its
text updates the description. Only the field that changed on GitHub is written,
and it overwrites what was typed in that field in Plane: notes that must survive
go in Plane comments.

### Comments

A new comment on an issue is copied to its work item as an internal comment,
with the author's GitHub login and a link to the original; editing or deleting
it on GitHub does the same in Plane. In Plane its author is the owner of the API
key. Every comment written from a person's account is copied, whatever tool
wrote it; comments of bot accounts are not, nor are pull request comments,
comments that existed before this, or (in a public repository) those of people
outside the team. Comments written in Plane are left alone.

### Labels

A new work item gets the labels of its issue, and adding or removing a label on
GitHub adds or removes **only that label**: the ones put by hand in Plane stay.
Labels are matched by name, in any case; a label the Plane project lacks is
created with its GitHub colour. The label `plane` is ignored. Renaming or
recolouring a label is not copied. Creating labels needs the `Admin` role in the
Plane project for the account that owns the API key.

### Priority and dates

The organization's issue fields `Priority`, `Start date` and `Target date` go to
the priority, start date and due date of the work item. Only the field that
changed is written (a date goes with the other one, if the issue has it), and
clearing it on GitHub clears it in Plane. The `Effort` field and any other are
not copied. The options of `Priority` must be named `Urgent`, `High`, `Medium`
and `Low` (Plane's names, in any case), or Plane refuses them. The caller must
listen to `field_added` and `field_removed`.

### Assignees

A Plane account is matched with a GitHub user by its **display name** (Plane:
profile settings), which must be the GitHub login; case does not matter. Only
members of the Plane project can be assigned. When there is no match, the run
ends without error, with a warning in the log, and that person is not assigned.

Assigning or unassigning someone on GitHub adds or removes **only that person**
in the work item: whoever was added by hand in Plane stays. What the issue has
when the run starts decides, so events that arrive out of order end in the same
result. No comment is written; Plane's own activity log records the change.

The caller must listen to `unassigned`, otherwise removals are never sent, and
to `edited` for title and text.

### Closing, reopening and assigning

When an issue is closed, reopened or assigned, the work item of that issue is
looked up by its `external_id` and its state may change. GitHub decides only
what it has (open or closed) and does not overwrite what was decided by hand in
Plane:

| Event on GitHub | State in Plane | When |
|---|---|---|
| Closed as completed | Done | always |
| Closed as not planned or as duplicate | Cancelled | always |
| Reopened | To do | always |
| Assigned to someone | To do | only if the work item is in Backlog |

Removing the last assignee changes nothing. States are found by their group
(backlog, unstarted, completed, cancelled), not by name or id, because ids differ
in each project; if a group has several states the default one is used, then the
first by order.

When the state changes, an internal comment on the work item says who did it on
GitHub and why, with `external_source = github`. When nothing changes (for
example an assignment on a work item that is already in progress) there is no
comment.

If no work item has the `external_id` of the issue, nothing is created and the
run ends without error, with a notice in the log. That is the case for issues
opened before this workflow existed, whose work items were created by Plane's
own integration with another `external_id`: they have to be linked once by hand
or with a script, otherwise a work item created here would duplicate them.

Each issue has its own queue, so a close and a reopen seconds apart are applied
in order. GitHub keeps only the newest waiting run and cancels older waiting
ones, so of several events within seconds the last one wins, even if it changes
nothing: a close followed at once by an assignment can lose the close.

### Pull requests

A pull request counts for every issue it references with `Closes`, `Fixes`,
`Resolves` or `Refs` in its description (the same references as in
[pr-requires-issue.md](pr-requires-issue.md)) and for the issues linked to it
from the sidebar. The issue can be in another repository of the organization, as
long as its work item is in the same Plane project.

The work item of each of those issues gets a link to the pull request, with the
state of the pull request in its title: `GitHub PR <owner>/<repo>#<number>:`
followed by `draft`, `in review`, `changes requested`, `merged` or `closed`. The
state of the work item is computed from those links, so pull requests of several
repositories count together:

| Pull requests of the work item | State in Plane |
|---|---|
| Any open one is a draft or has changes requested | In Progress |
| All the open ones wait for review | In Review |
| None is open, and the work item has assignees | In Progress |
| None is open, and the work item has no assignees | To do |

A pull request has changes requested while the last review of some reviewer asks
for them and that reviewer has not been asked to review again. What GitHub has
when the run starts decides, not the event.

A work item in Done or Cancelled is not moved, nor is that of a closed issue of
the same repository; only the link is updated. Merging a pull request with
`Closes` closes the issue, which moves the work item to Done as described above.
Reopening the issue puts it in To do, and the next event of one of its pull
requests moves it from there.

Removing a reference by editing the description deletes the link to the pull
request from that work item and computes its state again from the links left.

In Review is the state of the group "started" whose name contains "review"; if
the project has none, the workflow creates `In Review` (this needs the `Admin`
role in the Plane project for the account that owns the API key). In Progress is
the default state of that group or the first by order, leaving out the ones with
"review" in their name. When the state changes, an internal comment on the work
item says which pull request caused it.

Pull requests opened by bots and pull requests from forks (which get no secrets)
are left out. An issue without a work item is skipped, with a notice in the log.
All the pull request runs of a repository wait in one queue and none is
replaced.

Plane to GitHub sync is not done yet.
A change made in Plane is not sent to GitHub.

## Set up (each repository)

The organization is on GitHub Free and its repositories are private. On that
plan, private repositories cannot read organization-level secrets or variables
(GitHub's documentation says so), so the three values below are created **in
each repository** (Settings, Secrets and variables, Actions):

- Secret `PLANE_API_KEY`: a personal access token of the shared Plane account
  `GitHub Sync` (signed in with Google), without expiry, created in the settings
  of its profile. It is not a workspace token. Never write it in a file or a
  message.
- Variables `PLANE_WORKSPACE_SLUG` and `PLANE_PROJECT_ID`.

If the organization moves to a plan that allows organization-level secrets,
they can be created once there and shared with the repositories instead.

Then add `.github/workflows/plane-sync.yml` to the repository:

```yaml
name: Sync issues with Plane
on:
  issues:
    types: [opened, edited, closed, reopened, assigned, unassigned, labeled, unlabeled, field_added, field_removed]
  issue_comment:
    types: [created, edited, deleted]
  pull_request:
    types: [opened, edited, reopened, closed, ready_for_review, converted_to_draft, review_requested, review_request_removed]
  pull_request_review:
    types: [submitted, dismissed]
permissions:
  issues: write
  pull-requests: read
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

## If it stops working

When a job fails, the workflow opens an issue with the label `plane-sync-failure`
in the repository where it failed, or comments on the one that is already open. It
links the failed run and mentions whoever triggered it, unless it was a bot. The
log of the run has the error. The usual causes:

- `PLANE_API_KEY` is missing or its token was revoked: sign in to Plane as
  `GitHub Sync` (any of the four owners can), create a personal access token in
  the settings of its profile and set it as the secret `PLANE_API_KEY` in each
  of the three repositories.
- The account `GitHub Sync` has no role in the Plane project: give it the
  `Admin` role, which creating labels and states needs.
- `PLANE_WORKSPACE_SLUG` or `PLANE_PROJECT_ID` is missing or wrong: fix the
  variable in the repository.
- Plane is down: wait until it is back.
- The workflow cannot be found or is not allowed: check the Actions setting
  described at the end of [Set up](#set-up-each-repository). No job starts then,
  so no issue is opened either.

Once it is fixed, re-run the failed runs and close the issue. The exception is
the run of an opened issue whose log already says `Created ...`: finish that
work item as described in [If a step fails](#if-a-step-fails), without
re-running it.

## Limits and known gaps

- Issues with the label `plane-sync-failure` are never synced. If the job that
  opens them fails too, all that is left is the red run.
- Plane's API allows 60 requests per minute per key; a new issue uses three (five if it already has
  assignees, because the states and the members are read too), a state change five (read the project, find the work item, read the states,
  change, comment) and an assignee change four (project, work item, members, change); an assignment runs both the state and the assignee
  jobs, so it can use nine. A new issue with labels uses one request
  per label to look it up (one more if it has to be created); a label change uses three to five (project, work item, label look-up,
  creation if missing, change). Every further page of 100 labels adds one request
  per look-up, up to 10 pages. A field change uses three (project, work item, change), and a new issue with
  labels or fields one more to set them. An edit uses three (project, work item, change) and a comment three or four (project,
  work item, list of comments and, if something changes, the change; one more
  for every further page of 100 comments, up to 10 pages).
- A pull request event uses one request to read the project and, for each issue
  it references or has just stopped referencing, up to six (work item, links,
  link change, states, state change, comment); one more to create In Review, and
  one more for every further page of 100 links, up to 10 pages. A pull request
  that references no issue uses none.
- Unlinking an issue from the sidebar of a pull request fires no event, and
  nothing says which issues were linked before: the link to the pull request
  stays in the work item, and keeps counting with the state it had, until it is
  deleted by hand in Plane. Linking an issue from the sidebar fires no event
  either: it is picked up at the next event of the pull request.
- The token of the run cannot see the issues of other private repositories
  among the ones a pull request closes. A `Closes` written in the description is
  recognised anyway, but an issue of another private repository that is only
  linked from the sidebar is not seen at all.
- A pull request with `Closes` merged into a branch that is not the default
  one does not close its issue, and this job does not move the work item
  either: it stays in the state it had until someone closes the issue.
- The caller must grant `pull-requests: read`, even if it sends no pull
  request events: the reusable workflow asks for it, and without it the whole
  run can fail, including the jobs that sync issues.
- A pull request only reaches work items in the Plane project of its own
  repository. An issue of another repository that has its work item in another
  project is skipped.
- If a pull request run fails, its link keeps the old state until the next event
  of that pull request. Runs of two repositories that touch the same work item
  at the same time are not queued together.
- An issue opened already assigned fires `opened` and `assigned` almost at once:
  the state job may run before the work item exists and then finds nothing;
  if it finds it, it is already in To do and nothing changes. Either way the
  creation job puts it in To do itself.
- GitHub reports an empty change of the text when only the title is edited, so
  such a change is ignored. The cost: text added to an empty issue in the same
  edit as its title is copied only at the next edit of the text.
- If the state changes but the comment fails, a re-run finds the work item
  already in the target state and does not comment again.
- The description of the work item is the issue text inside a `<pre>` block, so
  Markdown is shown as plain text.
- The state job has no author filter, because it only touches work items that
  already exist.
- For opened issues: in a private repository every issue is sent, because only people with access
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
