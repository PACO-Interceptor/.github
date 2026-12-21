# team-workflow

The change workflow of the PACO-Interceptor repositories, as a Claude Code
plugin:

- the `/team-workflow:change` skill: interview before changing anything, choice
  between doing it directly or with the three roles, a branch of its own,
  `bash init.sh` passing and the approval of a person;
- the agents `team-workflow:planner`, `team-workflow:executor` and
  `team-workflow:reviewer`, each with its model and effort fixed.

Each repository says in the "Change workflow" section of its `CLAUDE.md` what it
adds of its own.

## Requirements

Claude Code, and the GitHub CLI (`gh`) signed in: the plan of a full flow is
published and read as a comment on the issue of the task.

## Install

From the root of the repository you work in:

```bash
claude plugin marketplace add PACO-Interceptor/.github --scope project
claude plugin install team-workflow@paco-interceptor --scope project
```

A repository that suggests the plugin in `.claude/settings.json` does not
install it by itself: each person runs these commands.

## Update

Automatic updates are off by default. To get the latest version:

```bash
claude plugin marketplace update paco-interceptor
claude plugin update team-workflow@paco-interceptor
```

Restart Claude Code afterwards. The plugin has no version number: it follows the
commits of this repository.

## Try a change to the plugin

From a clone of this repository, load it for one session without installing it:

```bash
claude --plugin-dir plugins/team-workflow
```
