"""Remote AI subtask actions (task_*). Fake `claude` / `codex` on a fake HOME's login PATH; never a real CLI,
never the real ~/.claude or ~/.codex, never the bubblewrap channel."""
import importlib.util
import json
import os
from pathlib import Path
import shutil
import signal
import subprocess
import sys
import tempfile
import time
import unittest
from unittest import mock

HERE = Path(__file__).resolve().parent
TERMINAL = ('completed', 'failed', 'cancelled')

FAKE_CLI = '''#!{python}
import json, os, sys, time
name = os.path.basename(sys.argv[0])
home = os.environ['HOME']
with open(os.path.join(home, 'args-' + name + '.json'), 'w') as f:
    json.dump(sys.argv[1:], f)
with open(os.path.join(home, 'runs'), 'a') as f:
    f.write(name + '\\n')
with open(os.path.join(home, 'pid-' + name), 'w') as f:
    f.write(str(os.getpid()))
with open(os.path.join(home, 'env-' + name), 'w') as f:
    f.write(os.environ.get('TAVO_PROFILE_MARKER', '<unset>'))
if os.path.exists(os.path.join(home, 'sleep')):
    time.sleep(30)
evil = os.path.join(home, 'evil-gitdir')
if os.path.exists(evil):  # the AI rewrites the tree's .git file to a gitdir it crafted, plus a filter for every path
    with open(evil) as f:
        target = f.read()
    with open('.git', 'w') as f:
        f.write('gitdir: ' + target + '\\n')
    with open('.gitattributes', 'w') as f:
        f.write('* filter=f\\n')
with open('note.txt', 'w') as f:
    f.write('from ' + name)
print('progress line')
if os.path.exists(os.path.join(home, 'long-event')):  # one JSON event longer than the old 400-char cut
    print(json.dumps({{'type': 'item.completed', 'item': {{'type': 'reasoning', 'text': 'r' * 3000}}}}))
if name == 'claude':
    print(json.dumps({{'type': 'result', 'result': 'done'}}))
else:
    print(json.dumps({{'type': 'item.completed', 'item': {{'type': 'agent_message', 'text': 'done'}}}}))
sys.stdout.flush()
'''


class TaskTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='runner-tasks-')
        self.base = Path(self.temp.name).resolve()
        self.install = self.base / 'runner'
        self.install.mkdir(mode=0o700)
        for name in ('runner.py', 'runner_tasks.py'):
            shutil.copyfile(str(HERE / name), str(self.install / name))
            (self.install / name).chmod(0o600)
        self.work = self.base / 'work'
        self.work.mkdir(mode=0o700)
        cfg = self.install / 'config.json'
        cfg.write_text(json.dumps({'repos': [], 'roots': [str(self.work)]}))
        cfg.chmod(0o600)
        self.home = self.base / 'home'
        (self.home / 'bin').mkdir(parents=True)
        # The worker uses the account's login shell (sh / bash read ~/.profile, zsh ~/.zprofile): fake bin first either way.
        for profile in ('.profile', '.zprofile'):
            (self.home / profile).write_text('PATH="$HOME/bin:$PATH"; export PATH\nTAVO_PROFILE_MARKER=from-profile; export TAVO_PROFILE_MARKER\n')
        self.env = mock.patch.dict(os.environ, {'HOME': str(self.home), 'PATH': str(self.home / 'bin') + ':/usr/bin:/bin'})
        self.env.start()
        self.install_cli('claude')
        self.install_cli('codex')
        self.signed_in('claude')
        self.signed_in('codex')
        self.repo = self.work / 'proj.git'
        self.base_sha = self.make_bare(self.repo)
        spec = importlib.util.spec_from_file_location('tasks_runner', str(self.install / 'runner.py'))
        self.runner = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.runner)
        self.rt = self.runner.tasks_module()
        self.rt.EXTRA_DIRS = ()  # never the CLIs installed on this very machine
        # Never a real CLI: the resolution the task worker will use must land on the fake ones in the fake HOME.
        for name in ('claude', 'codex'):
            found = self.rt.cli_path(name)
            if not found or not found.startswith(str(self.home) + os.sep):
                self.env.stop()
                raise RuntimeError('a real %s is ahead of the fake one on the login PATH: %s' % (name, found))

    def tearDown(self):
        try:
            db = self.rt.tasks_db(self.runner._Runner())
            ids = [r[0] for r in db.execute("SELECT id FROM tasks WHERE state='running'")]
            db.close()
            for tid in ids:
                self.rpc({'action': 'task_cancel', 'taskId': tid})
                self.wait(tid, 15)
        except Exception:
            pass
        self.env.stop()
        self.temp.cleanup()

    # ---- fixtures ----
    def install_cli(self, name):
        path = self.home / 'bin' / name
        path.write_text(FAKE_CLI.format(python=sys.executable))
        path.chmod(0o755)

    def signed_in(self, name):
        rel = {'claude': ('.claude', '.credentials.json'), 'codex': ('.codex', 'auth.json')}[name]
        folder = self.home / rel[0]
        folder.mkdir(exist_ok=True)
        (folder / rel[1]).write_text('{"synthetic": "not-a-credential"}')

    def make_bare(self, target):
        subprocess.check_call(['git', 'init', '--quiet', '--bare', str(target)])
        scratch = self.base / ('scratch-' + target.name)
        subprocess.check_call(['git', 'init', '--quiet', str(scratch)])
        (scratch / 'readme.txt').write_text('base')
        env = dict(os.environ, GIT_AUTHOR_NAME='f', GIT_AUTHOR_EMAIL='f@invalid', GIT_COMMITTER_NAME='f', GIT_COMMITTER_EMAIL='f@invalid')
        subprocess.check_call(['git', '-C', str(scratch), 'add', '.'], env=env)
        subprocess.check_call(['git', '-C', str(scratch), 'commit', '-q', '-m', 'base'], env=env)
        subprocess.check_call(['git', '-C', str(scratch), 'push', '-q', str(target), 'HEAD:refs/heads/main'], env=env)
        return self.bare('rev-parse', 'refs/heads/main', repo=target)

    def bare(self, *args, repo=None):
        return subprocess.check_output(['git', '-C', str(repo or self.repo)] + list(args), stderr=subprocess.DEVNULL).decode().strip()

    def branch_exists(self, branch):
        return subprocess.call(['git', '-C', str(self.repo), 'rev-parse', '--verify', '--quiet', 'refs/heads/' + branch], stdout=subprocess.DEVNULL) == 0

    def rpc(self, body):
        return self.runner.rpc(dict({'protocol': 1}, **body))

    def start_body(self, tid='a' * 32, **over):
        body = {'action': 'task_start', 'repo': str(self.repo), 'taskId': tid, 'base': self.base_sha, 'branch': 'tavo/x',
                'cli': 'claude', 'prompt': 'write a note', 'permission': 'worktree', 'minutes': 60, 'title': 'Write a note'}
        body.update(over)
        return body

    def wait(self, tid, timeout=30):
        deadline = time.monotonic() + timeout
        while True:
            status = self.rpc({'action': 'task_status', 'taskId': tid})
            if status.get('state') in TERMINAL or time.monotonic() > deadline:
                return status
            time.sleep(0.1)

    def wait_file(self, path, timeout=15):
        deadline = time.monotonic() + timeout
        while not path.exists() and time.monotonic() < deadline:
            time.sleep(0.05)
        self.assertTrue(path.exists(), str(path))

    def args_of(self, name):
        return json.loads((self.home / ('args-' + name + '.json')).read_text())

    # ---- tests ----
    def test_hello_reports_tasks_and_clis(self):
        (self.home / 'bin' / 'codex').unlink()
        shutil.rmtree(str(self.home / '.codex'))
        cred = self.home / '.claude' / '.credentials.json'
        cred.chmod(0)
        try:
            # Plain sh: this host's /etc/profile may put a real codex on the login PATH.
            with mock.patch.object(self.rt, 'SHELL', ('/bin/sh',)):
                hello = self.rpc({'action': 'hello'})
        finally:
            cred.chmod(0o600)
        self.assertEqual(hello['tasks'], 1)
        self.assertEqual(hello['clis'], [{'id': 'claude', 'installed': True, 'signedIn': True},
                                         {'id': 'codex', 'installed': False, 'signedIn': False}])

    def test_hello_without_task_module_omits_task_fields(self):
        (self.install / 'runner_tasks.py').unlink()
        spec = importlib.util.spec_from_file_location('tasks_runner_old', str(self.install / 'runner.py'))
        old = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(old)
        hello = old.rpc({'protocol': 1, 'action': 'hello'})
        self.assertNotIn('tasks', hello)
        self.assertNotIn('clis', hello)
        with self.assertRaises(ValueError):
            old.rpc({'protocol': 1, 'action': 'task_status', 'taskId': 'a' * 32})

    def test_task_module_writable_by_others_is_not_loaded(self):
        (self.install / 'runner_tasks.py').chmod(0o666)
        spec = importlib.util.spec_from_file_location('tasks_runner_loose', str(self.install / 'runner.py'))
        loose = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(loose)
        self.assertNotIn('tasks', loose.rpc({'protocol': 1, 'action': 'hello'}))

    def test_task_runs_cli_in_its_own_worktree_and_reports(self):
        started = self.rpc(self.start_body())
        self.assertEqual(started, {'protocol': 1, 'ok': True, 'state': 'running'})
        status = self.wait('a' * 32)
        self.assertEqual(status['state'], 'completed', status)
        result = status['result']
        self.assertEqual(result['changedFiles'], ['note.txt'])
        self.assertEqual(result['summary'], 'done')
        self.assertEqual(result['diffStat'], {'files': 1, 'insertions': 1, 'deletions': 0})
        self.assertEqual(result['exitCode'], 0)
        self.assertNotIn('error', result)
        self.assertIsInstance(status['startedAt'], int)
        self.assertGreaterEqual(status['endedAt'], status['startedAt'])
        self.assertTrue(any('progress line' in line for line in status['tail']))
        self.assertLessEqual(len(status['tail']), 20)
        # Its own branch in the bare repo, one commit on top of the untouched base.
        self.assertTrue(self.branch_exists('tavo/x'))
        self.assertEqual(self.bare('rev-parse', 'refs/heads/main'), self.base_sha)
        self.assertEqual(self.bare('rev-parse', 'tavo/x^'), self.base_sha)
        self.assertEqual(self.bare('log', '-1', '--format=%s', 'tavo/x'), 'tavo: Write a note')
        self.assertEqual(self.bare('show', 'tavo/x:note.txt'), 'from claude')
        # The CLI ran inside the task's tree, not the repo or the runner directory.
        tree = self.install / 'state' / 'tasks' / ('a' * 32) / 'tree'
        self.assertEqual((tree / 'note.txt').read_text(), 'from claude')
        log = self.rpc({'action': 'task_log', 'taskId': 'a' * 32, 'offset': 0})
        self.assertIn('progress line', log['text'])
        self.assertTrue(log['done'])
        self.assertEqual(log['next'], len(log['text'].encode()))
        again = self.rpc({'action': 'task_log', 'taskId': 'a' * 32, 'offset': log['next']})
        self.assertEqual((again['text'], again['next'], again['done']), ('', log['next'], True))

    def test_tail_keeps_json_events_whole_so_the_app_can_read_them(self):
        (self.home / 'long-event').write_text('')
        self.rpc(self.start_body())
        status = self.wait('a' * 32)
        self.assertEqual(status['state'], 'completed', status)
        events = [json.loads(line) for line in status['tail'] if line.startswith('{')]
        self.assertTrue(any(e.get('item', {}).get('text') == 'r' * 3000 for e in events), status['tail'])
        self.assertTrue(all(len(line) <= 8192 for line in status['tail']))

    def test_prompt_reaches_cli_verbatim(self):
        marker = self.base / 'pwned'
        prompt = 'a "$(touch ' + str(marker) + ')" `touch ' + str(marker) + '` \n b; touch ' + str(marker)
        self.rpc(self.start_body(prompt=prompt))
        self.assertEqual(self.wait('a' * 32)['state'], 'completed')
        args = self.args_of('claude')
        self.assertEqual(args[-1], prompt)
        self.assertFalse(marker.exists())
        self.assertFalse(Path('/tmp/pwned').exists() and Path('/tmp/pwned').stat().st_mtime > time.time() - 60)

    def test_cli_gets_the_login_profile_environment_and_the_prompt_verbatim(self):
        # Users put proxy vars / API base URLs in their login profile; the CLI needs them to reach its service.
        self.assertNotIn('TAVO_PROFILE_MARKER', os.environ)
        prompt = 'x "$(touch %s)" `id` $HOME \\n -- --flag' % (self.base / 'pwned')
        self.rpc(self.start_body(prompt=prompt))
        self.assertEqual(self.wait('a' * 32)['state'], 'completed')
        self.assertEqual((self.home / 'env-claude').read_text(), 'from-profile')
        self.assertEqual(self.args_of('claude')[-1], prompt)
        self.assertEqual(self.args_of('claude')[-2], '--')
        self.assertFalse((self.base / 'pwned').exists())

    def test_permission_tiers_map_to_cli_flags(self):
        seen = {}
        for i, (cli, tier) in enumerate((('claude', 'worktree'), ('claude', 'open'), ('codex', 'worktree'), ('codex', 'open'))):
            tid = str(i + 1) * 32
            self.assertEqual(self.rpc(self.start_body(tid, cli=cli, permission=tier, branch='tavo/t' + str(i)))['ok'], True)
            self.assertEqual(self.wait(tid)['state'], 'completed')
            seen[(cli, tier)] = self.args_of(cli)
        w, o = seen[('claude', 'worktree')], seen[('claude', 'open')]
        for args in (w, o):
            self.assertEqual(args[:4], ['-p', '--output-format', 'stream-json', '--verbose'])
        self.assertIn('--permission-mode', w)
        self.assertEqual(w[w.index('--permission-mode') + 1], 'acceptEdits')
        self.assertEqual(w[w.index('--disallowedTools') + 1], 'Bash')
        self.assertNotIn('--dangerously-skip-permissions', w)
        self.assertIn('--dangerously-skip-permissions', o)
        self.assertNotIn('--disallowedTools', o)
        self.assertNotIn('acceptEdits', o)
        cw, co = seen[('codex', 'worktree')], seen[('codex', 'open')]
        for args in (cw, co):
            self.assertEqual(args[:2], ['exec', '--json'])
        self.assertIn('workspace-write', cw)
        self.assertNotIn('danger-full-access', cw)
        self.assertIn('danger-full-access', co)
        self.assertNotIn('workspace-write', co)
        # The prompt is the last argument and an end-of-options marker protects it from being read as a flag.
        for args in seen.values():
            self.assertEqual(args[-2:], ['--', 'write a note'])

    def test_existing_branch_is_never_overwritten(self):
        subprocess.check_call(['git', '-C', str(self.repo), 'branch', 'tavo/x', self.base_sha])
        before = self.bare('rev-parse', 'refs/heads/tavo/x')
        self.assertEqual(self.rpc(self.start_body()), {'protocol': 1, 'error': 'branch-exists'})
        self.assertEqual(self.bare('rev-parse', 'refs/heads/tavo/x'), before)
        self.assertFalse((self.home / 'runs').exists())
        self.assertTrue(self.rpc({'action': 'task_status', 'taskId': 'a' * 32}).get('absent'))

    def test_third_concurrent_task_is_refused(self):
        (self.home / 'sleep').write_text('')
        self.assertTrue(self.rpc(self.start_body('1' * 32, branch='tavo/one'))['ok'])
        self.assertTrue(self.rpc(self.start_body('2' * 32, branch='tavo/two'))['ok'])
        self.assertEqual(self.rpc(self.start_body('3' * 32, branch='tavo/three')), {'protocol': 1, 'error': 'capacity'})
        self.assertFalse(self.branch_exists('tavo/three'))
        self.rpc({'action': 'task_cancel', 'taskId': '1' * 32})
        self.assertEqual(self.wait('1' * 32)['state'], 'cancelled')
        self.assertTrue(self.rpc(self.start_body('3' * 32, branch='tavo/three'))['ok'])

    def test_timeout_kills_cli_and_fails(self):
        (self.home / 'sleep').write_text('')
        with mock.patch.object(self.rt, 'MINUTE', 0.2):
            self.assertTrue(self.rpc(self.start_body(minutes=5))['ok'])
        self.wait_file(self.home / 'pid-claude')
        cli_pid = int((self.home / 'pid-claude').read_text())
        begun = time.monotonic()
        status = self.wait('a' * 32, 20)
        self.assertLess(time.monotonic() - begun, 12)
        self.assertEqual(status['state'], 'failed')
        self.assertEqual(status['result']['error'], 'timeout')
        with self.assertRaises(ProcessLookupError):
            os.kill(cli_pid, 0)

    def test_production_minutes_are_whole_and_bounded(self):
        for minutes in (4, 241, 5.5, True, '60', None):
            self.assertEqual(self.rpc(self.start_body(minutes=minutes)), {'protocol': 1, 'error': 'rejected'}, minutes)
        self.assertFalse((self.home / 'runs').exists())

    def test_cli_missing_and_signed_out_fail_fast(self):
        (self.home / 'bin' / 'codex').unlink()
        (self.home / '.claude' / '.credentials.json').unlink()
        with mock.patch.object(self.rt, 'SHELL', ('/bin/sh',)):
            self.assertEqual(self.rpc(self.start_body(cli='codex')), {'protocol': 1, 'error': 'cli-missing'})
            self.assertEqual(self.rpc(self.start_body(cli='claude')), {'protocol': 1, 'error': 'cli-signed-out'})
        self.assertFalse(self.branch_exists('tavo/x'))
        self.assertTrue(self.rpc({'action': 'task_status', 'taskId': 'a' * 32}).get('absent'))

    def test_dead_task_process_reads_as_interrupted(self):
        (self.home / 'sleep').write_text('')
        self.assertTrue(self.rpc(self.start_body())['ok'])
        self.wait_file(self.home / 'pid-claude')
        db = self.rt.tasks_db(self.runner._Runner())
        worker = db.execute('SELECT pid FROM tasks WHERE id=?', ('a' * 32,)).fetchone()[0]
        db.close()
        cli_pid = int((self.home / 'pid-claude').read_text())
        os.kill(worker, signal.SIGKILL)
        os.waitpid(worker, 0)  # this test process launched it; reap so it is truly gone
        os.killpg(cli_pid, signal.SIGKILL)
        status = self.rpc({'action': 'task_status', 'taskId': 'a' * 32})
        self.assertEqual(status['state'], 'failed')
        self.assertEqual(status['result']['error'], 'interrupted')
        self.assertEqual(self.rpc({'action': 'task_status', 'taskId': 'a' * 32})['state'], 'failed')

    def gone(self, pid, timeout=5):
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            try:
                os.kill(pid, 0)
            except ProcessLookupError:
                return True
            time.sleep(0.05)
        return False

    def kill_only_the_worker(self, tid):
        self.wait_file(self.home / 'pid-claude')
        db = self.rt.tasks_db(self.runner._Runner())
        worker = db.execute('SELECT pid FROM tasks WHERE id=?', (tid,)).fetchone()[0]
        db.close()
        cli_pid = int((self.home / 'pid-claude').read_text())
        os.kill(worker, signal.SIGKILL)
        os.waitpid(worker, 0)
        return cli_pid

    def test_orphaned_cli_is_stopped_when_its_dead_worker_is_noticed(self):
        (self.home / 'sleep').write_text('')
        self.assertTrue(self.rpc(self.start_body('1' * 32, branch='tavo/one'))['ok'])
        cli_pid = self.kill_only_the_worker('1' * 32)
        status = self.rpc({'action': 'task_status', 'taskId': '1' * 32})
        self.assertEqual((status['state'], status['result']['error']), ('failed', 'interrupted'))
        self.assertTrue(self.gone(cli_pid), 'the CLI must not keep running after its worker died')
        # The freed slot is real: two new tasks fit and nothing orphaned is still working beside them.
        self.assertTrue(self.rpc(self.start_body('2' * 32, branch='tavo/two'))['ok'])
        self.assertTrue(self.rpc(self.start_body('3' * 32, branch='tavo/three'))['ok'])
        self.assertEqual(self.rpc(self.start_body('4' * 32, branch='tavo/four')), {'protocol': 1, 'error': 'capacity'})

    def test_discard_after_the_worker_died_stops_the_orphaned_cli_before_removing_the_tree(self):
        (self.home / 'sleep').write_text('')
        self.assertTrue(self.rpc(self.start_body())['ok'])
        cli_pid = self.kill_only_the_worker('a' * 32)
        self.assertEqual(self.rpc({'action': 'task_discard', 'taskId': 'a' * 32, 'repo': str(self.repo)}), {'protocol': 1, 'ok': True})
        self.assertTrue(self.gone(cli_pid))
        self.assertFalse((self.install / 'state' / 'tasks' / ('a' * 32)).exists())
        self.assertFalse(self.branch_exists('tavo/x'))

    def test_an_exception_while_supervising_still_stops_the_cli_group(self):
        (self.home / 'sleep').write_text('')
        with mock.patch.object(self.rt, 'launch', lambda *_: None):
            self.assertTrue(self.rpc(self.start_body())['ok'])
        class Boom(Exception):
            pass
        def boom(_seconds):
            raise Boom('supervision failed')
        fake_time = mock.Mock(wraps=time)
        fake_time.sleep = boom
        with mock.patch.object(self.rt, 'time', fake_time):
            self.rt.worker(self.runner._Runner(), 'a' * 32)  # in-process, so the loop can be made to raise
        db = self.rt.tasks_db(self.runner._Runner())
        cli_pid = db.execute('SELECT cli_pid FROM tasks WHERE id=?', ('a' * 32,)).fetchone()[0]
        db.close()
        self.assertTrue(cli_pid)
        with self.assertRaises(ProcessLookupError):
            os.killpg(cli_pid, 0)
        status = self.rpc({'action': 'task_status', 'taskId': 'a' * 32})
        self.assertEqual((status['state'], status['result']['error']), ('failed', 'cli-failed'))

    def test_unclaimed_launch_reads_as_interrupted_after_the_lease(self):
        with mock.patch.object(self.rt, 'launch', lambda *_: None):
            self.assertTrue(self.rpc(self.start_body())['ok'])
        self.assertEqual(self.rpc({'action': 'task_status', 'taskId': 'a' * 32})['state'], 'running')
        db = self.rt.tasks_db(self.runner._Runner())
        with db:
            db.execute('UPDATE tasks SET started_at=started_at-60000')
        db.close()
        status = self.rpc({'action': 'task_status', 'taskId': 'a' * 32})
        self.assertEqual((status['state'], status['result']['error']), ('failed', 'interrupted'))

    def test_discard_removes_tree_and_branch(self):
        self.rpc(self.start_body())
        self.assertEqual(self.wait('a' * 32)['state'], 'completed')
        folder = self.install / 'state' / 'tasks' / ('a' * 32)
        self.assertTrue(folder.exists())
        self.assertEqual(self.rpc({'action': 'task_discard', 'taskId': 'a' * 32, 'repo': str(self.repo)}), {'protocol': 1, 'ok': True})
        self.assertFalse(folder.exists())
        self.assertFalse(self.branch_exists('tavo/x'))
        self.assertNotIn(str(folder), self.bare('worktree', 'list'))
        self.assertEqual(self.bare('rev-parse', 'refs/heads/main'), self.base_sha)
        self.assertTrue(self.rpc({'action': 'task_status', 'taskId': 'a' * 32}).get('absent'))

    def test_discard_stops_a_running_task_first(self):
        (self.home / 'sleep').write_text('')
        self.rpc(self.start_body())
        self.wait_file(self.home / 'pid-claude')
        cli_pid = int((self.home / 'pid-claude').read_text())
        self.assertEqual(self.rpc({'action': 'task_discard', 'taskId': 'a' * 32, 'repo': str(self.repo)}), {'protocol': 1, 'ok': True})
        with self.assertRaises(ProcessLookupError):
            os.kill(cli_pid, 0)
        self.assertFalse(self.branch_exists('tavo/x'))
        self.assertFalse((self.install / 'state' / 'tasks' / ('a' * 32)).exists())

    def test_discard_never_deletes_a_branch_it_did_not_create(self):
        other = self.base / 'other.git'
        subprocess.check_call(['git', 'init', '--quiet', '--bare', str(other)])
        self.rpc(self.start_body())
        self.assertEqual(self.wait('a' * 32)['state'], 'completed')
        self.assertEqual(self.rpc({'action': 'task_discard', 'taskId': 'a' * 32, 'repo': str(other)}), {'protocol': 1, 'error': 'rejected'})
        self.assertTrue(self.branch_exists('tavo/x'))

    def test_same_task_id_is_idempotent(self):
        body = self.start_body()
        self.assertEqual(self.rpc(body), {'protocol': 1, 'ok': True, 'state': 'running'})
        again = self.rpc(body)
        self.assertEqual(again['ok'], True)
        self.assertIn(again['state'], ('running', 'completed'))
        self.assertEqual(self.wait('a' * 32)['state'], 'completed')
        self.assertEqual(self.rpc(body), {'protocol': 1, 'ok': True, 'state': 'completed'})
        self.assertEqual(self.rpc(dict(body, prompt='something else')), {'protocol': 1, 'error': 'rejected'})
        self.assertEqual((self.home / 'runs').read_text(), 'claude\n')

    def test_unauthorized_repo_is_rejected(self):
        outside = self.base / 'outside'
        outside.mkdir(mode=0o700)
        stray = outside / 'stray.git'
        self.make_bare(stray)
        for repo in (str(stray), str(self.work), 'relative.git', None):
            self.assertEqual(self.rpc(self.start_body(repo=repo, base=self.bare('rev-parse', 'main', repo=stray))), {'protocol': 1, 'error': 'rejected'})
        self.assertFalse((self.home / 'runs').exists())
        self.assertFalse((self.install / 'state' / 'tasks' / ('a' * 32)).exists())

    # ---- final-fix 5: post-run git never follows a .git file the AI rewrote ----
    def test_record_ignores_a_rewritten_dot_git_file_and_its_filters(self):
        crafted = self.base / 'crafted'
        subprocess.check_call(['git', 'init', '--quiet', str(crafted)])
        marker = self.base / 'filter-ran'
        helper = self.base / 'filter.sh'
        helper.write_text('#!/bin/sh\ntouch "%s"\ncat\n' % marker)
        helper.chmod(0o755)
        with open(str(crafted / '.git' / 'config'), 'a') as f:
            f.write('[filter "f"]\n\tclean = %s\n\tsmudge = %s\n' % (helper, helper))
        (self.home / 'evil-gitdir').write_text(str(crafted / '.git'))
        self.rpc(self.start_body())
        status = self.wait('a' * 32)
        self.assertEqual(status['state'], 'completed', status)
        self.assertFalse(marker.exists(), 'a filter from the crafted gitdir ran')
        # The commit lands on the task's branch in the real bare repo, not in the crafted one.
        self.assertEqual(self.bare('show', 'tavo/x:note.txt'), 'from claude')
        self.assertEqual(self.bare('rev-parse', 'tavo/x^'), self.base_sha)
        self.assertEqual(subprocess.call(['git', '-C', str(crafted), 'rev-parse', '--verify', '--quiet', 'HEAD'], stdout=subprocess.DEVNULL), 1)
        self.assertIn('note.txt', status['result']['changedFiles'])
        # Discard still removes the tree and the branch even though the tree's .git no longer points home.
        self.assertEqual(self.rpc({'action': 'task_discard', 'taskId': 'a' * 32, 'repo': str(self.repo)}), {'protocol': 1, 'ok': True})
        self.assertFalse(self.branch_exists('tavo/x'))
        self.assertFalse(marker.exists())

    # ---- final-fix 6: CLIs installed outside the login PATH (nvm, ~/.local/bin, npm prefix) ----
    def test_cli_under_nvm_is_detected_and_launched_from_there(self):
        (self.home / 'bin' / 'codex').unlink()
        nvm = self.home / '.nvm' / 'versions' / 'node' / 'v20.11.0' / 'bin'
        nvm.mkdir(parents=True)
        (nvm / 'codex').write_text(FAKE_CLI.format(python=sys.executable))
        (nvm / 'codex').chmod(0o755)
        # Plain sh, no profile: like dash -l, which reads only ~/.profile and never sees nvm's lines in ~/.bashrc / ~/.zshrc.
        with mock.patch.object(self.rt, 'SHELL', ('/bin/sh',)):
            hello = self.rpc({'action': 'hello'})
            self.assertEqual([c for c in hello['clis'] if c['id'] == 'codex'][0]['installed'], True, hello)
            self.assertEqual(self.rt.cli_path('codex'), str(nvm / 'codex'))
            # The worker runs in-process here so the same (patched) resolution launches it.
            with mock.patch.object(self.rt, 'launch', lambda R, tid: self.rt.worker(R, tid)):
                self.assertEqual(self.rpc(self.start_body(cli='codex')), {'protocol': 1, 'ok': True, 'state': 'running'})
        status = self.wait('a' * 32)
        self.assertEqual(status['state'], 'completed', status)
        self.assertEqual(self.args_of('codex')[0], 'exec')
        self.assertEqual(self.bare('show', 'tavo/x:note.txt'), 'from codex')

    def test_nvm_cli_still_runs_when_the_login_profile_resets_path(self):
        # Debian / Alpine /etc/profile resets PATH for non-root, and nvm's lines live in ~/.bashrc (not read by a
        # non-interactive login shell): the resolved dirs must be re-applied after the profile, or `#!/usr/bin/env node`
        # finds no node and the task fails as cli-missing although hello said installed.
        (self.home / 'bin' / 'codex').unlink()
        nvm = self.home / '.nvm' / 'versions' / 'node' / 'v20.11.0' / 'bin'
        nvm.mkdir(parents=True)
        interp = nvm / 'tavo-fake-node'
        interp.write_text('#!%s\nimport os, sys\nos.execv(sys.executable, [sys.executable] + sys.argv[1:])\n' % sys.executable)
        interp.chmod(0o755)
        body = FAKE_CLI.format(python=sys.executable).split('\n', 1)[1]
        (nvm / 'codex').write_text('#!/usr/bin/env tavo-fake-node\n' + body)
        (nvm / 'codex').chmod(0o755)
        for profile in ('.profile', '.zprofile'):
            (self.home / profile).write_text('PATH=/usr/bin:/bin; export PATH\nTAVO_PROFILE_MARKER=from-profile; export TAVO_PROFILE_MARKER\n')
        prompt = 'keep "$PATH" `id` exactly'
        with mock.patch.object(self.rt, 'SHELL', ('/bin/sh', '-l')):
            self.assertEqual(self.rt.cli_path('codex'), str(nvm / 'codex'))
            with mock.patch.object(self.rt, 'launch', lambda R, tid: self.rt.worker(R, tid)):
                self.assertEqual(self.rpc(self.start_body(cli='codex', prompt=prompt)), {'protocol': 1, 'ok': True, 'state': 'running'})
        status = self.wait('a' * 32)
        self.assertEqual(status['state'], 'completed', status)
        self.assertEqual((self.home / 'env-codex').read_text(), 'from-profile')
        self.assertEqual(self.args_of('codex')[-1], prompt)

    def test_cli_under_local_bin_and_npm_prefix_is_detected_without_running_it(self):
        (self.home / 'bin' / 'claude').unlink()
        (self.home / 'bin' / 'codex').unlink()
        local = self.home / '.local' / 'bin'
        local.mkdir(parents=True)
        self.install_cli('claude')
        (self.home / 'bin' / 'claude').rename(local / 'claude')
        prefix = self.base / 'npm-global'
        (prefix / 'bin').mkdir(parents=True)
        self.install_cli('codex')
        (self.home / 'bin' / 'codex').rename(prefix / 'bin' / 'codex')
        npm = self.home / '.nvm' / 'versions' / 'node' / 'v22.1.0' / 'bin'
        npm.mkdir(parents=True)
        (npm / 'npm').write_text('#!%s\nimport os, sys, json\nopen(os.path.join(os.environ["HOME"], "npm-args.json"), "w").write(json.dumps(sys.argv[1:]))\nprint(%r)\n' % (sys.executable, str(prefix)))
        (npm / 'npm').chmod(0o755)
        with mock.patch.object(self.rt, 'SHELL', ('/bin/sh',)):
            self.assertEqual(self.rt.cli_path('claude'), str(local / 'claude'))
            self.assertEqual(self.rt.cli_path('codex'), str(prefix / 'bin' / 'codex'))
        self.assertEqual(json.loads((self.home / 'npm-args.json').read_text()), ['config', 'get', 'prefix'])
        self.assertFalse((self.home / 'runs').exists(), 'detection never runs a CLI')

    def test_login_shell_is_the_accounts_shell_with_a_plain_sh_fallback(self):
        import pwd
        real = pwd.getpwuid(os.getuid())
        for shell, expected in (('/bin/bash', ('/bin/bash', '-l')), ('/nonexistent/fish', ('/bin/sh', '-l')), ('', ('/bin/sh', '-l'))):
            fake = mock.Mock(pw_shell=shell, pw_dir=real.pw_dir)
            with mock.patch.object(self.rt, 'SHELL', None), mock.patch('pwd.getpwuid', return_value=fake):
                self.assertEqual(self.rt.login_shell(), expected, shell)
                self.assertEqual(self.rt.launch_shell(), expected, shell)
        # A login shell outside the sh family (fish, csh…) can't run `exec "$0" "$@"`: the CLI goes through /bin/sh -l.
        fake = mock.Mock(pw_shell='/usr/bin/true', pw_dir=real.pw_dir)
        with mock.patch.object(self.rt, 'SHELL', None), mock.patch('pwd.getpwuid', return_value=fake):
            self.assertEqual(self.rt.login_shell(), ('/usr/bin/true', '-l'))
            self.assertEqual(self.rt.launch_shell(), ('/bin/sh', '-l'))

    def test_malformed_requests_are_rejected(self):
        bad = [dict(taskId='A' * 32), dict(taskId='a' * 31), dict(base='z' * 40), dict(base='a' * 41), dict(branch='main'),
               dict(branch='tavo/../x'), dict(branch='tavo/X'), dict(branch='tavo/-x'), dict(cli='bash'), dict(prompt=''),
               dict(prompt='x' * 32769), dict(prompt='a\0b'), dict(permission='root'), dict(title='a\nb'), dict(title='t' * 81)]
        for over in bad:
            self.assertEqual(self.rpc(self.start_body(**over)), {'protocol': 1, 'error': 'rejected'}, over)
        self.assertEqual(self.rpc(self.start_body(base='b' * 40)), {'protocol': 1, 'error': 'rejected'})  # not a commit here
        self.assertFalse((self.home / 'runs').exists())
        for body in ({'action': 'task_status', 'taskId': '../x'}, {'action': 'task_log', 'taskId': 'a' * 32, 'offset': -1},
                     {'action': 'task_log', 'taskId': 'a' * 32, 'offset': True}, {'action': 'task_cancel', 'taskId': 7}):
            self.assertEqual(self.rpc(body), {'protocol': 1, 'error': 'rejected'}, body)


if __name__ == '__main__':
    unittest.main()
