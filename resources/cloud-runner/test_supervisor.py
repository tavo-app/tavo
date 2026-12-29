"""System manager adapter for the manual-only v2 test lane. Setup is operator-owned."""
import contextlib
import fcntl
import json
import os
from pathlib import Path
import re
import selectors
import subprocess
import sys
import tempfile
import time
import uuid

NODE='/opt/tavo-cloud-test/node'
UNIT='tavo-cloud-test@'
PROBE_UNIT='p'+'0'*32
ENV={'PATH':'/usr/bin:/bin','LANG':'C','SYSTEMD_PAGER':''}
PROOF="""const fs=require('node:fs');const os=require('node:os');const tmp=fs.statfsSync('/tmp');
console.log(JSON.stringify({version:process.version,uid:process.getuid(),net:fs.readlinkSync('/proc/self/ns/net'),
interfaces:Object.keys(os.networkInterfaces()),bytes:tmp.bsize*tmp.blocks,
mounts:fs.readFileSync('/proc/self/mountinfo','utf8').trim().split('\\n').map(x=>x.split(' ')).filter(x=>x[5].split(',').includes('rw')).map(x=>x[4]),
caps:Object.fromEntries(['cpu.max','memory.max','memory.swap.max','pids.max'].map(k=>[k,fs.readFileSync('/limits/'+k,'utf8').trim()]))}))"""
def require(ok):
    if not ok:raise ValueError('environment')
def unit_name(id):
    require(isinstance(id,str) and (id==PROBE_UNIT or re.fullmatch(r'[0-9a-f]{64}',id)))
    return UNIT+id+'.service'
def ctl(*args):
    return subprocess.check_output(['/usr/bin/systemctl','--no-ask-password',*args],stdin=subprocess.DEVNULL,stderr=subprocess.DEVNULL,timeout=8,env=ENV,text=True)
def boot():
    v=Path('/proc/sys/kernel/random/boot_id').read_text().strip()
    require(re.fullmatch('[0-9a-f-]{36}',v));return v
def secure_runtime():
    require(sys.platform=='linux' and os.geteuid()!=0)
    p=Path(NODE);require(p.resolve(strict=True)==p and p.is_file())
    for x in (p,*p.parents):require(x.stat().st_uid==0 and not (x.stat().st_mode & 0o022))
def limits(work,id):
    secure_runtime()
    unit=unit_name(id)
    cg=next(x[3:] for x in Path('/proc/self/cgroup').read_text().splitlines() if x.startswith('0::'))
    cgdir=Path('/sys/fs/cgroup')/cg.lstrip('/')
    require(cgdir.name==unit)
    props=ctl('show',unit,'--property=RuntimeMaxUSec,KillMode,Restart')
    require({'RuntimeMaxUSec=10min','KillMode=control-group','Restart=no'}<=set(props.splitlines()))
    args=['/usr/bin/bwrap','--unshare-all','--die-with-parent','--new-session','--clearenv']
    for d in ('/usr','/bin','/lib','/lib64'):
        if Path(d).exists():args+=['--ro-bind',d,d]
    args+=['--dir','/dev']
    for n in ('null','zero','random','urandom'):args+=['--dev-bind','/dev/'+n,'/dev/'+n]
    args+=['--proc','/proc','--remount-ro','/proc','--dir','/limits']
    for k in ('memory.max','memory.swap.max','pids.max','cpu.max'):args+=['--ro-bind',str(cgdir/k),'/limits/'+k]
    args+=['--dir','/runtime','--ro-bind',NODE,'/runtime/node','--ro-bind',str(work),'/workspace',
           '--size',str(64*1024**2),'--tmpfs','/tmp','--chdir','/workspace','--remount-ro','/',
           '--setenv','PATH','/runtime:/usr/bin:/bin','--setenv','HOME','/tmp','--setenv','CI','1','--','/runtime/node']
    out=subprocess.check_output(args+['-e',PROOF],timeout=6,env=ENV,stdin=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
    p=json.loads(out);c=p['caps'];q,period=map(int,c['cpu.max'].split())
    require(0<q<=period and 0<int(c['memory.max'])<=512*1024**2 and c['memory.swap.max']=='0' and 0<int(c['pids.max'])<=64)
    require(p['uid']==os.getuid() and p['net']!=os.readlink('/proc/self/ns/net') and set(p['interfaces'])<={'lo'})
    require(0<p['bytes']<=64*1024**2 and '/tmp' in p['mounts'] and set(p['mounts'])<={'/tmp','/dev/null','/dev/zero','/dev/random','/dev/urandom'})
    require(re.fullmatch(r'v\d+\.\d+\.\d+',p['version']))
    return args,p['version']

class Units:
    def __init__(self,state,control=None):
        self.state=state;self.exact=None
        if control is not None:
            require(isinstance(control,dict) and set(control)=={'mode','jobIds'} and control['mode']=='exact-sudo')
            ids=control['jobIds']
            require(isinstance(ids,list) and 1<=len(ids)<=4 and all(isinstance(i,str) and re.fullmatch('[a-f0-9]{64}',i) for i in ids) and len(set(ids))==len(ids))
            self.exact=frozenset([PROBE_UNIT,*ids])
    def manage(self,verb,id):
        require(verb in ('start','stop'))
        name=unit_name(id)
        if self.exact is None:return ctl(verb,name)
        require(id in self.exact)
        # Explicit operator mode, never a fallback on denial. The job itself stays non-root.
        return subprocess.check_output(['/usr/bin/sudo','-n','--','/usr/bin/systemctl','--no-ask-password',verb,name],
                                       stdin=subprocess.DEVNULL,stderr=subprocess.DEVNULL,timeout=8,env=ENV,text=True)
    def start(self,id):return self.manage('start',id)
    def stop(self,id):return self.manage('stop',id)
    def idle(self,id):
        props=dict(x.split('=',1) for x in ctl('show',unit_name(id),'--property=LoadState,ActiveState,MainPID,ControlGroup').splitlines())
        require(props['LoadState']=='loaded')
        if props['ActiveState'] not in ('inactive','failed') or props['MainPID']!='0':return False
        cg=props['ControlGroup']
        if not cg:return True
        events=Path('/sys/fs/cgroup')/cg.lstrip('/')/'cgroup.events'
        try:return 'populated 0' in events.read_text().splitlines()
        except FileNotFoundError:return True
    def probe(self):
        secure_runtime()
        with (self.state/'probe.lock').open('a') as lock:
            fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
            # Stable unit name lets the operator authorize ONE probe, not unbounded p* units.
            # A per-request nonce and idle proof prevent reuse of stale output after a crash.
            require(self.idle(PROBE_UNIT))
            nonce=uuid.uuid4().hex;request=self.state/'probe.request';proof=self.state/'probe.proof'
            for path in (request,proof):
                with contextlib.suppress(FileNotFoundError):path.unlink()
            with request.open('x') as f:f.write(nonce)
            try:
                self.start(PROBE_UNIT);end=time.monotonic()+6
                while time.monotonic()<end:
                    if proof.is_file() and self.idle(PROBE_UNIT):
                        reply=json.loads(proof.read_text());require(reply['nonce']==nonce)
                        return reply['version']
                    time.sleep(.15)
                raise ValueError('environment')
            finally:
                for path in (request,proof):
                    with contextlib.suppress(FileNotFoundError):path.unlink()

def run_test(argv,deadline):
    with subprocess.Popen(argv,stdin=subprocess.DEVNULL,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,env=ENV) as proc:
        tail=b'';n=0
        try:
            with selectors.DefaultSelector() as sel:
                sel.register(proc.stdout,selectors.EVENT_READ)
                while time.monotonic()<deadline:
                    if not sel.select(min(.3,max(0,deadline-time.monotonic()))):continue
                    chunk=os.read(proc.stdout.fileno(),8192)
                    if not chunk:break
                    n+=len(chunk);tail=(tail+chunk)[-16384:]
                else:return 'timed-out',{}
                rc=proc.wait(timeout=max(.001,deadline-time.monotonic()))
                if rc<0:return 'interrupted',{}
                return ('passed' if rc==0 else 'test-failed'),{'exitCode':rc,'tail':tail.decode('utf8','replace'),'truncated':n>len(tail)}
        except subprocess.TimeoutExpired:return 'timed-out',{}
        finally:
            if proc.poll() is None: proc.kill()

def runtime_workspace(id):
    unit_name(id)
    path=Path('/run')/('tavo-cloud-test-'+id)
    require(os.environ.get('RUNTIME_DIRECTORY')==str(path))
    require(path.resolve(strict=True)==path and path.is_dir() and path.stat().st_uid==os.getuid() and path.stat().st_mode & 0o077==0)
    return path

def worker(id,store,state,materialize):
    unit_name(id)
    if id==PROBE_UNIT:
        nonce=(state/'probe.request').read_text();require(re.fullmatch('[0-9a-f]{32}',nonce))
        with tempfile.TemporaryDirectory(dir=runtime_workspace(id)) as work:
            _,ver=limits(work,id)
        with (state/'probe.proof').open('x') as f:json.dump({'nonce':nonce,'version':ver},f)
        return
    if not store.claim(id):return
    result='environment-failed';detail={};deadline=time.monotonic()+600
    try:
        with tempfile.TemporaryDirectory(dir=runtime_workspace(id)) as w:
            args,ver=limits(w,id)
            p=store.payload(id)
            b=p['binding']
            entry=materialize(dict(p,presetId=b['presetId'],presetVersion=b['presetVersion']),Path(w),ver)
            if store.row(id)['cancel']:result='cancelled'
            else:
                result,detail=run_test(args+['--test','--test-reporter=tap','--','/workspace/'+entry],deadline)
                if result=='interrupted' and store.row(id)['cancel']:result='cancelled'
    finally:store.candidate(id,result,detail)

def settled(id,store):
    unit_name(id)
    if id==PROBE_UNIT:return
    row=store.row(id)
    if not row or not row['active']:return
    cause=os.environ.get('SERVICE_RESULT')
    if cause=='timeout':store.candidate(id,'timed-out',system_limit=True)
    elif cause=='oom-kill':store.candidate(id,'environment-failed',system_limit=True)
    elif row['cancel']:store.candidate(id,'cancelled')
    else:store.candidate(id,'interrupted')
    # ExecStopPost runs after the worker process is gone. No source bytes are needed
    # during reconciliation; keep the reservation until a separate death witness.
    store.drop_source(id)
