"""workspace_sync.py against a local bare repo standing in for the monorepo; gh is stubbed. Run: C:/Users/owner/.fleet/python/Scripts/python.exe -m unittest -f scripts/test_workspace_sync.py"""
import importlib.util
import os
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

HIDDEN = subprocess.CREATE_NO_WINDOW if os.name == 'nt' else 0
IDENTITY = {'GIT_AUTHOR_NAME': 't', 'GIT_AUTHOR_EMAIL': 't@t', 'GIT_COMMITTER_NAME': 't', 'GIT_COMMITTER_EMAIL': 't@t'}


def sh(*args, cwd):
    return subprocess.run(list(args), cwd=cwd, check=True, capture_output=True, text=True, creationflags=HIDDEN,
                          env=dict(os.environ, **IDENTITY)).stdout.strip()


class WorkspaceSync(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.tmp = Path(tmp.name)
        self.bare, self.proj, self.other = self.tmp / 'mono.git', self.tmp / 'proj', self.tmp / 'other'
        sh('git', 'init', '--quiet', '--bare', '-b', 'main', str(self.bare), cwd=self.tmp)
        sh('git', 'init', '--quiet', '-b', 'master', str(self.proj), cwd=self.tmp)
        (self.proj / 'scripts').mkdir()
        shutil.copy(Path(__file__).with_name('workspace_sync.py'), self.proj / 'scripts')
        (self.proj / '.gitignore').write_text('/temp/*\n.env\n', encoding='utf-8')
        (self.proj / '.env').write_text('GITHUB_TOKEN=dummy\n', encoding='utf-8')
        self.commit('A')
        spec = importlib.util.spec_from_file_location('ws_under_test', self.proj / 'scripts' / 'workspace_sync.py')
        self.ws = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.ws)
        self.ws.URL = self.bare.as_uri()
        self.ws.ENV.update(self.ws.token_env(), **IDENTITY)
        real_run = self.ws.run

        def run(*args, cwd=self.proj, check=True):
            if args[0] != 'gh':
                return real_run(*args, cwd=cwd, check=check)
            if args[1:3] == ('pr', 'merge'):
                self.on_main(lambda: sh('git', 'merge', '--quiet', '--no-ff', '-m', 'Merge', f'origin/{args[3]}',
                                        cwd=self.other))
            return ''
        self.ws.run = run

    def commit(self, name):
        (self.proj / f'{name}.txt').write_text(name, encoding='utf-8')
        sh('git', 'add', '.', cwd=self.proj)
        sh('git', 'commit', '--quiet', '-m', name, cwd=self.proj)

    def on_main(self, change):
        if not self.other.exists():
            sh('git', 'clone', '--quiet', str(self.bare), str(self.other), cwd=self.tmp)
        sh('git', 'fetch', '--quiet', 'origin', cwd=self.other)
        sh('git', 'checkout', '--quiet', '-B', 'main', 'origin/main', cwd=self.other)
        change()
        sh('git', 'push', '--quiet', 'origin', 'main', cwd=self.other)

    def other_project_commit(self):
        def change():
            (self.other / 'OtherProj').mkdir(exist_ok=True)
            (self.other / 'OtherProj' / 'x.txt').write_text('x', encoding='utf-8')
            sh('git', 'add', '.', cwd=self.other)
            sh('git', 'commit', '--quiet', '-m', 'other project', cwd=self.other)
        self.on_main(change)

    def send_feature_then_back_to_master(self):
        sh('git', 'checkout', '--quiet', '-b', 'feat', cwd=self.proj)
        self.commit('B')
        self.ws.send(None, 'T', 'B')
        sh('git', 'checkout', '--quiet', 'master', cwd=self.proj)

    def test_first_land_keeps_other_projects_out_of_master(self):
        self.send_feature_then_back_to_master()
        self.other_project_commit()
        self.ws.merge('feat')
        self.assertEqual(sh('git', 'log', '--format=%s', 'master', cwd=self.proj).splitlines(), ['B', 'A'])

    def test_land_skips_branches_checked_out_in_a_worktree(self):
        self.send_feature_then_back_to_master()
        sh('git', 'worktree', 'add', '--quiet', '-b', 'agent', str(self.tmp / 'wt'), 'master', cwd=self.proj)
        self.ws.merge('feat')
        self.assertEqual(sh('git', 'branch', '--format=%(refname:short)', cwd=self.proj).splitlines(),
                         ['agent', 'master'])

    def deep_history_ending_in_a_merge(self, depth):
        """Branch feat: `depth` commits on master, then a merge of two commits that branch from the last of them.
        Written with fast-import, so the deep history costs no working-tree commits. Returns feat's head."""
        stream, marks = [], iter(range(1, depth + 4))

        def commit(ref, name, parent=None, merge=None):
            mark = next(marks)
            stream.append(f'commit {ref}\nmark :{mark}\ncommitter t <t@t> {1700000000 + mark} +0000\n'
                          f'data {len(name)}\n{name}')
            if parent:
                stream.append(f'from {parent}')
            if merge:
                stream.append(f'merge {merge}')
            stream.append(f'M 644 inline {name}.txt\ndata {len(name)}\n{name}\n')
            return f':{mark}'

        commit('refs/heads/feat', 'c1', parent=sh('git', 'rev-parse', 'master', cwd=self.proj))
        for i in range(2, depth + 1):
            commit('refs/heads/feat', f'c{i}')
        side = commit('refs/heads/side', 'side', parent=':' + str(depth))
        first = commit('refs/heads/feat', 'first', parent=':' + str(depth))
        commit('refs/heads/feat', 'merge', parent=first, merge=side)
        subprocess.run(['git', 'fast-import', '--quiet'], cwd=self.proj, check=True, creationflags=HIDDEN,
                       input=('\n'.join(stream) + '\n').encode(), env=dict(os.environ, **IDENTITY))
        sh('git', 'update-ref', '-d', 'refs/heads/side', cwd=self.proj)
        return sh('git', 'rev-parse', 'feat', cwd=self.proj)

    def test_land_survives_a_first_send_that_is_a_merge_on_deep_history(self):
        # git subtree split used to recurse once per commit here and die with a segmentation fault near 190 commits.
        head = self.deep_history_ending_in_a_merge(300)
        self.ws.send('feat', 'T', 'B')
        self.ws.merge('feat')
        self.assertEqual(sh('git', 'rev-parse', 'master', cwd=self.proj), head)


if __name__ == '__main__':
    unittest.main(failfast=True)
