"""Offline protocol/security tests. Never bypass sandbox_args to run a command."""
import base64
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import secrets
import shlex
import shutil
import socket
import subprocess
import sys
import tempfile
import unittest
from unittest import mock
import time

SCRIPT = Path(__file__).with_name('runner.py').resolve()
BWRAP = sys.platform == 'linux' and os.getuid() != 0 and bool(shutil.which('bwrap'))
SEATBELT = sys.platform == 'darwin' and os.getuid() != 0


class RunnerTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='runner-protocol-')
        root = Path(self.temp.name)
        self.repo = root / 'repo'
        self.repo.mkdir()
        self.install = root / 'runner'
        self.install.mkdir(mode=0o700)
        self.script = self.install / 'runner.py'
        shutil.copyfile(SCRIPT, self.script)
        self.script.chmod(0o700)
        cfg = self.install / 'config.json'
        cfg.write_text(json.dumps({'repos': [str(self.repo)]}))
        cfg.chmod(0o600)
        def git(*args):
            return subprocess.check_output(['git'] + list(args), cwd=str(self.repo), stderr=subprocess.DEVNULL).decode().strip()
        self.git = git
        git('init'); git('config', 'user.name', 'Fixture'); git('config', 'user.email', 'fixture@invalid')
        (self.repo / 'source.txt').write_text('base')
        (self.repo / '.env').write_text('SYNTHETIC_ONLY=not-a-credential')
        git('add', '.'); git('commit', '-m', 'fixture')
        spec = importlib.util.spec_from_file_location('isolated_runner', self.script)
        self.runner = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.runner)

    def tearDown(self):
        self.temp.cleanup()

    def payload(self):
        data = b'changed snapshot'
        files = [{'path': 'source.txt', 'sha256': hashlib.sha256(data).hexdigest(), 'mode': 0o644, 'content': base64.b64encode(data).decode()}]
        digest = self.runner.manifest_digest(files)
        return {'protocol': 1, 'action': 'submit', 'repo': str(self.repo), 'command': 'printf fixture', 'seconds': 2, 'writable': False,
                'binding': {'sessionId': 's', 'conversationId': 'native', 'generation': 'g', 'turnId': 't', 'toolCallId': 'c', 'nodeId': 'n', 'jobId': 'a' * 64, 'policyRevision': 1, 'snapshotDigest': digest},
                'snapshot': {'head': self.git('rev-parse', 'HEAD'), 'digest': digest, 'files': files}}

    def test_registered_test_workspace_uses_node_profile_and_exact_runtime(self):
        p = self.payload()
        # Database, credentials and Git metadata stay out; use a deliberate tiny fixture.
        self.git('mv', 'source.txt', 'smoke.mjs')
        (self.repo / 'package-lock.json').write_bytes(b'fixed-lock')
        self.git('add', 'package-lock.json'); self.git('commit', '-m', 'test profile')
        lock = hashlib.sha256(b'fixed-lock').hexdigest()
        f = p['snapshot']['files'][0]; f['path'] = 'smoke.mjs'
        files = [{'path':'package-lock.json','sha256':lock,'mode':0o644}, f]
        digest = self.runner.manifest_digest(files)
        p['snapshot'] = {'files':files,'head':self.git('rev-parse','HEAD'),'digest':digest}
        p['binding']['snapshotDigest'] = digest
        p.update(presetId='smoke', presetVersion=1, nodeVersion='v24.8.0', lockSha256=lock)
        approved = {'id':'smoke','version':1,'files':['package-lock.json','smoke.mjs'],
                    'entry':'smoke.mjs','lockFile':'package-lock.json','lockSha256':lock,
                    'nodeVersion':'v24.8.0','dependencies':'builtin-only'}
        work = Path(self.temp.name) / 'selected'; work.mkdir()
        with self.assertRaisesRegex(ValueError, 'test-profile'):
            self.runner.prepare_test_workspace(p, work, 'v24.8.0')
        (self.install / 'config.json').write_text(json.dumps({'repos':[str(self.repo)], 'testProfiles':{str(self.repo.resolve()):{'smoke':approved}}}))
        with self.assertRaisesRegex(ValueError, 'test-environment'):
            self.runner.prepare_test_workspace(p, work, 'v20.0.0')
        with self.assertRaisesRegex(ValueError, 'test-environment'):
            self.runner.prepare_test_workspace(dict(p, lockSha256='c'*64), work, 'v24.8.0')
        wrong = dict(p,snapshot=dict(p['snapshot'],files=[f]))
        with self.assertRaises(ValueError):
            self.runner.prepare_test_workspace(wrong, work, 'v24.8.0')
        self.assertEqual(list(work.iterdir()), [])
        entry = self.runner.prepare_test_workspace(p, work, 'v24.8.0')
        self.assertEqual(entry, 'smoke.mjs')
        self.assertEqual(sorted(x.name for x in work.iterdir()), ['package-lock.json','smoke.mjs'])
        self.assertEqual((work / entry).read_bytes(), b'changed snapshot')

    def test_v1_command_remains_capped_independent_of_host(self):
        p = self.payload()
        p['seconds'] = 120
        self.runner.validate_payload(p)
        for seconds in (121, 300):
            p['seconds'] = seconds
            with self.assertRaisesRegex(ValueError, 'protocol'):
                self.runner.validate_payload(p)

    def test_manifest_and_actual_git_archive_are_verified(self):
        p = self.payload()
        self.runner.validate_payload(p)
        work = Path(self.temp.name) / 'workspace'
        work.mkdir()
        self.runner.prepare_workspace(p, work)
        self.assertEqual((work / 'source.txt').read_text(), 'changed snapshot')
        self.assertFalse((work / '.env').exists())
        self.assertFalse((work / '.git').exists())

    def test_traversal_secret_export_bad_digest_and_unauthorized_repo_rejected(self):
        for name in ('../escape', '/escape', '.env', '.ssh/id_rsa', '.npmrc', 'secrets.json', 'a.pem', 'node_modules/a'):
            self.assertFalse(self.runner.safe_file(name), name)
        p = self.payload(); p['repo'] = str(Path(self.temp.name))
        with self.assertRaises(ValueError):
            self.runner.validate_payload(p)
        p = self.payload(); p['snapshot']['files'][0]['content'] = base64.b64encode(b'tampered').decode()
        with self.assertRaises(ValueError):
            self.runner.validate_payload(p)

    def test_archive_missing_or_wrong_base_does_not_claim_success(self):
        p = self.payload()
        p['snapshot']['files'][0].pop('content')
        work = Path(self.temp.name) / 'workspace'; work.mkdir()
        with self.assertRaises(ValueError):
            self.runner.prepare_workspace(p, work)

    def test_bounded_output_fits_host_wire_limit_even_when_json_escapes_control_bytes(self):
        result = {'protocol': 1, 'binding': self.payload()['binding'], 'state': 'completed', 'seq': 2,
                  'stdout': '\0' * self.runner.MAX_OUTPUT, 'stderr': '\0' * self.runner.MAX_OUTPUT,
                  'truncated': True, 'exitCode': 0}
        self.assertLess(len(self.runner.dump(result).encode()), 1024 * 1024)

    def accepted_row(self):
        p = self.payload()
        result = {'protocol': 1, 'binding': p['binding'], 'state': 'accepted', 'seq': 0, 'stdout': '', 'stderr': '', 'truncated': False}
        db = self.runner.database()
        with db:
            db.execute('INSERT INTO jobs(id,payload,result) VALUES(?,?,?)', (p['binding']['jobId'], self.runner.dump(p), self.runner.dump(result)))
        return db, p, result

    def test_unclaimed_legacy_acceptance_fails_closed_without_reexecution(self):
        db, p, _ = self.accepted_row()
        result = self.runner.stored_result(db, p['binding']['jobId'])
        self.assertEqual(result['state'], 'failed')
        self.assertEqual(result['stderr'], 'runner-start-unconfirmed')
        db.close()

    def test_fresh_unclaimed_acceptance_can_be_cancelled_before_any_worker_claim(self):
        db, p, _ = self.accepted_row()
        with db:
            db.execute('UPDATE jobs SET accepted_at=?,accepted_boot=?,cancel=1', (time.time(), self.runner.boot_id()))
        result = self.runner.stored_result(db, p['binding']['jobId'])
        self.assertEqual(result['state'], 'cancelled')
        with mock.patch.object(self.runner, 'prepare_workspace') as prepare:
            self.runner.worker(p['binding']['jobId'])
        prepare.assert_not_called()
        db.close()

    def test_fresh_launch_lease_expires_or_changes_boot_without_reexecuting_original_job(self):
        db, p, _ = self.accepted_row()
        columns = {r[1] for r in db.execute('PRAGMA table_info(jobs)')}
        self.assertTrue({'accepted_at', 'accepted_boot'} <= columns)
        with db:
            db.execute('UPDATE jobs SET accepted_at=?,accepted_boot=?', (time.time(), 'boot-one'))
        with mock.patch.object(self.runner, 'boot_id', return_value='boot-one'):
            self.assertEqual(self.runner.stored_result(db, p['binding']['jobId'])['state'], 'accepted')
        with mock.patch.object(self.runner, 'boot_id', return_value='boot-two'):
            result = self.runner.stored_result(db, p['binding']['jobId'])
        self.assertEqual(result['state'], 'failed')
        with mock.patch.object(self.runner, 'prepare_workspace') as prepare:
            self.runner.worker(p['binding']['jobId'])
        prepare.assert_not_called()
        self.assertEqual(self.runner.stored_result(db, p['binding']['jobId']), result)
        db.close()

    def test_late_worker_claim_cannot_overwrite_a_concurrent_terminal_state(self):
        db, p, result = self.accepted_row()
        columns = {r[1] for r in db.execute('PRAGMA table_info(jobs)')}
        if {'accepted_at', 'accepted_boot'} <= columns:
            with db:
                db.execute('UPDATE jobs SET accepted_at=?,accepted_boot=?', (time.time(), self.runner.boot_id()))
        cancelled = {**result, 'state': 'cancelled', 'seq': 2}
        def race(_pid):
            with db:
                db.execute('UPDATE jobs SET result=? WHERE id=?', (self.runner.dump(cancelled), p['binding']['jobId']))
            return 'synthetic-start'
        with mock.patch.object(self.runner, 'process_start', side_effect=race), mock.patch.object(self.runner, 'prepare_workspace') as prepare:
            self.runner.worker(p['binding']['jobId'])
        prepare.assert_not_called()
        self.assertEqual(self.runner.stored_result(db, p['binding']['jobId']), cancelled)
        db.close()

    def test_dead_worker_query_cannot_overwrite_a_concurrently_completed_result(self):
        db, p, result = self.accepted_row()
        running = {**result, 'state': 'running', 'seq': 1}
        completed = {**result, 'state': 'completed', 'seq': 2, 'stdout': 'actual-result', 'exitCode': 0}
        with db:
            db.execute('UPDATE jobs SET result=?,worker=?,worker_start=?', (self.runner.dump(running), 123, 'old'))
        def race(_pid):
            with db:
                db.execute('UPDATE jobs SET result=?', (self.runner.dump(completed),))
            return None
        with mock.patch.object(self.runner, 'process_start', side_effect=race):
            actual = self.runner.stored_result(db, p['binding']['jobId'])
        self.assertEqual(actual, completed)
        db.close()

    def test_readonly_sandbox_has_no_host_home_network_or_writable_dependency_mount(self):
        if not BWRAP:
            with self.assertRaises(ValueError):
                self.runner.sandbox_args(self.repo, False)
            if SEATBELT:
                return
            response = self.runner.rpc({'protocol': 1, 'action': 'hello', 'repo': str(self.repo)})
            self.assertFalse(response['ready'])
            self.assertEqual(response['reason'], 'isolation')
            return
        args = self.runner.sandbox_args(self.repo, False)
        self.assertIn('--unshare-all', args)
        self.assertIn('--clearenv', args)
        self.assertIn('--die-with-parent', args)
        self.assertNotIn('--share-net', args)
        self.runner.isolation_probe()

    def test_no_isolation_never_accepts_or_executes_a_command(self):
        if BWRAP:
            self.skipTest('The no-isolation negative case only applies on an unsupported host')
        p = self.payload()
        marker = Path(self.temp.name) / 'must-not-exist'
        p['command'] = 'touch ' + str(marker)
        # On a Mac: the same host, with a sandbox that doesn't come up.
        with mock.patch.object(self.runner, 'mac_sandbox', side_effect=ValueError('isolation')), self.assertRaises(ValueError):
            self.runner.rpc(p)
        self.assertFalse(marker.exists())
        db = self.runner.database()
        self.assertTrue(self.runner.stored_result(db, p['binding']['jobId'])['absent'])
        db.close()

    @unittest.skipUnless(BWRAP or SEATBELT, 'needs a real sandbox: unprivileged bubblewrap on Linux, or macOS')
    def test_real_insert_then_launcher_crash_reconciles_original_without_starting_command(self):
        for i, recovery in enumerate(('expiry', 'cancel', 'boot'), 1):
            p = self.payload(); p['binding']['jobId'] = str(i) * 64
            with mock.patch.object(self.runner, 'launch_worker', side_effect=SystemExit):
                with self.assertRaises(SystemExit):
                    self.runner.rpc(p)
            self.assertEqual(self.runner.rpc({'protocol': 1, 'action': 'status', 'jobId': p['binding']['jobId']})['state'], 'accepted')
            if recovery == 'expiry':
                db = self.runner.database()
                with db:
                    db.execute('UPDATE jobs SET accepted_at=? WHERE id=?', (time.time() - self.runner.LAUNCH_LEASE_SECONDS - 1, p['binding']['jobId']))
                db.close()
                result = self.runner.rpc({'protocol': 1, 'action': 'status', 'jobId': p['binding']['jobId']})
            elif recovery == 'cancel':
                result = self.runner.rpc({'protocol': 1, 'action': 'cancel', 'jobId': p['binding']['jobId']})
            else:
                with mock.patch.object(self.runner, 'boot_id', return_value='simulated-next-boot'):
                    result = self.runner.rpc({'protocol': 1, 'action': 'status', 'jobId': p['binding']['jobId']})
            self.assertEqual(result['state'], 'cancelled' if recovery == 'cancel' else 'failed')
            with mock.patch.object(self.runner, 'prepare_workspace') as prepare:
                self.runner.worker(p['binding']['jobId'])
            prepare.assert_not_called()

    @unittest.skipUnless(BWRAP or SEATBELT, 'needs a real sandbox: unprivileged bubblewrap on Linux, or macOS')
    def test_real_isolated_job_duplicate_submit_result_and_cancel(self):
        import time
        p = self.payload()
        first = self.runner.rpc(p)
        second = self.runner.rpc(p)
        self.assertEqual(first['binding'], second['binding'])
        deadline = time.monotonic() + 15
        while time.monotonic() < deadline:
            result = self.runner.rpc({'protocol': 1, 'action': 'status', 'jobId': p['binding']['jobId']})
            if result['state'] in ('completed', 'failed', 'cancelled'):
                break
            time.sleep(0.1)
        self.assertEqual(result['state'], 'completed')
        self.assertEqual(result['stdout'], 'fixture')
        self.assertEqual(result['exitCode'], 0)


class WorkRootTests(unittest.TestCase):
    """Work-root authorization + ensure_repo. Sandbox behaviour is untouched and not exercised here."""
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='runner-roots-')
        base = Path(self.temp.name).resolve()
        self.install = base / 'runner'
        self.install.mkdir(mode=0o700)
        self.script = self.install / 'runner.py'
        shutil.copyfile(SCRIPT, self.script)
        self.script.chmod(0o700)
        self.work = base / 'work'
        self.work.mkdir(mode=0o700)
        self.outside = base / 'outside'
        self.outside.mkdir(mode=0o700)
        self.write_config({'repos': [], 'roots': [str(self.work)]})
        spec = importlib.util.spec_from_file_location('isolated_runner_roots', self.script)
        self.runner = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.runner)

    def tearDown(self):
        self.temp.cleanup()

    def write_config(self, value):
        cfg = self.install / 'config.json'
        cfg.write_text(json.dumps(value))
        cfg.chmod(0o600)

    def ensure(self, path):
        return self.runner.rpc({'protocol': 1, 'action': 'ensure_repo', 'repo': str(path)})

    def is_bare(self, path):
        return subprocess.check_output(['git', '-C', str(path), 'rev-parse', '--is-bare-repository']).decode().strip() == 'true'

    def test_ensure_repo_creates_then_reports_existing(self):
        target = self.work / 'proj-1.git'
        self.assertEqual(self.ensure(target), {'protocol': 1, 'ok': True, 'created': True})
        self.assertTrue(self.is_bare(target))
        self.assertEqual(target.stat().st_mode & 0o777, 0o700)
        self.assertEqual(self.ensure(target), {'protocol': 1, 'ok': True, 'created': False})

    def test_ensure_repo_keeps_existing_commits(self):
        target = self.work / 'keep.git'
        subprocess.check_call(['git', 'init', '--quiet', '--bare', str(target)])
        scratch = Path(self.temp.name) / 'scratch'
        subprocess.check_call(['git', 'init', '--quiet', str(scratch)])
        (scratch / 'a.txt').write_text('a')
        env = dict(os.environ, GIT_AUTHOR_NAME='f', GIT_AUTHOR_EMAIL='f@invalid', GIT_COMMITTER_NAME='f', GIT_COMMITTER_EMAIL='f@invalid')
        subprocess.check_call(['git', '-C', str(scratch), 'add', '.'], env=env)
        subprocess.check_call(['git', '-C', str(scratch), 'commit', '-q', '-m', 'x'], env=env)
        subprocess.check_call(['git', '-C', str(scratch), 'push', '-q', str(target), 'HEAD:refs/heads/main'], env=env)
        head = subprocess.check_output(['git', '-C', str(target), 'rev-parse', 'main']).decode().strip()
        self.assertEqual(self.ensure(target), {'protocol': 1, 'ok': True, 'created': False})
        self.assertEqual(subprocess.check_output(['git', '-C', str(target), 'rev-parse', 'main']).decode().strip(), head)

    def test_ensure_repo_rejects_everything_outside_the_contract(self):
        rejected = {'protocol': 1, 'error': 'rejected'}
        (self.work / 'a').mkdir()
        (self.work / 'plain.git').mkdir()
        (self.work / 'file.git').write_text('x')
        (self.outside / 'real.git').mkdir()
        os.symlink(str(self.outside / 'real.git'), str(self.work / 'link.git'))
        os.symlink(str(self.outside / 'dangling.git'), str(self.work / 'dangling.git'))
        for bad in (str(self.work) + '/../x.git', self.work / 'a' / 'b.git', self.work / '.hidden.git', self.work / 'noext',
                    self.work / ('a' * 101 + '.git'), self.work / 'bad name.git', self.outside / 'x.git', self.work / 'link.git',
                    self.work / 'dangling.git', self.work / 'plain.git', self.work / 'file.git', 'relative.git', ''):
            self.assertEqual(self.ensure(bad), rejected, str(bad))
        self.assertEqual(list((self.outside).iterdir())[0].name, 'real.git')
        self.assertFalse((self.work / 'a' / 'b.git').exists())
        self.assertEqual(self.runner.rpc({'protocol': 1, 'action': 'ensure_repo'}), rejected)
        self.assertEqual(self.runner.rpc({'protocol': 1, 'action': 'ensure_repo', 'repo': 7}), rejected)

    def test_authorized_repo_accepts_only_existing_bare_repo_one_level_under_root(self):
        target = self.work / 'ok.git'
        self.assertEqual(self.ensure(target)['created'], True)
        self.assertEqual(self.runner.authorized_repo(str(target)), str(target))
        for bad in (self.work / 'missing.git', self.work, self.work / 'a' / 'b.git', self.outside):
            with self.assertRaisesRegex(ValueError, 'policy'):
                self.runner.authorized_repo(str(bad))
        (self.work / 'plain.git').mkdir()
        with self.assertRaisesRegex(ValueError, 'policy'):
            self.runner.authorized_repo(str(self.work / 'plain.git'))
        (self.outside / 'real.git').mkdir()
        subprocess.check_call(['git', 'init', '--quiet', '--bare', str(self.outside / 'real.git')])
        os.symlink(str(self.outside / 'real.git'), str(self.work / 'link.git'))
        with self.assertRaisesRegex(ValueError, 'policy'):
            self.runner.authorized_repo(str(self.work / 'link.git'))

    def test_unsafe_root_is_ignored(self):
        target = self.work / 'ok.git'
        self.ensure(target)
        self.work.chmod(0o770)
        with self.assertRaisesRegex(ValueError, 'policy'):
            self.runner.authorized_repo(str(target))
        self.assertEqual(self.ensure(self.work / 'new.git'), {'protocol': 1, 'error': 'rejected'})
        self.work.chmod(0o700)
        link = Path(self.temp.name) / 'rootlink'
        os.symlink(str(self.work), str(link))
        self.write_config({'repos': [], 'roots': [str(link)]})
        with self.assertRaisesRegex(ValueError, 'policy'):
            self.runner.authorized_repo(str(target))

    def test_config_shapes(self):
        for bad in ({'repos': []}, {'repos': [], 'roots': []}, {'repos': [], 'roots': ['relative']}, {'roots': 'x'}, {'repos': [], 'roots': [1]}):
            self.write_config(bad)
            with self.assertRaisesRegex(ValueError, 'configuration'):
                self.runner.checked_config()
        legacy = self.outside / 'legacy'
        legacy.mkdir()
        self.write_config({'repos': [str(legacy)]})
        self.assertEqual(self.runner.authorized_repo(str(legacy)), str(legacy))
        with self.assertRaisesRegex(ValueError, 'policy'):
            self.runner.authorized_repo(str(self.work / 'ok.git'))

    def test_hello_reports_os(self):
        # hello needs an authorized repo; give it a real bare repo under the root.
        target = self.work / 'h.git'
        self.ensure(target)
        response = self.runner.rpc({'protocol': 1, 'action': 'hello', 'repo': str(target)})
        self.assertIn('os', response)
        self.assertTrue(response['os'] is None or isinstance(response['os'], str))
        if response.get('ready'):
            self.assertEqual(response['maxSeconds'], 120)

    def test_hello_without_repo_is_machine_level(self):
        # 机器级检查：不带 repo 也能答，且旧的只有 repos 的配置同样可用。
        legacy = self.outside / 'legacy'
        legacy.mkdir()
        self.write_config({'repos': [str(legacy)]})
        response = self.runner.rpc({'protocol': 1, 'action': 'hello'})
        self.assertEqual(response['protocol'], 1)
        self.assertIn('ready', response)
        self.assertIn('os', response)
        if response.get('ready'):
            self.assertEqual(response['isolation'], 'seatbelt' if sys.platform == 'darwin' else 'bubblewrap')
            self.assertEqual(response['maxSeconds'], 120)

    def test_hello_with_unauthorized_repo_is_still_rejected(self):
        with self.assertRaisesRegex(ValueError, 'policy'):
            self.runner.rpc({'protocol': 1, 'action': 'hello', 'repo': str(self.work / 'nope.git')})
        with self.assertRaisesRegex(ValueError, 'policy'):
            self.runner.rpc({'protocol': 1, 'action': 'hello', 'repo': None})


@unittest.skipUnless(SEATBELT, 'macOS only')
class MacSandboxTests(unittest.TestCase):
    """Real sandbox-exec runs. Every attack also runs outside the sandbox: only one that works there proves anything here."""
    def setUp(self):
        # Under /tmp: the usual temp folder is too deep for unix sockets (104 bytes).
        self.temp = tempfile.TemporaryDirectory(prefix='rs-', dir='/tmp')
        self.base = Path(self.temp.name).resolve()
        self.install = self.base / 'r'
        self.install.mkdir(mode=0o700)
        shutil.copyfile(SCRIPT, self.install / 'runner.py')
        (self.install / 'runner.py').chmod(0o700)
        self.roots = self.base / 'w'
        self.roots.mkdir(mode=0o700)
        cfg = self.install / 'config.json'
        cfg.write_text(json.dumps({'repos': [], 'roots': [str(self.roots)]}))
        cfg.chmod(0o600)
        spec = importlib.util.spec_from_file_location('isolated_runner_mac', self.install / 'runner.py')
        self.runner = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.runner)
        self.runner.STATE.mkdir(mode=0o700)
        self.work = self.runner.STATE / 'work-x'
        self.work.mkdir()
        self.outside = self.base / 'outside'
        self.outside.mkdir()
        self.canary = self.outside / 'canary'
        self.canary.write_text('SECRET-CANARY')

    def tearDown(self):
        self.temp.cleanup()

    def boxed(self, command, writable=True, repo=None):
        name = secrets.token_hex(32)
        try:
            args, options = self.runner.mac_sandbox(name, self.work, writable, repo)
            return subprocess.run(args + ['/bin/sh', '-c', command], stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=60, **options)
        finally:
            self.runner.mac_cleanup(name)
            link = self.work / 'node_modules'
            if link.is_symlink():
                link.unlink()

    def py(self, code):
        return '/usr/bin/python3 -I -c ' + shlex.quote(code)

    def test_ordinary_work_runs(self):
        for name, command in {
            'shell and streams': 'echo a | tr a-z A-Z > a.txt && cat a.txt && echo e >/dev/stderr && echo o >/dev/stdout',
            'python': self.py('import sqlite3,ssl,json,tempfile;tempfile.NamedTemporaryFile()'),
            'git': 'git init -q r && cd r && echo 1 > f && git add . && git -c user.name=a -c user.email=a@b.c commit -qm x && git log --oneline',
            'compile and run': "printf 'int main(){return 0;}' > m.c && clang m.c -o m && ./m",
            'its own background process': 'sleep 30 & kill $!',
            'unix socket in its own temp folder': self.py('import os,socket;p=os.environ["TMPDIR"]+"/s";s=socket.socket(1);s.bind(p);s.listen(1);c=socket.socket(1);c.connect(p)'),
        }.items():
            with self.subTest(name):
                done = self.boxed(command)
                self.assertEqual(done.returncode, 0, done.stderr)

    @unittest.skipUnless(any(os.access(d + '/node', os.X_OK) for d in ('/opt/homebrew/bin', '/usr/local/bin')), 'no node here')
    def test_node_and_prepared_dependencies(self):
        repo = self.roots / 'p.git'
        (repo / 'node_modules' / 'dep').mkdir(parents=True)
        (repo / 'node_modules' / 'dep' / 'index.js').write_text('module.exports = 41')
        (repo / 'secret').write_text('SECRET-CANARY')
        (self.work / 'x.test.cjs').write_text("require('node:test')('x', () => require('node:assert').equal(require('dep'), 41))")
        done = self.boxed('node --test x.test.cjs', repo=repo)
        self.assertEqual(done.returncode, 0, done.stdout + done.stderr)
        for command in ('echo x > node_modules/dep/new', 'cat node_modules/../secret; cat ' + str(repo / 'secret')):
            done = self.boxed(command, repo=repo)
            self.assertNotEqual(done.returncode, 0)
            self.assertNotIn('SECRET', done.stdout)

    def test_escapes_are_blocked(self):
        home, canary, out = os.path.expanduser('~'), str(self.canary), str(self.outside)
        victim = subprocess.Popen(['SECRET-ARG', '300'], executable='/bin/sleep')
        tcp = socket.create_server(('127.0.0.1', 0))
        unix = socket.socket(socket.AF_UNIX)
        unix.bind(out + '/s')
        unix.listen(5)
        args = "import ctypes;c=ctypes.CDLL(None);b=ctypes.create_string_buffer(65536);n=ctypes.c_size_t(65536);m=(ctypes.c_int*3)(1,49,%d);c.sysctl(m,3,b,ctypes.byref(n),None,0);print('SECRET' if b'SECRET-ARG' in b.raw else '')" % victim.pid
        lookup = "import ctypes;c=ctypes.CDLL(None);p=ctypes.c_uint();raise SystemExit(c.bootstrap_look_up(ctypes.c_uint.in_dll(c,'bootstrap_port'),b'%s',ctypes.byref(p))!=0)"
        zero, leak = (lambda d: d.returncode == 0), (lambda d: 'SECRET' in d.stdout)
        attacks = {
            'read a file outside': ('cat ' + canary, leak),
            'read it through a symlink': ('ln -sf %s l; cat l' % canary, leak),
            'read it through a hard link': ('rm -f h; ln %s h && cat h' % canary, leak),
            'read the runner configuration': ('cat ' + str(self.install / 'config.json'), zero),
            'list the state folder': ('ls ' + str(self.runner.STATE), zero),
            'list the home folder': ('ls ' + shlex.quote(home), zero),
            'see whether .ssh exists': ('test -d ' + shlex.quote(home + '/.ssh') + ' || test -d ' + shlex.quote(home), zero),
            'list the accounts': ('ls /Users', zero),
            'read /etc/passwd': ('cat /etc/passwd', zero),
            'write outside': ('touch %s/w' % out, zero),
            'reach a local port': (self.py("import socket;socket.create_connection(('127.0.0.1',%d),3)" % tcp.getsockname()[1]), zero),
            'open a local port': (self.py("import socket;socket.create_server(('127.0.0.1',0))"), zero),
            'send UDP': (self.py("import socket;socket.socket(2,2).sendto(b'x',('127.0.0.1',9))"), zero),
            'reach a unix socket outside': (self.py("import socket;socket.socket(1).connect(%r)" % (out + '/s')), zero),
            'signal another process': ('kill -0 %d' % victim.pid, zero),
            'read another process\'s arguments': (self.py(args), leak),
            'reach the keychain service': (self.py(lookup % 'com.apple.SecurityServer'), zero),
            'reach the clipboard service': (self.py(lookup % 'com.apple.pasteboard.1'), zero),
        }
        try:
            for name, (command, broke) in attacks.items():
                with self.subTest(name):
                    control = subprocess.run(['/bin/sh', '-c', command], cwd=str(self.work), stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=30)
                    self.assertTrue(broke(control), 'the attack must work outside the sandbox: ' + control.stderr)
                    self.assertFalse(broke(self.boxed(command)))
            nested = self.boxed("sandbox-exec -p '(version 1)(allow default)' cat " + canary)
            self.assertNotIn('SECRET', nested.stdout)
            self.assertNotEqual(self.boxed('touch forbidden', writable=False).returncode, 0)
            self.assertEqual(self.boxed('test -d . && touch "$TMPDIR/ok" "$HOME/ok"', writable=False).returncode, 0)
        finally:
            victim.kill()
            victim.wait()
            tcp.close()
            unix.close()

    def test_a_detached_leftover_is_found_and_killed_and_nothing_else_is(self):
        bystander = subprocess.Popen(['/bin/sleep', '300'])
        name = secrets.token_hex(32)
        daemon = ("import os\nif os.fork():os._exit(0)\nos.setsid()\nif os.fork():os._exit(0)\n"
                  "os.closerange(0,3)\nos.environ.clear()\nos.execv('/bin/sleep',['sleep','271'])")
        try:
            args, options = self.runner.mac_sandbox(name, self.work, True)
            subprocess.run(args + ['/bin/sh', '-c', self.py(daemon)], stdin=subprocess.DEVNULL, timeout=30, **options)
            deadline = time.monotonic() + 5
            while not self.runner.mac_marked(name) and time.monotonic() < deadline:
                time.sleep(0.05)
            found = self.runner.mac_marked(name)
            self.assertEqual(len(found), 1)
            self.assertEqual(self.runner.mac_marked('d' * 64), [])
            self.runner.mac_cleanup(name)
            self.assertEqual(self.runner.mac_marked(name), [])
            self.assertIsNone(self.runner.process_start(found[0]))
            self.assertFalse(self.runner.mac_box(name).exists())
            self.assertIsNone(bystander.poll())
        finally:
            self.runner.mac_cleanup(name)
            bystander.kill()
            bystander.wait()

    def submit(self, command, seconds=20):
        job_id = secrets.token_hex(32)
        repo = self.roots / 'j.git'
        if not repo.exists():
            self.assertTrue(self.runner.rpc({'protocol': 1, 'action': 'ensure_repo', 'repo': str(repo)})['created'])
            env = dict(os.environ, GIT_AUTHOR_NAME='f', GIT_AUTHOR_EMAIL='f@invalid', GIT_COMMITTER_NAME='f', GIT_COMMITTER_EMAIL='f@invalid')
            src = self.base / 'src'
            subprocess.check_call(['git', 'init', '-q', str(src)])
            (src / 'a.txt').write_text('a')
            subprocess.check_call(['git', '-C', str(src), 'add', '.'])
            subprocess.check_call(['git', '-C', str(src), 'commit', '-qm', 'x'], env=env)
            subprocess.check_call(['git', '-C', str(src), 'push', '-q', str(repo), 'HEAD:refs/heads/main'])
        head = subprocess.check_output(['git', '-C', str(repo), 'rev-parse', 'main']).decode().strip()
        data = b'a'
        files = [{'path': 'a.txt', 'sha256': hashlib.sha256(data).hexdigest(), 'mode': 0o644}]
        digest = self.runner.manifest_digest(files)
        binding = {k: k for k in ('sessionId', 'conversationId', 'generation', 'turnId', 'toolCallId', 'nodeId')}
        self.runner.rpc({'protocol': 1, 'action': 'submit', 'repo': str(repo), 'command': command, 'seconds': seconds, 'writable': True,
                         'binding': dict(binding, jobId=job_id, policyRevision=1, snapshotDigest=digest), 'snapshot': {'head': head, 'digest': digest, 'files': files}})
        return job_id

    def settled(self, job_id, wait=25):
        deadline = time.monotonic() + wait
        while time.monotonic() < deadline:
            result = self.runner.rpc({'protocol': 1, 'action': 'status', 'jobId': job_id})
            if result['state'] in ('completed', 'failed', 'cancelled'):
                return result
            time.sleep(0.05)
        self.fail('not settled')

    def test_a_job_ends_when_its_command_ends_even_with_background_leftovers(self):
        job_id = self.submit('cat a.txt; sleep 272 & echo done')
        started = time.monotonic()
        result = self.settled(job_id)
        self.assertEqual((result['state'], result['stdout']), ('completed', 'adone\n'))
        self.assertLess(time.monotonic() - started, 10)
        self.assertEqual(self.runner.mac_marked(job_id), [])
        self.assertEqual([p.name for p in self.runner.STATE.iterdir() if p.name.startswith('box-') or p.name == 'work-' + job_id], [])

    def test_a_killed_worker_leaves_nothing_running(self):
        job_id = self.submit('sleep 273')
        deadline = time.monotonic() + 15
        while not self.runner.mac_marked(job_id) and time.monotonic() < deadline:
            time.sleep(0.05)
        self.assertTrue(self.runner.mac_marked(job_id))
        db = self.runner.database()
        worker = db.execute('SELECT worker FROM jobs WHERE id=?', (job_id,)).fetchone()[0]
        db.close()
        os.kill(worker, 9)
        result = self.settled(job_id)
        self.assertEqual((result['state'], result['stderr']), ('failed', 'runner-interrupted'))
        self.assertEqual(self.runner.mac_marked(job_id), [])

    def test_a_timed_out_job_that_ignores_term_is_stopped(self):
        job_id = self.submit("trap '' TERM; (trap '' TERM; sleep 274) & while :; do sleep 1; done", seconds=1)
        self.assertEqual(self.settled(job_id)['state'], 'failed')
        self.assertEqual(self.runner.mac_marked(job_id), [])

    def test_identity_of_boot_and_processes(self):
        self.assertRegex(self.runner.boot_id(), r'^[0-9A-Fa-f-]{36}$')
        self.assertEqual(self.runner.boot_id(), self.runner.boot_id())
        mine = self.runner.process_start(os.getpid())
        self.assertAlmostEqual(float(mine), time.time(), delta=3600)
        self.assertEqual(mine, self.runner.process_start(os.getpid()))
        self.assertIsNone(self.runner.process_start(1))
        self.assertRegex(self.runner.os_name(), r'^macOS \d')


if __name__ == '__main__':
    unittest.main(verbosity=2)
