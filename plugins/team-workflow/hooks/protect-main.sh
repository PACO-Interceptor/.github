#!/usr/bin/env bash
# PreToolUse hook of Edit, Write and NotebookEdit: while a repository is on main, only its
# documentation can be edited. What counts as documentation is what the templates'
# .githooks/check-commit-on-main lets through, so that the agent finds out before editing
# and not at the commit.
#
# Claude Code sends a JSON with tool_input.file_path (or notebook_path) on standard input.
# Exit 2 = block (Claude reads stderr); 0 = allow.

EXIT_BLOCK=2
PROTECTED_BRANCH="main"
# What may be edited on main: README.md and docs/, except the decisions.
README_FILE="README.md"
DOCUMENTATION_FOLDER="docs/"
DECISIONS_FOLDER="docs/adr/"
DECISIONS_INDEX="docs/DECISIONS.md"

input=$(cat)
# sed and not jq, which is not on every computer.
file_path=$(printf '%s' "$input" | sed -n 's/.*"\(file_path\|notebook_path\)"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\2/p' | head -n 1)
[ -z "$file_path" ] && exit 0
# The backslashes of Windows are doubled inside the JSON.
file_path=$(printf '%s' "$file_path" | sed 's#\\\\#/#g')

# With Write the file and its folders may not exist yet: climb to the first folder that
# does, keeping the part that is missing.
folder=$(dirname "$file_path")
rest=$(basename "$file_path")
while [ ! -d "$folder" ] && [ "$folder" != "$(dirname "$folder")" ]; do
    rest="$(basename "$folder")/$rest"
    folder=$(dirname "$folder")
done

# Git answers for this folder even when the repository belongs to another user (shared
# disks); without safe.directory it refuses and the edit would go through.
git_in_folder() {
    git -c safe.directory='*' -C "$folder" "$@" 2> /dev/null
}

# Outside a repository (or inside its .git/) there is no file to protect.
[ "$(git_in_folder rev-parse --is-inside-work-tree)" = "true" ] || exit 0
[ "$(git_in_folder branch --show-current)" = "$PROTECTED_BRANCH" ] || exit 0

# The path from the root of the repository, as Git names it in a commit.
path_in_repository="$(git_in_folder rev-parse --show-prefix)$rest"
case "/$path_in_repository/" in
    # A ".." through folders that do not exist yet could leave docs/.
    */../*) ;;
    *)
        case "$path_in_repository" in
            "$DECISIONS_FOLDER"* | "$DECISIONS_INDEX") ;;
            "$README_FILE" | "$DOCUMENTATION_FOLDER"*) exit 0 ;;
        esac
        ;;
esac

echo "Blocked: the repository is on $PROTECTED_BRANCH and $path_in_repository does not go straight to it (only $README_FILE and $DOCUMENTATION_FOLDER, except the decisions). Create a branch first." >&2
exit "$EXIT_BLOCK"
