import importlib.util
import json
import os
import pathlib
import subprocess
import tempfile
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[1]

class UpdateWorkerTest(unittest.TestCase):
    def test_check_rejects_dirty_checkout(self):
        spec = importlib.util.spec_from_file_location('worker', ROOT / 'scripts/update-worker.py')
        worker = importlib.util.module_from_spec(spec); spec.loader.exec_module(worker)
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp); repo = root / 'repo'; repo.mkdir()
            subprocess.run(['git', 'init', '-q', '-b', 'main', str(repo)], check=True)
            subprocess.run(['git', '-C', str(repo), 'config', 'user.email', 'test@example.com'], check=True)
            subprocess.run(['git', '-C', str(repo), 'config', 'user.name', 'Test'], check=True)
            (repo/'a').write_text('a')
            subprocess.run(['git', '-C', str(repo), 'add', 'a'], check=True)
            subprocess.run(['git', '-C', str(repo), 'commit', '-qm', 'first'], check=True)
            commit = subprocess.check_output(['git', '-C', str(repo), 'rev-parse', 'HEAD'], text=True).strip()
            config = root/'config'; config.mkdir()
            (config/'checkout').write_text(str(repo)); (config/'installed-commit').write_text(commit)
            (repo/'a').write_text('dirty')
            with self.assertRaisesRegex(ValueError, 'dirty'):
                worker.run('check-update', config, str(repo))

    def test_check_compares_remote_to_installed_not_checkout(self):
        spec = importlib.util.spec_from_file_location('worker', ROOT / 'scripts/update-worker.py')
        worker = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(worker)
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            subprocess.run(['git', 'init', '-q', '-b', 'main', str(root/'repo')], check=True)
            repo = root/'repo'
            subprocess.run(['git', '-C', str(repo), 'config', 'user.email', 'test@example.com'], check=True)
            subprocess.run(['git', '-C', str(repo), 'config', 'user.name', 'Test'], check=True)
            (repo/'a').write_text('a')
            subprocess.run(['git', '-C', str(repo), 'add', 'a'], check=True)
            subprocess.run(['git', '-C', str(repo), 'commit', '-qm', 'first'], check=True)
            latest = subprocess.check_output(['git', '-C', str(repo), 'rev-parse', 'HEAD'], text=True).strip()
            config = root/'config'; config.mkdir()
            (config/'checkout').write_text(str(repo))
            (config/'installed-commit').write_text(latest)
            worker.run('check-update', config, str(repo))
            result = json.loads((config/'update-status.json').read_text())
            self.assertEqual(result['state'], 'ready')
            self.assertEqual(result['latest'], latest)
            (repo/'a').write_text('modified')
            with self.assertRaisesRegex(ValueError, 'dirty'):
                worker.run('install-update', config, str(repo))
            self.assertEqual(json.loads((config/'update-status.json').read_text())['state'], 'error')
            self.assertEqual((repo/'a').read_text(), 'modified')

    def _repo_with_commits(self, root, steps):
        """A repo with one commit per (date, changelog text or None); returns the commit ids."""
        repo = root / 'repo'
        subprocess.run(['git', 'init', '-q', '-b', 'main', str(repo)], check=True)
        subprocess.run(['git', '-C', str(repo), 'config', 'user.email', 'test@example.com'], check=True)
        subprocess.run(['git', '-C', str(repo), 'config', 'user.name', 'Test'], check=True)
        commits = []
        for i, (date, changelog) in enumerate(steps):
            (repo / 'a').write_text(str(i))
            if changelog is not None: (repo / 'CHANGELOG.md').write_text(changelog)
            subprocess.run(['git', '-C', str(repo), 'add', '-A'], check=True)
            env = {**os.environ, 'GIT_COMMITTER_DATE': date + 'T12:00:00', 'GIT_AUTHOR_DATE': date + 'T12:00:00'}
            subprocess.run(['git', '-C', str(repo), 'commit', '-qm', 'c%d' % i], check=True, env=env)
            commits.append(subprocess.check_output(['git', '-C', str(repo), 'rev-parse', 'HEAD'], text=True).strip())
        return repo, commits

    def _worker(self):
        spec = importlib.util.spec_from_file_location('worker', ROOT / 'scripts/update-worker.py')
        worker = importlib.util.module_from_spec(spec); spec.loader.exec_module(worker)
        return worker

    def test_check_lists_changelog_entries_new_since_the_installed_revision(self):
        worker = self._worker()
        old = '# Changelog\n\n## 2026-12-05 · 0.9-beta\n\n- First thing.\n'
        new = '# Changelog\n\n## 2026-12-07\n\n- Newest thing.\n\n## 2026-12-06\n\n- Second thing.\n\n' + old.split('\n\n', 1)[1] + '- Late addition to 0.9.\n'
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            repo, (installed, latest) = self._repo_with_commits(root, [('2026-12-05', old), ('2026-12-07', new)])
            subprocess.run(['git', '-C', str(repo), 'checkout', '-q', installed], check=True)
            config = root / 'config'; config.mkdir()
            (config / 'checkout').write_text(str(repo)); (config / 'installed-commit').write_text(installed)
            worker.run('check-update', config, str(repo))
            status = json.loads((config / 'update-status.json').read_text())
            self.assertEqual(status['message'], 'Update available')
            self.assertEqual(status['changesFrom'], installed)
            self.assertEqual(status['changes'], [
                {'title': '2026-12-07', 'items': ['Newest thing.']},
                {'title': '2026-12-06', 'items': ['Second thing.']},
                {'title': '2026-12-05 · 0.9-beta', 'items': ['Late addition to 0.9.']},
            ])
            # Up to date: nothing to list.
            (config / 'installed-commit').write_text(latest)
            subprocess.run(['git', '-C', str(repo), 'checkout', '-q', latest], check=True)
            worker.run('check-update', config, str(repo))
            self.assertNotIn('changes', json.loads((config / 'update-status.json').read_text()))

    def test_an_install_older_than_the_changelog_gets_sections_since_its_date(self):
        worker = self._worker()
        log = '# Changelog\n\n## 2026-12-07\n\n- Newest.\n\n## 2026-12-06\n\n- Middle.\n\n## 2026-12-04 · 0.3.4\n\n- First release.\n'
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            repo, (installed, latest) = self._repo_with_commits(root, [('2026-12-06', None), ('2026-12-07', log)])
            self.assertEqual(worker.changes_between(repo, installed, latest), [
                {'title': '2026-12-07', 'items': ['Newest.']},
                {'title': '2026-12-06', 'items': ['Middle.']},
            ])

    def test_the_real_changelog_parses(self):
        worker = self._worker()
        sections = worker.changelog_sections((ROOT / 'CHANGELOG.md').read_text())
        self.assertTrue(sections)
        for heading, date, items in sections:
            self.assertRegex(heading, r'^\d{4}-\d{2}-\d{2}( · \S+)?$')
            self.assertTrue(items, heading)

if __name__ == '__main__': unittest.main()
