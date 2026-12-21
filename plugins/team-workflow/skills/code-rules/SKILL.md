---
name: code-rules
description: The team's rules for writing code and tests. Use before writing, planning or reviewing code or tests.
---

# Code rules

## Rules for code

The project's own rules win where they differ.

- Keep it simple: the simplest structure that meets the goal. Care about scaling
  only when it does not make the solution much more complex.
- Change only what the task asks for. Do not improve nearby code on the way;
  mention dead code that is not yours without deleting it, and remove only what
  your own change leaves unused.
- Before writing a function or utility, look for one that already exists.
- Every value with a meaning is a named constant.
- Names say what the thing holds or does (no `p`, `a` or `tmp`).
- Modules, classes and functions whose purpose is not evident have a docstring:
  what it does, what it receives and what it returns.
- Comments and commit messages say why, not what the code already says.
- Do not catch an error only to make it disappear: retry, use a real default
  value, or add context and raise it again.
- Before adding a dependency, check that it exists in the official registry, who
  maintains it, that other projects use it and that its licence is suitable.
  Agents invent package names that attackers register with malicious code.
- Do not read, copy or commit secrets (`.env` files, keys, tokens). If one has
  been exposed, tell the person so that it gets changed.
- Work in small vertical steps: each one crosses all the layers it needs and
  leaves something that works and can be tried, with one commit per step.
- Explain the design before writing the code.

## Rules for tests

A subagent cannot ask the person: where these rules say to ask, stop and return
the question.

- Add a new test only when it is worth running every time the repository is
  started: it protects behaviour that can break. Do not write tests to check
  that a change was made; a minor change (rename, move, a text, a value, trivial
  configuration) normally needs none. When behaviour changes, usually adapt the
  test that already proves it; when it is removed, delete its tests. A new test
  covers the cases that can really fail, not every conceivable one. A bug always
  gets a test that reproduces it, which is not deleted only because coverage or
  mutation shows it as redundant.
- When a test fails, check whether it is well designed against the goals (what
  the person asked for, or what the plan says). If it is, the code is wrong: fix
  the code and leave the test alone.
- Tests of behaviour that the request (or an approved plan) changes or removes
  are adapted or deleted without asking, and listed at the end with the reason.
  Ask the person before any other change, deletion, disabling or weakening of a
  test that existed before the task or that they have approved, explaining why
  (for example a test that expects something nobody asked for). Approving a plan
  counts as having asked when the plan names those tests and says what changes
  in each one and why. A test being written in this task that nobody has
  approved may be corrected, saying so in the summary.
- A test checks what the code returns or leaves done, through its public
  interface; one that fails on a reorganisation with the same behaviour is
  rewritten (asking first if it already existed). The expected value comes from
  the request, is concrete and is not computed with the logic under test;
  running code without asserting does not count.
- Use the real piece when it is fast and deterministic. Mocks are for what is
  external, slow, paid or impossible to trigger, and are checked against the
  real thing now and then.
- A flaky test is fixed at its cause (wait for a condition with a limit, or
  isolate state), with no fixed sleeps or retries as the fix, and is not deleted
  without being understood.
- Coverage is for finding gaps, with no target percentage, and never justifies a
  deletion by itself.
- Whoever says a test failed without the change shows the command and its
  output, and checks that it failed for the right reason.
- The code has no special cases to pass tests (detecting that it runs under
  test, or returning exactly the expected value).
- Each new or changed test checks real behaviour and fails without the change.
  A test that already passed may stay as protection, but say so.
