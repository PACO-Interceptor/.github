# Plane sync

Plane's own GitHub integration is a paid feature, so GitHub issues are sent to
Plane, and their title, text, state, assignees, labels, priority, dates and comments
are kept in step, and pull requests move the state of the work items of their
issues, by a reusable workflow that calls
Plane's REST API. It costs a few seconds of Actions time per event and needs no
machine to be switched on.

## Day to day: what to expect

This is the short version for people who use the sync. The rest of the document
is for whoever maintains it.

**GitHub to Plane.** Open an issue and its work item appears in Plane, with the
title, text, assignees, labels, priority, dates and comments. The line at the end
of the issue text with the Plane identifier (for example `INTER-41`) is the link
between the two: leave it there. Closing, reopening or assigning the issue moves
the work item, and a pull request that references the issue moves it to In
Progress and In Review. Every pull request must reference an issue (`Closes #n`
or `Refs #n`).

**Plane to GitHub.** Most changes made in Plane reach the issue within seconds:
state (Done closes the issue as completed, Cancelled as not planned, any other
state keeps it open), title, assignees, labels, priority, dates and comments.
Two things take longer or work differently:

- **Description.** Plane does not tell us when a description is edited, so the
  Worker looks every five minutes: expect the issue to change within about ten
  minutes. If the issue text was also edited on GitHub since the last sync, or the
  description has an image, a table or a checklist, it is not copied and the
  issue keeps its text.
- **New work item in Plane.** Put on it **exactly one** label with the name of a
  repository (`ws_interceptor` or `drone-detector`) and its issue is created in
  that repository, with the description, assignees, priority, dates and the other
  labels. With two repository labels nothing is created until you remove one.
  Removing the label afterwards changes nothing.

**When something is out of step: `resync`.** Put the label `resync` on the work
item (it must already have its issue). The bot copies the whole work item to the
issue again, title, state, assignees, labels, priority, dates, the comments the
issue does not have and the description, and then removes the label. In a
resync Plane wins: the issue text is replaced even if it was edited on GitHub,
and a work item with an empty description empties the issue text (the old text
stays in the edit history). Assignees and labels that exist only on GitHub are
kept. If the label is still there after a few minutes, the run failed: see
[If a step fails](#if-a-step-fails).

**Good to know.** The label `resync` is never copied to GitHub. An `@` typed in a
description in Plane may notify that person on GitHub. The text of an issue
and its comments appear in Plane formatted as on GitHub (headings, bold, lists,
links, code, quotes and tables); an image appears as a link and a checkbox as ☐
or ☑. From Plane to GitHub, images, tables and checklists are not copied. Issues
with the label `plane-sync-failure` are not synced.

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
4. The Plane identifier (for example `INTER-41`), with a link, is added at the end
   of the issue's text. Not as a comment, because GitHub emails every comment. The
   same line carries an HTML comment, which GitHub does not show, with the
   reference of the last synced description (see Title and text). Leave that
   line at the end of the text.

### Title and text

Editing the title of an issue updates the name of its work item; editing its
text updates the description. Only the field that changed on GitHub is written.
The title overwrites the one in Plane. The text is **not** copied, with a warning
in the log of the run and nothing else, when:

- the description in Plane was edited after the last sync, or
- the issue has no reference (see below) and the description in Plane has
  something the copy would delete: an image, a table, a checklist or any other
  block that is not plain formatted text. With a reference, a description that
  is the one last synced only has what came from GitHub, so nothing is lost.

Both are decided with the reference kept in the line with the link to the work
item: the SHA-256 of the text of the issue and of the description in Plane as
they were last synced. An issue synced before the reference existed has none:
its next edit is copied as always and leaves the reference.

The text is copied as GitHub shows it: the workflow asks GitHub's Markdown API
(`POST /markdown`, mode `gfm`, in the context of the repository) for its HTML and
keeps only what Plane's editor shows, without classes or attributes (a link keeps
its target if it is `http`, `https` or `mailto`). The permalinks of headings are
dropped, a checkbox of a task list becomes ☐ or ☑ and an image becomes its
alternative text inside the link GitHub puts around it. The description starts
with `Written by <author> in <issue>`, or `Created in Plane in <issue>` in an
issue created from Plane: that header tells later runs that the text is
rendered. If GitHub does not answer, the text goes in a `<pre>` as it is, under
the header of earlier versions, `Opened by` or `Created from Plane`, with a
warning in the log.

### Comments

A new comment on an issue is copied to its work item as an internal comment,
with the author's GitHub login and a link to the original; editing or deleting
it on GitHub does the same in Plane. In Plane its author is the owner of the API
key. Its text is rendered as for the description (see Title and text). Every
comment written from a person's account is copied, whatever tool
wrote it; comments of bot accounts are not, nor are pull request comments,
comments that existed before this, or (in a public repository) those of people
outside the team. For comments written in Plane, see
[Comments written in Plane](#comments-written-in-plane).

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

### Plane to GitHub

Moving the work item of an issue to another state in Plane closes or reopens the
issue:

| State of the work item in Plane | Issue on GitHub |
|---|---|
| In the group completed (Done) | Closed as completed |
| In the group cancelled (Cancelled) | Closed as not planned; an issue already closed as duplicate is left as it is |
| In any other group (Backlog, To do, In Progress, In Review) | Open |

The issue is closed even if it has an open pull request. No comment is written,
so that the only notification is GitHub's own for the change of state; who moved
the work item is in Plane's activity log. When the issue already matches,
nothing is done.

Changing the title, the assignees or the labels of the work item changes them in
the issue, without a comment on it:

| Changed in Plane | Issue on GitHub |
|---|---|
| Title | Gets the title the work item has now |
| A person assigned or unassigned | That person is assigned or unassigned; whoever is only assigned on GitHub stays. Someone whose display name in Plane is not a GitHub login is skipped, with a warning in the log |
| A label added | That label is added; if the repository lacks it, it is created with its colour in Plane |
| A label removed | That label is removed; the ones that are only on GitHub stay |
| Priority, start date or due date, only in a repository with a label in `REPOSITORY_LABELS` | The issue field `Priority`, `Start date` or `Target date` gets what the work item has now, and is cleared if it is empty (or `None`) in Plane |
| Description, only in a repository listed in `DESCRIPTION_SYNC_REPOS` | Within about ten minutes, the text of the issue gets the description the work item has now (see [Description edited in Plane](#description-edited-in-plane)) |

#### Description edited in Plane

Plane's webhook is not enough to notice an edit of a description, so the Worker
looks for them every five minutes, in the repositories listed in its variable
`DESCRIPTION_SYNC_REPOS`. It starts a run only when the description is not the one
the reference in the issue says was last synced, so a work item touched for any
other reason starts nothing.

The description is **not** copied, with a line in the log of the run and nothing
else, when:

- the text of the issue was edited on GitHub after the last sync,
- the description has something an issue cannot show: an image, a table, a
  checklist or any other block that is not plain formatted text, or
- the issue has no reference of the last synced description, or its link to the
  work item is not at the end of the text.

The link to the work item and the collapsed section with earlier comments stay.
A description that started as the text of an issue loses its header. If the
text was rendered (header `Written by` or `Created in Plane`), the rest is
translated to Markdown like the description of a new issue, so formatting that
the translation does not know (nested lists, the language of a code block,
mentions, which become links) may come back different from what was typed on
GitHub. If it is in a `<pre>` (header of earlier versions), that text is kept as
the Markdown it was, and only what was added around it in Plane is translated.

#### Resync

Putting the label `resync` on a work item that has its issue copies the work item
to the issue again: title, open or closed, description, assignees, labels,
priority and dates (these two only with a label in `REPOSITORY_LABELS`), and the
comments written in Plane that the issue does not have yet. Plane wins: the text
of the issue is replaced even if it was edited on GitHub, or if there is no
reference of the last synced description. What is never done:

- A description with something an issue cannot show (an image, a table...) is
  not copied; the rest of the resync is.
- Assignees and labels that are only on GitHub are not removed, and comments that
  are already in the issue are neither posted again nor updated.

When it is done the label disappears from the work item. It is never copied to
GitHub. If the run fails the label stays: once the cause is fixed, re-run the
failed jobs, or remove the label and put it again.

Each project needs its own label named `resync` (any case), with its id in the
variable `RESYNC_LABELS` of the Worker.

#### Creating an issue from Plane

Each repository can have a label in its Plane project that stands for it, listed
in the variable `REPOSITORY_LABELS` of the Worker. A work item without an issue
gets one in that repository when **it has exactly one of those labels** and is
not in Done or Cancelled: on creation, when the label is put on an older work
item, or when a labelled work item is reopened. With two repository labels
nothing is created until one is removed. Removing the label afterwards changes
nothing.

The issue gets the title, the description translated to Markdown, the assignees,
the priority, the dates and the other labels of the work item (the repository
label is not copied), and the line with the link back. The work item gets the link to the issue and its
`external_id`, so from then on it is synced like any other. In the description:

- Images, tables, checklists and other blocks without an equivalent are replaced
  by a note such as `*(see Plane: image)*`, and that description is then
  protected from edits of the issue (see Title and text).
- A mention of a member becomes a mention on GitHub if the display name is a
  GitHub login. Any other `@` in the text notifies nobody.
- Later edits of the description in Plane are copied to the issue as described in
  [Description edited in Plane](#description-edited-in-plane).

This, and everything else that is switched on by `REPOSITORY_LABELS`, stays off
for a repository that no label stands for. Renaming or recolouring a label in
Plane is not copied.

#### Comments written in Plane

A comment written in a work item that has its issue is posted on the issue by
`github-actions[bot]`, starting with the name of who wrote it, with the same
translation and the same rule for mentions as the description. Editing or
deleting it in Plane edits or deletes the copy. Comments written by `GitHub Sync`
(which include the copies of GitHub comments) are not sent.

The comments a work item had before its issue was created are not posted one by
one: they go in a collapsed section at the end of the issue's text, and later
edits or deletions of those are not copied.

Plane's webhook does not say which issue a comment belongs to, so the Worker
starts a run in every repository that has a repository label, and the runs of
the repositories that do not have the issue end without doing anything.

How it works:

1. Plane sends a webhook to a Cloudflare Worker ([`plane-webhook/`](../plane-webhook/)).
2. The Worker checks Plane's signature and ignores everything that is not a
   change of a synced field of a synced work item of an enabled repository, or a
   work item that asks for an issue, and everything written by the account
   `GitHub Sync` (but not a change of labels or assignees, nor the label `resync`: such
   a change leaves `updated_by_id` as it was, so it may still name `GitHub Sync`;
   the echo of what the bot wrote changes nothing, because the issue already has it). For the rest, it starts `plane-sync.yml` in the repository of
   the issue with `workflow_dispatch`, as a GitHub App whose only write
   permission is Actions. The input `previous_values` says what changed and which
   people or labels the work item had before; a work item whose issue is not
   known yet is sent with the issue number `0`, and `previous_values` says what
   to do with it.
3. That run calls the reusable workflow, which checks that the work item belongs
   to that issue, reads what it has **now** in Plane and changes the issue with
   the token of the run: one job closes or reopens it, when the state changed,
   and another one copies the fields. The logs stay in the private repository.

For descriptions there is no delivery to start from: a Cron Trigger runs the same
Worker every five minutes. It asks Plane for the work items of each project of
`DESCRIPTION_SYNC_REPOS`, keeps the ones updated in the last ten minutes, reads
their issues as the App and compares the SHA-256 of each description with the one
in the reference of its issue. When they differ it starts the same workflow, with
`description` in `previous_values`. It stores nothing between runs.

Because the run reads the current values:

- Deliveries that arrive twice and runs started by hand end in the same result.
- Each issue has one queue for its state, where GitHub keeps only the newest
  waiting run: of several state changes within seconds the last one is applied,
  which is enough because that run reads the current state.
- Each issue has another queue for its fields (`queue: max`), where no waiting
  run is replaced. A run only adds or removes the people and labels that differ
  between its previous values and the current ones, so a cancelled run would
  lose its change.
- There is no loop: what a run does with its token starts no workflows, and the
  Worker drops what `GitHub Sync` writes in Plane.
- If the issue and the work item are changed at about the same time, one on each
  side, the last change to reach Plane wins.

The tests of the Worker need Node 22 and nothing installed:
`node --test plane-webhook/*.test.mjs`.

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
  workflow_dispatch:
    inputs:
      work_item_id:
        description: Id of the Plane work item that was moved
        type: string
        required: true
      issue_number:
        description: Number of the issue of that work item
        type: string
        required: true
      plane_user_id:
        description: Id of the Plane user who moved it
        type: string
        required: false
      previous_values:
        description: Plane values before the change, as JSON
        type: string
        required: false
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
    with:
      work_item_id: ${{ inputs.work_item_id }}
      issue_number: ${{ inputs.issue_number }}
      plane_user_id: ${{ inputs.plane_user_id }}
      previous_values: ${{ inputs.previous_values }}
    secrets: inherit
```

`workflow_dispatch`, its inputs and the `with` block are what
[Plane to GitHub](#plane-to-github) needs. The file must be called
`plane-sync.yml` and be on `main`: that is what the Worker starts.

This repository is public, so the organization's Actions settings must allow
using reusable workflows from public repositories. If a run fails because the
workflow cannot be found or is not allowed, check that setting first.

## Set up Plane to GitHub (once)

The secrets below are only pasted where the steps say. Never write them in a
file of a repository or in a message.

1. **GitHub App.** Organization settings, Developer settings, GitHub Apps, New
   GitHub App: no webhook, repository permissions **Actions: Read and write** and
   **Issues: Read** and no other, installable only on this organization. Issues is
   only used to notice descriptions edited in Plane: without it everything else
   works. A permission added to an existing App also has to be accepted in the
   installation of the organization. Note its App ID, generate a private key (a
   `.pem` file) and install the App only in the repositories that must react to
   Plane.
2. **Worker.** The Cloudflare account (free plan) is registered with the email of
   the shared account `GitHub Sync`, so whoever can sign in as `GitHub Sync` can
   get into it and it does not depend on one person. Create a Worker from the
   Hello World template. Its web editor does not find a second module, so
   [`logic.mjs`](../plane-webhook/logic.mjs) and
   [`worker.mjs`](../plane-webhook/worker.mjs) are pasted as a single file. From
   the root of this repository, this writes that file as `worker.js`:

   ```bash
   { sed -E 's/^export (async function|function|const)/\1/' plane-webhook/logic.mjs; grep -v 'from "./logic.mjs"' plane-webhook/worker.mjs; } > worker.js
   ```

   Replace the whole code of the Worker with it and deploy. Opening the Worker's
   URL must then show `Only POST is accepted`. Do the same to update it after
   either file changes here: merging does not deploy anything.
3. **Variables of the Worker** (its Settings, Variables and secrets):
   - `GITHUB_APP_ID`: the App ID of step 1.
   - `GITHUB_SYNC_USER_ID`: the Plane user id of `GitHub Sync`, which is the
     `updated_by_id` of the webhooks caused by the GitHub to Plane sync.
   - `REPOS`: a JSON object with the enabled repositories and the id of the Plane
     project of each one, for example
     `{"PACO-Interceptor/some-repository": "<Plane project id>"}`.
   - `REPOSITORY_LABELS`, optional: a JSON object with the id of the label that
     stands for each repository in its Plane project, for example
     `{"<Plane label id>": "PACO-Interceptor/some-repository"}`. Add a repository
     here only once its caller runs a version of the workflow that knows the
     issue number `0`.
   - `RESYNC_LABELS`, optional: a JSON list with the id of the label `resync` of
     each Plane project, for example `["<Plane label id>"]`. Without it the label
     does nothing. Add it only once the callers of that project run a version of
     the workflow that knows the resync.
   - `DESCRIPTION_SYNC_REPOS`, optional: a JSON list with the repositories of
     `REPOS` whose descriptions edited in Plane are copied, for example
     `["PACO-Interceptor/some-repository"]`. Empty or missing switches the check
     off. Add a repository here only once its caller runs a version of the
     workflow that knows `description`. It also needs:
     - the secret `PLANE_API_KEY`: a personal access token of `GitHub Sync`, and
     - a Cron Trigger with the schedule `*/5 * * * *` (the Worker's Settings,
       Trigger events).
   - Secret `GITHUB_APP_PRIVATE_KEY`: the whole `.pem` file, as GitHub gave it.
4. **Webhook.** Plane, workspace settings, Webhooks: create one with the URL of
   the Worker and only work item events and work item comment events (the second
   ones are only needed for the comments written in Plane). A project filter is
   optional for work item events, because the Worker already filters with `REPOS`.
   With comment events, limit it to the synced projects: a comment delivery does
   not name its project, so a comment in any other project would start runs and
   use up the quota of the API key. Plane shows its secret
   (`plane_wh_...`) when the webhook is created: paste it in the Worker as the
   secret `PLANE_WEBHOOK_SECRET`.

To enable one more repository: give it the caller above, install the App in it
and add it to `REPOS` (and to the project filter of the webhook, if there is one).

## If a step fails

The steps run in order and stop at the first error, with Plane's reason in the
log. If the work item was created and a later step failed, the log already says
which one (`Created INTER-41 (id ...)`): finish it by hand in Plane or delete it.
Do not re-run the workflow for that issue, because a repeated `external_id` may
create a duplicate: Plane's behaviour for it is not documented.

When the issue was being created from Plane, the run can be re-run: it looks for
the issue an earlier run created, among the 100 most recent ones, before creating
another. If the log says that the work item was linked to another issue while
the run was working (two repositories claimed it at once), close or delete by
hand the issue it names as left over.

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

### A change in Plane does not reach its issue

First look at the Actions tab of the repository of the issue. If there is a
failed run, the problem is in the workflow and the causes above apply. If there
is **no run at all**, the Worker did not start it. That is the only kind of
failure with no alert by email, because no run fails and no issue is opened: look
at the logs of the Worker in Cloudflare and at the webhook in Plane's workspace
settings.

- **Plane disabled the webhook.** When the Worker answers with an error, Plane
  retries and after several failures disables the webhook. Fix the cause that the
  log of the Worker shows and then enable the webhook again in Plane. Do not
  expect what was moved in the meantime to be sent again: move those work items
  once more, or start their runs by hand (below).
- **The Worker answers 502**: it could not start the workflow in any of the
  repositories of the delivery, and its log has GitHub's answer. A comment goes to
  every repository with a label: if only some of them fail, the Worker answers 202
  so that Plane does not disable the webhook, Plane does not retry and the failure
  is only in the log of the Worker. Usual causes: the App is not installed in that repository
  (404: install it); the private key was deleted or revoked (401: generate a new
  one in the App and paste it as `GITHUB_APP_PRIVATE_KEY`); the workflow of the
  repository has no `workflow_dispatch` or is disabled (422 or 403: compare it
  with the caller in [Set up](#set-up-each-repository) and enable it).
- **The caller does not declare `previous_values`**: closing and reopening work,
  but for a change of title, assignees or labels GitHub refuses the dispatch
  (422) and the Worker answers 502, so Plane ends up disabling the webhook, for
  state changes too. Every enabled repository needs the input of the caller in
  [Set up](#set-up-each-repository) before the Worker that sends it is deployed.
- **The Worker answers 500 to every delivery**: check that its variables `REPOS`
  and `REPOSITORY_LABELS` are valid JSON (double quotes, no trailing comma). Plane retries these too and
  ends up disabling the webhook. Fix the variable in Cloudflare, deploy it and
  enable the webhook again in Plane if it was disabled.
- **The Worker answers 401**: `PLANE_WEBHOOK_SECRET` is not the secret of the
  webhook. A webhook that was created again has a new secret.
- **The Worker answers 200 `Ignored: ...`**: the answer says why, for example a
  repository that is missing from `REPOS` or has another project id there.
- **Only descriptions do not arrive.** They do not come with the webhook but with
  the Cron Trigger, and a failure there sends no email either. Look at the logs of
  the Worker for its scheduled runs: none at all means that the Cron Trigger is
  missing; `Could not get a token ... Issues: Read` that the App lacks the
  permission or it was not accepted in the organization; `Plane answered 401` that
  the secret `PLANE_API_KEY` of the Worker is not valid; `without description_html`
  that Plane stopped including descriptions in the list of work items. If there
  is a run in the Actions tab and the text did not change, the log of that run
  says why it was not copied.

To check each half on its own:

- The Worker is up and rejects unsigned requests if this prints `401`:

  ```sh
  curl -s -o /dev/null -w '%{http_code}\n' -X POST <url of the Worker> -d '{}'
  ```

- The workflow works without the Worker, with the id of a work item and the
  number of its issue (this really closes or reopens the issue if it does not
  match the work item):

  ```sh
  gh workflow run plane-sync.yml -R PACO-Interceptor/<repository> \
    -f work_item_id=<work item id> -f issue_number=<number> -f plane_user_id=<Plane user id>
  ```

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
- Creating an issue from a work item uses about twelve requests (members to find
  who asked for it, project, work item twice before creating and once after,
  states, members again, labels, comments, the change, the links and adding the
  link; one more for every further page of 100 labels or comments). A
  delivery about a labelled work item that already has its issue, or that is in
  Done, starts a run that uses three or four and creates nothing. An edit of the
  text of an issue can use one or two more than before, to read the description.
- The check of descriptions uses one Plane request per project every five
  minutes, and a run it starts uses five to seven. It only sees work items updated
  in the last ten minutes: an edit made while the Cron Trigger was off for longer
  is noticed the next time its work item is touched, or with a resync.
- That check reads one page of 100 work items per project and asks Plane for the
  last updated first. Whether Plane honours that order was not verified: if it
  does not, everything works while the project has fewer than 100 work items, and
  beyond that some edits are not noticed. It also relies on that list including
  `description_html`, which was checked on 2026-12-17 (an edit made in Plane
  reached its issue three minutes later); without it the Worker would log a
  warning and copy nothing. At most 15 work items are checked per run, because
  the free plan of Cloudflare allows 50 subrequests.
- A description edited in Plane whose copy is refused (the text was edited on
  GitHub too, or it has an image) still differs from the reference, so it starts
  a run that copies nothing, up to two times, and again whenever its work item is
  touched.
- The text of a description that started as the text of an issue is copied back
  as it is, so a mention typed inside it in Plane notifies that person on GitHub.
- A resync uses about eighteen Plane requests (one more for every further page of
  labels or comments). It reads up to 10 pages of 100 comments on each side, and
  with more it fails without posting any. On a work item without an issue it does
  nothing and the label stays. A comment written in Plane while the resync is
  running can be posted twice. If another state change in Plane replaces the
  resync's waiting state job, the label is not removed and no failure is reported.
  With an empty description in Plane, a resync empties the text of the issue; the
  previous text stays in the edit history of the issue.
- The workflow has the ids of the organization's issue fields `Priority`, `Start
  date` and `Target date` written in it (`issue_field_ids`), because listing them
  through the REST API needs an organization permission, which a workflow cannot
  grant to its token. A field that is deleted and created again has a new id,
  and the ids have to be changed there.
- A comment written in Plane starts one run per repository that has a repository
  label (two in a project shared by two repositories). The run of the repository
  of the issue uses about five requests; the other ones use three.
- A pull request event uses one request to read the project and, for each issue
  it references or has just stopped referencing, up to six (work item, links,
  link change, states, state change, comment); one more to create In Review, and
  one more for every further page of 100 links, up to 10 pages. A pull request
  that references no issue uses none.
- A run started by a state change in Plane uses four requests (members, project,
  work item, states), whether it changes the issue or not. A run started by a
  change of title, assignees or labels uses four (members to find who made it,
  work item, members again, labels;
  one more for every further page of 100 labels, up to 10 pages), and both add
  up when the state changes in the same delivery.
- A label added in Plane is created in the repository of the issue if it is
  missing there, so when several repositories share a Plane project, each one
  gets the labels used on its own issues. A label or a member that is no longer
  in the Plane project when the run starts cannot be matched by name and is
  skipped, with a warning in the log.
- Any state change of a synced work item counts, also one made by an automation
  of Plane: an automation that closes work items closes their issues too.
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
- The description of the work item is the issue text rendered by GitHub, so a
  copy back to GitHub after an edit in Plane is a translation of that HTML, not
  the original Markdown (see Description edited in Plane). A table that came from
  GitHub keeps the description from being copied back, as one added in Plane.
  Descriptions written before the text was rendered still have it in a `<pre>`
  and are translated as before.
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
