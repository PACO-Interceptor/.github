# {{PROJECT_NAME}}

## Commands

- Check the environment and run the tests: `bash init.sh` (when starting work and before calling
  something done). It turns on the hooks of `.githooks/`, checks gitleaks and runs the tests of
  the hooks and of the project. The command of the project's tests is in `.githooks/run-tests`.

## Change workflow

- Every change to the files of this repository goes through `/team-workflow:change`, from the
  `team-workflow` plugin of `PACO-Interceptor/.github`.
- If that skill is not available, change nothing: say so and give these two commands, which install
  the plugin; Claude Code has to be restarted afterwards.

```bash
claude plugin marketplace add PACO-Interceptor/.github --scope project
claude plugin install team-workflow@paco-interceptor --scope project
```

## Team rules

- Every pull request references an issue (`Closes #n`, `Refs #n`), and issues are sent to Plane.
- Code goes through a branch and a pull request. Documentation goes straight to `main`, except rules
  and decisions; the hooks enforce it.
- Pull requests are small and tied to their task.
- Whoever opens a pull request answers for its code and can approve it.
- New code comes with its tests, and no test is changed to make it pass without explaining it.
- The scope of a change is limited to its task.
- Every dependency is justified: it exists, it is maintained and its licence is suitable.
- No keys, tokens or logs with real GNSS coordinates in AI tools.
- There is a single configuration of the agents, agreed by the team: see "Change workflow".
- Run `bash init.sh` in each clone.

Decisions go in `docs/adr/`, one file each: look at them before changing something of the design.
