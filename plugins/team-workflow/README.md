# team-workflow

The change workflow of the PACO-Interceptor repositories, as a Claude Code
plugin:

- the `/team-workflow:change` skill: interview before changing anything, choice
  between doing it directly or with the three roles, a branch of its own
  (except documentation that the repository sends straight to the main branch),
  `bash init.sh` passing and the approval of a person;
- the `/team-workflow:new-repo` skill: gives a repository the team's `CLAUDE.md`,
  Git hooks, `init.sh`, plugin settings and the workflows for Plane and for the
  issue of every pull request, from the templates in
  `skills/new-repo/templates/`. In this repository, `bash init.sh` checks that
  they work;
- the agents `team-workflow:planner`, `team-workflow:executor` and
  `team-workflow:reviewer`, each with its model and effort fixed;
- three guards, hooks that run while the plugin is enabled (see "Guards").

Each repository says in the "Change workflow" section of its `CLAUDE.md` what it
adds of its own.

## Guards

- **Main**: blocks editing a file of a repository that is on `main`, except
  `README.md` and `docs/` without the decisions (`docs/adr/`,
  `docs/DECISIONS.md`): what the templates' Git hook lets through at a commit.
  It applies to every repository edited in the session.
- **Hooks and settings**: asks you before the agent edits Git hooks,
  `.git/config`, the hooks, agents or settings in `.claude/`, or the `hooks/`
  of a plugin.
- **Skipping the Git hooks**: blocks shell commands with `--no-verify`,
  `git commit -n` or `core.hooksPath`. `bash init.sh` is allowed.

They watch for slips, not sabotage. The first two only see the edit tools, not a
file written by a shell command; the third searches for words, so it also blocks
a command that only mentions them.

A guard that cannot run blocks what it watches. If everything gets blocked, turn
the plugin off from your own terminal
(`claude plugin disable team-workflow@paco-interceptor --scope local`, which
only affects your clone) and report it.

## Requirements

Claude Code 2.1.295 or newer (older versions let the action through when a guard
fails), `bash` (Git Bash on Windows), `python3` or `python`, and the GitHub CLI
(`gh`) signed in: the plan of a full flow is published and read as a comment on
the issue of the task. Without Python the guard of hooks and settings asks at
every edit, and the one against skipping the Git hooks also blocks on words
outside the command.

The three agents always load the `code-rules` skill, also for a change that is
only text: it costs some tokens and no role can skip the rules.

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

`claude plugin validate` checks a plugin, not the agents of a repository: on a
`.claude/agents/` folder it passes with empty `contents`, so it proves nothing
there. Check such an agent by launching it.
