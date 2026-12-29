"""Protocol tests. Fake only the external supervisor; never execute project code on macOS."""
import hashlib, json, tempfile, unittest
from pathlib import Path
from unittest.mock import Mock
import test_control as tc

class Control(unittest.TestCase):
    def setUp(self):
        self.d=tempfile.TemporaryDirectory(); self.addCleanup(self.d.cleanup)
        self.boot='synthetic-boot'; self.unit=Mock()
        self.valid=Mock(); self.profile={'id':'smoke','version':1,'nodeVersion':'v26.5.0','lockSha256':'b'*64,'dependencies':'builtin-only'}
        self.s=tc.Store(Path(self.d.name)/'jobs.db',lambda:self.boot)
        self.recv=lambda p:tc.dispatch(p, self.s, lambda r: r, lambda r,n,v:self.profile,self.valid,self.unit)
        b={'jobId':'a'*64,'origin':'c'*64,'snapshotDigest':'d'*64,'head':'e'*40,'presetId':'smoke','presetVersion':1}
        self.p={'protocol':2,'action':'test_submit','repo':'/repo','binding':b,'nodeVersion':'v26.5.0','lockSha256':'b'*64,'snapshot':{'head':b['head'],'digest':b['snapshotDigest'],'files':[]}}
        self.q={k:self.p[k] for k in ('protocol','repo','binding')}
        self.unit.boot.return_value=self.boot
        self.unit.idle.return_value=False
        self.unit.probe.return_value='v26.5.0'
    def test_replay_after_restart_never_launches_twice(self):
        a=self.recv(self.p); self.assertEqual(a['state'],'accepted')
        self.s=tc.Store(Path(self.d.name)/'jobs.db',lambda:self.boot)
        self.assertEqual(self.recv(self.p),a);self.unit.start.assert_called_once()
        self.assertEqual(self.recv(dict(self.q,action='test_status')),a)
        with self.assertRaises(ValueError):self.recv(dict(self.p,nodeVersion='anything'))
        with self.assertRaises(ValueError):self.recv(dict(self.q,repo='/different',action='test_cancel'))
        self.unit.stop.assert_not_called()
    def test_second_active_job_or_extra_command_rejected(self):
        self.recv(self.p)
        with self.assertRaises(ValueError):self.recv(dict(self.p,binding=dict(self.p['binding'],jobId='f'*64)))
        with self.assertRaises(ValueError):self.recv(dict(self.p,command='true'))
        self.unit.start.assert_called_once()
    def test_lost_start_receipt_is_not_retried_or_called_cancelled(self):
        self.unit.start.side_effect=TimeoutError()
        with self.assertRaises(TimeoutError):self.recv(self.p)
        self.recv(self.p);self.unit.start.assert_called_once()
        r=self.recv(dict(self.q,action='test_cancel'))
        self.assertNotEqual(r['state'],'cancelled')
    def test_reboot_marks_interrupted_without_rerunning(self):
        self.recv(self.p);self.boot='new-boot'
        r=self.recv(dict(self.q,action='test_status'))
        self.assertEqual(r['state'],'interrupted');self.unit.start.assert_called_once()
    def test_disabled_or_mismatch_does_not_start(self):
        self.unit.probe.return_value='v20.1.3'
        with self.assertRaises(ValueError):self.recv(self.p)
        self.unit.start.assert_not_called()
    def test_cancel_before_submit_survives_restart_and_out_of_order_submit(self):
        # A client with an indeterminate submit may cancel before the first packet arrives.
        self.assertEqual(self.recv(dict(self.q,action='test_cancel'))['state'],'cancelled')
        self.s=tc.Store(Path(self.d.name)/'jobs.db',lambda:self.boot)
        self.assertEqual(self.recv(self.p)['state'],'cancelled')
        with self.assertRaisesRegex(ValueError,'identity'):
            self.recv(dict(self.p,repo='/not-ours'))
        # Race: admission validated before cancel obtained the writer lock.
        self.assertFalse(self.s.reserve('/repo',self.p,'f'*64))
        self.unit.start.assert_not_called();self.unit.stop.assert_not_called()
    def test_terminal_requires_death_proof_and_survives_late_cancel(self):
        self.recv(self.p);id=self.p['binding']['jobId'];self.assertTrue(self.s.claim(id))
        self.s.candidate(id,'timed-out')
        self.assertEqual(self.recv(dict(self.q,action='test_status'))['state'],'running')
        self.unit.idle.return_value=True
        self.assertEqual(self.recv(dict(self.q,action='test_status'))['state'],'timed-out')
        self.assertEqual(self.recv(dict(self.q,action='test_cancel'))['state'],'timed-out')
        self.unit.stop.assert_not_called()
    def test_stop_without_submit_does_not_free_another_active_job(self):
        self.recv(self.p)
        b=dict(self.q['binding'],jobId='d'*64)
        self.assertEqual(self.recv(dict(self.q,binding=b,action='test_cancel'))['state'],'cancelled')
        self.assertEqual(self.recv(dict(self.q,action='test_status'))['state'],'accepted')
        self.unit.stop.assert_not_called()

class Supervisor(unittest.TestCase):
    def test_fixed_local_fixture_hits_watchdog_and_preserves_bounded_tail(self):
        import sys, time
        from test_supervisor import run_test
        state, detail=run_test([sys.executable,'-I','-c','import time;time.sleep(2)'],time.monotonic()+.15)
        self.assertEqual((state,detail),('timed-out',{}))
        state,detail=run_test([sys.executable,'-I','-c',"print('x'*20000+'END');raise SystemExit(1)"],time.monotonic()+4)
        self.assertEqual((state,detail['exitCode'],detail['truncated']),('test-failed',1,True))
        self.assertTrue(detail['tail'].endswith('END\n'));self.assertEqual(len(detail['tail']),16384)

    def test_cannot_report_dead_on_missing_systemd_proof(self):
        from unittest.mock import patch
        import test_supervisor as sup
        unit=sup.Units(None);id='a'*64
        with patch.object(sup,'ctl',return_value='LoadState=not-found\nActiveState=inactive\nMainPID=0\nControlGroup='):
            with self.assertRaises(ValueError):unit.idle(id)
        with patch.object(sup,'ctl',return_value='LoadState=loaded\nActiveState=deactivating\nMainPID=0\nControlGroup='):
            self.assertFalse(unit.idle(id))
    def test_systemd_deadline_or_oom_overrules_last_process_exit(self):
        import os
        from unittest.mock import patch
        from test_supervisor import settled
        for reason,expected in [('timeout','timed-out'),('oom-kill','environment-failed')]:
            c=Control();c.setUp()
            try:
                c.recv(c.p);id=c.p['binding']['jobId'];c.s.claim(id)
                c.s.candidate(id,'passed',{'exitCode':0,'tail':'partial','truncated':False})
                with patch.dict(os.environ,{'SERVICE_RESULT':reason}):settled(id,c.s)
                self.assertEqual(c.s.payload(id),{});self.assertTrue(c.s.row(id)['active'])
                c.unit.idle.return_value=True
                self.assertEqual(c.recv(dict(c.q,action='test_status'))['state'],expected)
            finally:c.doCleanups()
    def test_preflight_uses_one_fixed_unit_and_never_accepts_an_old_proof(self):
        from unittest.mock import patch
        import test_supervisor as sup
        with tempfile.TemporaryDirectory() as d:
            path=Path(d);unit=sup.Units(path);starts=[]
            proof=path/'probe.proof';proof.write_text('{"nonce":"old","version":"v1.0.0"}')
            def launch(id):
                starts.append(id)
                self.assertFalse(proof.exists())
                token=(path/'probe.request').read_text()
                proof.write_text(json.dumps({'nonce':token,'version':'v26.5.0'}))
            with patch.object(sup,'secure_runtime'),patch.object(unit,'idle',return_value=True),patch.object(unit,'start',side_effect=launch):
                self.assertEqual(unit.probe(),'v26.5.0');self.assertEqual(unit.probe(),'v26.5.0')
            self.assertEqual(starts,[sup.PROBE_UNIT]*2);self.assertFalse(proof.exists())
            with patch.object(sup,'secure_runtime'),patch.object(unit,'idle',return_value=False),patch.object(unit,'start') as start:
                with self.assertRaises(ValueError):unit.probe()
                start.assert_not_called()
    def test_job_workspace_not_in_durable_ledger_or_user_supplied_directory(self):
        import os
        from unittest.mock import patch
        import test_supervisor as sup
        with tempfile.TemporaryDirectory() as temp, patch.dict(os.environ,{'RUNTIME_DIRECTORY':temp}):
            with self.assertRaises(ValueError):sup.runtime_workspace('c'*64)
        unit=Path(sup.__file__).with_name('tavo-cloud-test@.service').read_text()
        for setting in ('RuntimeDirectory=tavo-cloud-test-%i','RuntimeDirectoryMode=0700','RuntimeDirectoryPreserve=no'):
            self.assertIn(setting,unit.splitlines())
    def test_explicit_exact_instance_manager_has_no_wildcard_or_fallback(self):
        from unittest.mock import patch
        import test_supervisor as sup
        id='a'*64
        for bad in ({}, {'mode':'exact-sudo','jobIds':['*']},{'mode':'exact-sudo','jobIds':[id]*5}):
            with self.assertRaises(ValueError):sup.Units(None,bad)
        unit=sup.Units(None,{'mode':'exact-sudo','jobIds':[id]})
        with patch.object(sup.subprocess,'check_output',side_effect=PermissionError()) as run:
            with self.assertRaises(ValueError):unit.start('b'*64)
            run.assert_not_called()
            with self.assertRaises(PermissionError):unit.start(id)
            self.assertEqual(run.call_count,1)
            self.assertEqual(run.call_args.args[0],['/usr/bin/sudo','-n','--','/usr/bin/systemctl','--no-ask-password','start',sup.unit_name(id)])
