---
name: change
description: Use BEFORE any change to files or code, including small ones, to interview the person, decide with them how big the workflow should be, and assign roles (planner, executor, reviewer). Trigger before editing, creating or deleting files.
---

# Change

Interview adapted from the grilling skill by Matt Pocock (MIT license, see
`LICENSE-grilling`).

Every change to files goes through this skill. It has no size threshold: the
agent proposes the workflow and the person confirms it.

Whichever path is taken, two things are mandatory: the change is made on its own
branch, never on the main branch, and `bash init.sh` passes before approval is
asked for. One exception to the branch: documentation that the repository's
rules send straight to the main branch is committed there, with no pull
request; `bash init.sh` and the approval of a person still come before the
push. If the repository has no `init.sh`, tell the person and let them
decide.

## 1. Interview

If a plan already agreed with the person exists (on the issue or given to you),
do not interview them again or launch a planner: ask only about the gaps, and
continue with that plan.

Run the interview and the size decision in the main session, never in a
subagent: a subagent cannot ask the person and would invent the answers.

- Ask one question at a time. Give each question its recommended answer,
  worded so that a plain "yes" accepts it.
- Look up facts yourself (read the code, search the repository; use a
  clean-context subagent if the search is large). Only decisions belong to the
  person.
- Walk every branch of the design until none is left unvisited, then restate
  your understanding and get the person's confirmation.
- If the project configuration asks for rounds, ask several questions at once.
- When the change adds or alters a mechanic, ask what limits it or balances it
  against the alternative: what stops it from being always better or always
  worse. A requirement that surfaces late forces a second planner.

## 2. Size the flow

After the interview, propose in ONE sentence either "direct" or "full flow" and
why, saying in it whether the change deserves a new or changed test (see the
rules for tests of `code-rules`). The person confirms or overrides; if they ask
for one of the two (for example to try the agents), follow it. Do not use
numeric thresholds (lines, files); judge the risk and the number of open
decisions.

## 3. Direct path

1. Create the branch for the change (not for documentation that goes straight
   to the main branch).
2. If the rules for tests call for a new or changed test, write it first
   and see it fail (a bug always gets one that reproduces it). Otherwise say why
   there is none.
3. Make the change.
4. Run `bash init.sh` until it passes, following the rules for tests.
5. If the change produces a deliverable that is not code (a document, PDF,
   spreadsheet, image or generated data file), reopen it and check it: it opens,
   its text is what was expected, every figure traces to its source and no
   placeholder is left. Say in the approval how it was checked, and what could
   not be checked.
6. Get human approval, as in step 6 of the full flow, before the pull request is
   opened, or before the push for documentation that goes straight to the main
   branch.

## 4. Full flow

The plan lives in a comment on the GitHub issue of the task. If there is no
issue, ask for it to be created before planning (every pull request of the team
has one). The main session creates the branch of the change before launching
the executor, and names it in the executor's prompt.

Publishing on GitHub needs the person's yes: show the text of the plan, or of
the issue of a finding, before posting it.

1. Planner: writes the plan with the files to touch, the change in each, the
   expected effect, acceptance criteria as commands, what is out of scope and
   the documentation affected. The planner receives only the result of the
   interview, not the whole conversation. Keep the plan as short as it can be: a
   long plan is reread in full by every executor. The plan says which tests each
   step adds, or why it needs none, and names every existing test that has to be
   changed, deleted, disabled or weakened, with what changes and why. If a step
   produces a deliverable that is not code, the plan says how it will be checked
   once generated. The planner writes the plan to a temporary file outside the
   repository. The main session shows it to the person and, once they agree,
   publishes it on the issue with `gh issue comment <n> --body-file <plan file>`.
   The comment may be public, so it carries no secrets and no personal data. If
   it cannot be published (no access to GitHub), their yes is still needed: give
   the executor and the reviewer the path of the plan file in place of the issue
   and say so in the approval sheet.
2. Executor: one executor per feature, not per step. It reads the plan from the
   issue (`gh issue view <n> --comments`) and applies ONLY the plan, all its
   steps in a row, tests first where a step has them, with one commit per step
   on the working branch. It does not wait for human approval between steps
   (waiting is what made executors expire and be relaunched, rereading
   everything). If the plan is long, say in its prompt which section to apply
   and which are already done. Mutation checks (edit, run tests, revert) cover
   only the step in progress; do not repeat earlier ones unless the step touches
   that logic. After generating a deliverable that is not code, it reopens the
   file and runs the checks the plan names, and lists the result in its summary,
   or what it could not check. The summary also gives the command and output of
   each test seen failing before its code.
3. The executor stops anyway, and returns the question, when: a design decision
   is missing; a test fails for no clear reason; a step changes something the
   person did not expect; an existing test would have to be changed, deleted,
   disabled or weakened and neither the plan names it nor does it prove a
   behaviour the plan changes or removes. After a reviewer FAIL, the executor is
   relaunched with the reasons, for at most three rounds (each round is a fix by
   the executor followed by a new review). If the review after the third fix
   still ends in FAIL, the main session stops, tells the person the reasons that
   are still open and lets them decide; it does not relaunch again.
4. Reviewer: has a clean context, reads the plan from the issue, gets the
   executor's summary in its prompt as the main session received it, compares the
   diff with it and gives a verdict, PASS or FAIL, with the reasons. It gives
   FAIL if any rule for tests is broken, if important behaviour changed
   with no test covering it, or if an existing test was changed without the
   executor saying so: the person must learn of it, so the executor must not be
   able to rewrite tests silently. It also gives FAIL if the plan names a check
   for a deliverable that is not code and nothing shows it was run.
5. Optional project roles (for example `wiki-documenter`) run where the project
   configuration says; their output is kept only after PASS.
6. The person approves once, at the end and before the pull request is opened.
   The author of the change may be the one who approves. The main session gives
   a short approval sheet: what was asked and what was done in a few lines, the
   tests added, changed or deleted and why (or why there are none), whether
   `bash init.sh` passes, how each deliverable that is not code was checked, and
   the reviewer's verdict with its open findings.
   Reading every diff does not scale with the volume agents produce, so the code
   of the commits is shown only for sensitive changes: secrets or `.env`;
   permissions, hooks and configuration (agent and skill
   definitions and the workflow rules of `CLAUDE.md` included); new dependencies or version changes;
   deletions, renames and data migrations; and any existing test deleted,
   disabled, weakened or given a different expected result. For a sensitive
   change, also recommend that a second person reviews it. In a project with CI,
   the approval may happen on the open pull request instead. Nothing is merged
   without human approval.

If an agent dies on an API error (for example a safeguard of the model), check
what it left done (commits, files) and launch it once more the same way. If it
fails again, tell the person and ask whether to use another model or do the step
in the main session.

A change asked for after PASS that only moves or rewraps text, without changing
behaviour or meaning, is made by the main session, which runs `bash init.sh` and
says in the approval sheet that it was not reviewed. Anything else goes back to
the executor and the reviewer. The sheet also says where the result departs from
the published plan.

Resuming an agent can fail (for example "No transcript found for agent ID"
after a long wait). Never depend on it: write every prompt so that a fresh
agent could take over, with the issue number and plan section, what is done and
what is next.

### Who may write what

Every role can write, so that each one leaves a record of what it found or
did, not only in the conversation. Each role writes only its own output:

- Planner: the plan, in the temporary file. It does not touch code.
- Executor: code, tests and documentation, exactly as the plan says. It
  commits on the working branch, one commit per step, but never pushes, never
  opens the pull request and never merges. Those wait for human approval. The
  executor changes only the existing tests the plan names or that prove a
  behaviour the plan changes or removes, and lists each one in its summary with
  the reason.
- Reviewer: the verdict (PASS or FAIL, with reasons), in a file next to the
  temporary plan file, outside the repository; the main session copies it into
  the pull request description. It does not modify the code it reviews, so that
  it stays independent.

The system cannot enforce this by agent type, it only tells apart agents that
can write from agents that cannot. So: launch every role with an agent type
that can write (never a read-only type such as Plan or Explore), state in its
prompt which single file it may write, and check the diff afterwards.

## 5. Project configuration

A project configures the workflow in a "Change workflow" section of the
`CLAUDE.md` of its repository: extra roles (for example `wiki-documenter`),
when each one runs, and any wording of its own for the verdict (for example
GREEN / RED instead of PASS / FAIL).

The three common roles are launched with the subagent tool, with
`subagent_type` set to `team-workflow:planner`, `team-workflow:executor` and
`team-workflow:reviewer`. Do not pass `model` or effort: each agent file already
fixes them, and a `model` passed in the call would override it.

## Rules

The rules for code and for tests live in the `team-workflow:code-rules` skill,
the single place for them. The planner, executor and reviewer agents load it by
themselves; on the direct path, load it before writing anything.

- Report failures exactly as they are; never soften them.
- "Done" means the tests pass, not that an agent says so.
- Never skip the interview because the change looks small: the size is decided
  in step 2, with the person.
- Never lose an open finding: the approval sheet lists every one that was not
  fixed (from the reviewer or the executor), and the main session asks to record
  them in the project's pending list (its issues), saying where they come from.
  If the person says no, they go in the pull request description. A fixed one is
  removed from that list.
