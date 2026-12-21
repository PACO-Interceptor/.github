"""The checks that the Git hooks of .githooks/ run before a commit. Standard library only."""
import os
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parent.parent
HOOKS_FOLDER = PROJECT_ROOT / ".githooks"
GITLEAKS_FILE_NAMES = ("gitleaks", "gitleaks.exe")
EXECUTABLE_MODE = 0o755


def find_bash() -> str | None:
    """The bash that runs the hooks. On Windows it is the one of Git, because the 'bash' of the PATH may be WSL's."""
    git = shutil.which("git")
    if os.name == "nt" and git:
        git_bash = Path(git).parent.parent / "bin" / "bash.exe"
        if git_bash.is_file():
            return str(git_bash)
    return shutil.which("bash")


BASH = find_bash()


def environment_without_git_variables() -> dict[str, str]:
    """The tests may run inside a hook, where Git's GIT_* variables point to the real repository."""
    return {name: value for name, value in os.environ.items() if not name.startswith("GIT_")}


def run_check(name: str, environment: dict[str, str], folder: Path) -> subprocess.CompletedProcess:
    """Runs a script of .githooks/ in a folder and returns its exit code and output."""
    return subprocess.run([BASH, (HOOKS_FOLDER / name).as_posix()], cwd=folder, env=environment,
                          capture_output=True, text=True, encoding="utf-8", errors="replace", check=False)


@unittest.skipUnless(BASH, "no bash to run the hooks")
class GitleaksVersionCheckTest(unittest.TestCase):
    def setUp(self):
        temporary_folder = tempfile.TemporaryDirectory()
        self.addCleanup(temporary_folder.cleanup)
        self.folder = Path(temporary_folder.name)

    def check_with_gitleaks_version(self, version: str) -> subprocess.CompletedProcess:
        """Runs the check with a fake gitleaks that reports this version ahead of any real one."""
        fake_gitleaks = self.folder / "gitleaks"
        fake_gitleaks.write_text(f"#!/usr/bin/env bash\necho '{version}'\n", newline="\n")
        fake_gitleaks.chmod(EXECUTABLE_MODE)
        environment = environment_without_git_variables()
        environment["PATH"] = os.pathsep.join([str(self.folder), environment["PATH"]])
        return run_check("check-gitleaks", environment, self.folder)

    def test_a_version_without_gitleaks_git_blocks_and_names_the_minimum(self):
        result = self.check_with_gitleaks_version("8.16.1")
        self.assertEqual(result.returncode, 1, result.stderr)
        self.assertIn("8.19", result.stderr)
        self.assertIn("8.16.1", result.stderr)

    def test_the_minimum_version_and_newer_ones_pass(self):
        for version in ("8.19.0", "v8.30.1"):
            with self.subTest(version=version):
                result = self.check_with_gitleaks_version(version)
                self.assertEqual(result.returncode, 0, result.stderr)

    def test_a_build_without_a_version_number_blocks(self):
        result = self.check_with_gitleaks_version("dev")
        self.assertEqual(result.returncode, 1, result.stderr)
        self.assertIn("8.19", result.stderr)

    def test_a_missing_gitleaks_blocks(self):
        environment = environment_without_git_variables()
        environment["PATH"] = os.pathsep.join(
            folder for folder in environment["PATH"].split(os.pathsep)
            if not any(Path(folder, name).is_file() for name in GITLEAKS_FILE_NAMES))
        result = run_check("check-gitleaks", environment, self.folder)
        self.assertEqual(result.returncode, 1, result.stderr)
        self.assertIn("missing", result.stderr)


@unittest.skipUnless(BASH, "no bash to run the hooks")
class CommitOnMainCheckTest(unittest.TestCase):
    INITIAL_FILES = ("docs/a.md", "src/x.txt")

    def new_repository(self) -> None:
        """A repository on main with one commit, apart from the configuration of this computer."""
        temporary_folder = tempfile.TemporaryDirectory()
        self.addCleanup(temporary_folder.cleanup)
        self.repository = Path(temporary_folder.name) / "repository"
        self.repository.mkdir()
        empty_configuration = Path(temporary_folder.name) / "gitconfig"
        empty_configuration.touch()
        self.environment = environment_without_git_variables()
        self.environment.update(GIT_CONFIG_GLOBAL=str(empty_configuration), GIT_CONFIG_NOSYSTEM="1",
                                GIT_AUTHOR_NAME="Test", GIT_AUTHOR_EMAIL="test@example.com",
                                GIT_COMMITTER_NAME="Test", GIT_COMMITTER_EMAIL="test@example.com")
        self.git("init", "-b", "main")
        for path in self.INITIAL_FILES:
            self.write(path, f"first version of {path}\n")
        self.git("add", ".")
        # commit-tree and update-ref run no hooks
        commit = self.git("commit-tree", self.git("write-tree"), "-m", "initial")
        self.git("update-ref", "refs/heads/main", commit)

    def git(self, *arguments: str) -> str:
        return subprocess.run(["git", *arguments], cwd=self.repository, env=self.environment,
                              capture_output=True, text=True, check=True).stdout.strip()

    def write(self, path: str, content: str) -> None:
        file = self.repository / path
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_text(content)

    def stage_new_files(self, *paths: str) -> None:
        for path in paths:
            self.write(path, f"content of {path}\n")
            self.git("add", path)

    def check(self) -> subprocess.CompletedProcess:
        return run_check("check-commit-on-main", self.environment, self.repository)

    def assert_blocked(self, *paths: str) -> None:
        result = self.check()
        self.assertEqual(result.returncode, 1, result.stderr)
        self.assertIn("main", result.stderr)
        for path in paths:
            self.assertIn(path, result.stderr)

    def assert_allowed(self) -> None:
        result = self.check()
        self.assertEqual(result.returncode, 0, result.stderr)

    def test_documentation_goes_straight_to_main(self):
        for path in ("docs/LOGBOOK.md", "README.md", "docs/experiments/x/a.png"):
            with self.subTest(path=path):
                self.new_repository()
                self.stage_new_files(path)
                self.assert_allowed()

    def test_code_rules_and_decisions_are_blocked_on_main(self):
        for path in ("docs/adr/0001-x.md", "docs/DECISIONS.md", "CLAUDE.md", ".claude/settings.json", "src/x.txt"):
            with self.subTest(path=path):
                self.new_repository()
                self.stage_new_files(path)
                self.assert_blocked(path)

    def test_documentation_mixed_with_code_is_blocked_on_main(self):
        self.new_repository()
        self.stage_new_files("docs/LOGBOOK.md", "src/y.txt")
        self.assert_blocked("src/y.txt")

    def test_deleting_a_code_file_is_blocked_on_main(self):
        self.new_repository()
        self.git("rm", "-q", "src/x.txt")
        self.assert_blocked("src/x.txt")

    def test_renaming_documentation_into_code_is_blocked_on_main(self):
        self.new_repository()
        (self.repository / "src").mkdir(exist_ok=True)
        self.git("mv", "docs/a.md", "src/a.txt")
        self.assert_blocked("src/a.txt")

    def test_code_is_committed_on_another_branch(self):
        self.new_repository()
        self.git("switch", "-q", "-c", "feature")
        self.stage_new_files("src/y.txt")
        self.assert_allowed()

    def test_a_merge_into_main_is_not_blocked(self):
        self.new_repository()
        self.stage_new_files("src/y.txt")
        self.write(".git/MERGE_HEAD", self.git("rev-parse", "HEAD") + "\n")
        self.assert_allowed()


if __name__ == "__main__":
    unittest.main()
