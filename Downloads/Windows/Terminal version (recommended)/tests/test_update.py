"""update-wsl.sh brings an old DataBrain copy up to date without re-indexing.

Builds a copy at the first Windows version (10be9c0, engine at the repo root) with a user's
edits, an index and an old startup hook, runs the update from this checkout, and checks that
the edits, the index and the hooks all land in the new layout. Needs full git history
(CI checks out with fetch-depth: 0); skipped otherwise.
"""
import json
import os
import pathlib
import shutil
import subprocess
import tempfile
import unittest

HERE = pathlib.Path(__file__).resolve().parent
REPO = HERE.parents[3]
OLD = "10be9c0"
UPDATE = HERE.parent / "update-wsl.sh"
NEW_REL = "Downloads/Mac/Terminal version (recommended)"


def run(*args, cwd, env=None, check=True):
    return subprocess.run(args, cwd=cwd, env=env, check=check, text=True, capture_output=True)


def has_old_commit():
    return subprocess.run(["git", "cat-file", "-e", OLD + "^{commit}"], cwd=REPO,
                          capture_output=True).returncode == 0


@unittest.skipUnless(shutil.which("jq") and has_old_commit(), "needs jq and full git history")
class UpdateFromOldCopy(unittest.TestCase):
    def setUp(self):
        self.tmp = pathlib.Path(tempfile.mkdtemp()).resolve()
        self.addCleanup(shutil.rmtree, self.tmp)
        self.copy = self.tmp / "data-brain"
        run("git", "clone", "-q", "--no-local", str(REPO), str(self.copy), cwd=self.tmp)
        head = run("git", "rev-parse", "HEAD", cwd=REPO).stdout.strip()
        # origin/main stands for "the published version": this checkout.
        run("git", "update-ref", "refs/remotes/origin/main", head, cwd=self.copy)
        run("git", "checkout", "-q", "-B", "main", OLD, cwd=self.copy)
        canon = self.copy / "bin/canon.sh"
        text = canon.read_text().replace('VAULT="$HOME/Notes"', 'VAULT="/mnt/c/Users/me/OneDrive/Notes"', 1)
        text = text.replace('  -not -path "$NB_SELF/catalog/*"\n',
                            '  -not -path "$NB_SELF/catalog/*"\n  -not -path "*/void/*"\n', 1)
        canon.write_text(text)
        moc = self.copy / "moc"
        (moc / "extracted").mkdir(parents=True)
        (moc / "index.tsv").write_text("# canonical_path\tx\n/a.md\t-\n/b.md\t-\n")
        (moc / "extracted/1.txt").write_text("sidecar")
        self.home = self.tmp / "home"
        (self.home / ".claude").mkdir(parents=True)
        old_hook = f"bash {self.copy}/bin/brain-digest.sh"
        self.settings = self.home / ".claude/settings.json"
        self.settings.write_text(json.dumps({"hooks": {"SessionStart": [
            {"matcher": "startup", "hooks": [{"type": "command", "command": old_hook, "timeout": 5}]}]}}))
        self.win = self.tmp / "win-settings.json"
        self.win.write_text(json.dumps({"model": "keep", "hooks": {"SessionStart": [
            {"hooks": [{"type": "command", "command": "wsl.exe -d Ubuntu -- " + old_hook, "timeout": 30}]}]}}))
        (self.home / ".claude/CLAUDE.md").write_text(f"PATH={self.copy}/windows/shims:$PATH\n")
        self.env = dict(os.environ, HOME=str(self.home), NB_TEST_WIN_SETTINGS=str(self.win))

    def update(self):
        return run("bash", str(UPDATE), cwd=self.copy, env=self.env, check=False)

    def test_update_keeps_index_edits_and_fixes_hooks(self):
        r = self.update()
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        new = self.copy / NEW_REL
        canon = (new / "bin/canon.sh").read_text()
        self.assertIn('VAULT="/mnt/c/Users/me/OneDrive/Notes"', canon)
        self.assertIn('-not -path "*/void/*"', canon)
        self.assertEqual((new / "moc/index.tsv").read_text().count("\n"), 3)
        self.assertTrue((new / "moc/extracted/1.txt").exists())
        self.assertFalse((self.copy / "moc").exists())
        self.assertIn("nothing re-indexed", r.stdout)
        digest = f'"{new}/bin/brain-digest.sh"'
        hook = json.loads(self.settings.read_text())["hooks"]["SessionStart"][0]["hooks"][0]
        self.assertEqual(hook["command"], "bash " + digest)
        win = json.loads(self.win.read_text())
        self.assertEqual(win["model"], "keep")
        whook = win["hooks"]["SessionStart"][0]["hooks"][0]
        # wsl.exe can drop quotes, so its hook has no spaces at all: a * pattern that a Linux
        # shell expands back to exactly the digest script.
        # Git Bash (which runs Windows hooks) rewrites /home/... paths unless MSYS_NO_PATHCONV=1.
        prefix = "MSYS_NO_PATHCONV=1 wsl.exe -d Ubuntu -- "
        self.assertTrue(whook["command"].startswith(prefix + "bash "), whook["command"])
        linux_part = whook["command"][len(prefix):]
        self.assertNotIn(" ", linux_part[len("bash "):])
        self.assertNotIn('"', linux_part)
        expanded = subprocess.run(["sh", "-c", "set -- " + linux_part[len("bash "):] + '; echo "$1"'],
                                  capture_output=True, text=True).stdout.strip()
        self.assertEqual(expanded, str(new / "bin/brain-digest.sh"))
        self.assertEqual(whook["timeout"], 30)
        self.assertIn("windows/shims", r.stdout)  # reported for the AI to fix
        # A no-space copy of DOCTRINE.md for @-imports over \\wsl.localhost.
        self.assertEqual((self.copy / "DOCTRINE.md").read_text(), (new / "DOCTRINE.md").read_text())
        self.assertEqual(run("git", "status", "--porcelain", "--", "DOCTRINE.md", cwd=self.copy).stdout, "")
        # The repointed hook is a valid shell command despite the spaces in the folder name.
        ran = subprocess.run(["sh", "-c", hook["command"]], env=self.env, capture_output=True, text=True)
        self.assertNotIn("syntax error", ran.stderr)
        # Running it again changes nothing.
        again = self.update()
        self.assertIn("already registered", again.stdout)
        self.assertEqual((new / "bin/canon.sh").read_text(), canon)

    def test_committed_edits_carry_over_too(self):
        run("git", "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qam", "my roots", cwd=self.copy)
        r = self.update()
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        canon = (self.copy / NEW_REL / "bin/canon.sh").read_text()
        self.assertIn('VAULT="/mnt/c/Users/me/OneDrive/Notes"', canon)
        self.assertIn('-not -path "*/void/*"', canon)

    def test_clashing_edit_keeps_users_lines_live(self):
        # The user changed a line the new version also changed: their line must stay live (a
        # refresh must never fall back to the default folders), other changes still apply.
        canon = self.copy / "bin/canon.sh"
        line = '  b="$(basename "$p")"'
        self.assertIn(line, canon.read_text())
        canon.write_text(canon.read_text().replace(line, '  b="$(basename -- "$p")"  # mine', 1))
        r = self.update()
        self.assertEqual(r.returncode, 2, r.stdout + r.stderr)
        self.assertIn("NEEDS A LOOK", r.stdout)
        new = self.copy / NEW_REL / "bin/canon.sh"
        text = new.read_text()
        self.assertIn('basename -- "$p")"  # mine', text)
        self.assertIn('VAULT="/mnt/c/Users/me/OneDrive/Notes"', text)
        self.assertIn("DataBrain-ChatGPT-MCP-", text)  # a newer upstream change elsewhere in the file
        self.assertNotIn("<<<<<<<", text)
        self.assertTrue((self.copy / NEW_REL / "bin/canon.sh.new").exists())
        self.assertEqual(subprocess.run(["bash", "-n", str(new)]).returncode, 0)

    def test_fresh_windows_hook(self):
        # register-digest-hook.sh --windows adds the Git Bash-safe wsl.exe form to Windows' settings.
        win = self.tmp / "fresh-win.json"
        win.write_text("{}")
        hook_script = REPO / NEW_REL / "bin/register-digest-hook.sh"
        r = run("bash", str(hook_script), "--windows", str(win), cwd=self.tmp, env=self.env, check=False)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        h = json.loads(win.read_text())["hooks"]["SessionStart"][0]["hooks"][0]
        self.assertTrue(h["command"].startswith("MSYS_NO_PATHCONV=1 wsl.exe -d "), h["command"])
        self.assertNotIn('"', h["command"])
        self.assertEqual(h["timeout"], 30)
        again = run("bash", str(hook_script), "--windows", str(win), cwd=self.tmp, env=self.env)
        self.assertIn("already registered", again.stdout)

    def test_blocked_update_changes_nothing(self):
        (self.copy / "AGENTS.md").write_text("in the way\n")
        before = run("git", "status", "--porcelain", cwd=self.copy).stdout
        canon = (self.copy / "bin/canon.sh").read_text()
        r = self.update()
        self.assertEqual(r.returncode, 1)
        self.assertIn("UPDATE STOPPED", r.stderr)
        self.assertIn("AGENTS.md", r.stderr)
        self.assertEqual(run("git", "status", "--porcelain", cwd=self.copy).stdout, before)
        self.assertEqual((self.copy / "bin/canon.sh").read_text(), canon)
        self.assertEqual(run("git", "rev-parse", "--short", "HEAD", cwd=self.copy).stdout.strip(), OLD)


if __name__ == "__main__":
    unittest.main()
