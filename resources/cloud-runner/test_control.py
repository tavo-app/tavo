"""Manual cloud tests, protocol 2. No shell, model, network client or v1 fallback."""
import hashlib
import json
import re
import sqlite3
import time
from contextlib import closing

TERMINAL = {'passed','test-failed','timed-out','cancelled','interrupted','environment-failed'}
def check(condition, reason='protocol'):
    if not condition:
        raise ValueError(reason)
def dump(obj):
    return json.dumps(obj, sort_keys=True, ensure_ascii=False, separators=(',',':'))
def hexval(s,n=64):
    return isinstance(s,str) and bool(re.fullmatch('[0-9a-f]{'+str(n)+'}',s))
def preset_ok(name, version):
    return isinstance(name,str) and re.fullmatch('[a-z][a-z0-9-]{0,63}',name) and type(version) is int and 0 < version < 2**31
def binding_ok(b):
    return (isinstance(b,dict) and set(b)=={'jobId','origin','snapshotDigest','head','presetId','presetVersion'}
            and all(hexval(b[k]) for k in ('jobId','origin','snapshotDigest')) and (hexval(b['head'],40) or hexval(b['head']))
            and preset_ok(b['presetId'],b['presetVersion']))

def matches_submission(row,repo,b,fp):
    # An empty fingerprint is reserved for a cancellation that preceded delivery.
    return row['repo']==repo and row['binding']==dump(b) and (row['fp']==fp or (row['fp']=='' and row['state']=='cancelled'))

class Store:
    def __init__(self, path, boot):
        self.path=path; self.boot=boot
        with closing(self.db()) as db:
            db.execute('CREATE TABLE IF NOT EXISTS runs(id TEXT PRIMARY KEY,repo TEXT NOT NULL,binding TEXT NOT NULL,fp TEXT NOT NULL,payload TEXT,boot TEXT NOT NULL,at REAL NOT NULL,state TEXT NOT NULL,seq INTEGER NOT NULL,cancel INTEGER NOT NULL DEFAULT 0,candidate TEXT,detail TEXT NOT NULL)')
    def db(self):
        db=sqlite3.connect(str(self.path),timeout=4,isolation_level=None)
        db.execute("PRAGMA secure_delete=ON")
        db.row_factory=sqlite3.Row
        return db
    def row(self,id):
        with closing(self.db()) as db:return db.execute('SELECT repo,binding,fp,boot,at,state,seq,cancel,candidate,detail,payload IS NOT NULL AS active FROM runs WHERE id=?',(id,)).fetchone()
    def payload(self,id):
        with closing(self.db()) as db:return json.loads(db.execute('SELECT payload FROM runs WHERE id=?',(id,)).fetchone()[0])
    def reserve(self,repo,p,fp):
        b=p['binding'];id=b['jobId']
        with closing(self.db()) as db:
            db.execute('BEGIN IMMEDIATE')
            row=db.execute('SELECT fp,binding,repo,state FROM runs WHERE id=?',(id,)).fetchone()
            if row:
                check(matches_submission(row,repo,b,fp),'identity');return False
            check(not db.execute('SELECT 1 FROM runs WHERE payload IS NOT NULL LIMIT 1').fetchone(),'pending')
            check(db.execute('SELECT COUNT(*) FROM runs').fetchone()[0]<10000,'capacity')
            db.execute('INSERT INTO runs(id,repo,binding,fp,payload,boot,at,state,seq,detail) VALUES(?,?,?,?,?,?,?,?,0,?)',
                       (id,repo,dump(b),fp,dump(p),self.boot(),time.time(),'accepted','{}'))
            db.commit();return True
    def claim(self,id):
        with closing(self.db()) as db:
            cur=db.execute("UPDATE runs SET state='running',seq=1 WHERE id=? AND state='accepted' AND cancel=0 AND boot=? AND at>=? AND candidate IS NULL",(id,self.boot(),time.time()-30))
            return bool(cur.rowcount)
    def candidate(self,id,state,detail=None,system_limit=False):
        check(state in TERMINAL)
        with closing(self.db()) as db:
            check(not system_limit or state in ('environment-failed','timed-out'))
            db.execute('UPDATE runs SET candidate=? WHERE id=? AND payload IS NOT NULL AND (candidate IS NULL OR ?)',(dump([state,detail or {}]),id,system_limit))
    def finish(self,id,row,state,detail):
        with closing(self.db()) as db:
            db.execute('UPDATE runs SET state=?,seq=seq+1,detail=?,payload=NULL,candidate=NULL WHERE id=? AND seq=? AND candidate IS ? AND cancel=? AND payload IS NOT NULL',(state,dump(detail),id,row['seq'],row['candidate'],row['cancel']))
    def drop_source(self,id):
        with closing(self.db()) as db:
            db.execute("UPDATE runs SET payload='{}' WHERE id=? AND payload IS NOT NULL AND candidate IS NOT NULL",(id,))
    def request_stop(self,repo,b):
        id=b['jobId']
        with closing(self.db()) as db:
            db.execute('BEGIN IMMEDIATE')
            row=db.execute('SELECT repo,binding,payload IS NOT NULL AS active FROM runs WHERE id=?',(id,)).fetchone()
            if row:
                check(row['repo']==repo and row['binding']==dump(b),'identity')
                if row['active']:db.execute('UPDATE runs SET cancel=1 WHERE id=?',(id,))
                db.commit();return bool(row['active'])
            check(db.execute('SELECT COUNT(*) FROM runs').fetchone()[0]<10000,'capacity')
            db.execute("INSERT INTO runs(id,repo,binding,fp,boot,at,state,seq,cancel,detail) VALUES(?,?,?,'',?,?,'cancelled',1,1,'{}')",
                       (id,repo,dump(b),self.boot(),time.time()))
            db.commit();return False
    def status(self,repo,b,unit):
        id=b['jobId'];row=self.row(id)
        check(row and row['repo']==repo and row['binding']==dump(b),'identity')
        if row['active']:
            end=None
            if self.boot()!=row['boot']:end=['interrupted',{}]
            elif unit.idle(id):
                if row['candidate']: end=json.loads(row['candidate'])
                elif row['cancel']:end=['cancelled',{}]
                elif row['state']=='running' or time.time()-row['at']>30:end=['interrupted',{}]
            if end:self.finish(id,row,*end)
        r=self.row(id)
        return {'protocol':2,'binding':b,'state':r['state'],'seq':r['seq'],**json.loads(r['detail'])}

def dispatch(p,store,authorize,profile_for,validate,unit):
    check(type(p.get('protocol')) is int and p['protocol']==2)
    action=p.get('action');repo=authorize(p.get('repo'));base={'protocol','repo','action'}
    if action=='test_probe':
        check(set(p)==base|{'presetId','presetVersion'} and preset_ok(p['presetId'],p['presetVersion']))
        prof=profile_for(repo,p['presetId'],p['presetVersion'])
        version=unit.probe()
        check(version==prof['nodeVersion'] and hexval(prof['lockSha256']) and prof['dependencies']=='builtin-only','environment')
        return {'protocol':2,'ready':True,'presetId':p['presetId'],'presetVersion':p['presetVersion'],'nodeVersion':version,
                'lockSha256':prof['lockSha256'],'dependencies':'builtin-only','maxSeconds':600}
    b=p.get('binding');check(binding_ok(b));id=b['jobId']
    if action=='test_submit':
        check(set(p)==base|{'binding','nodeVersion','lockSha256','snapshot'})
        fp=hashlib.sha256(dump(p).encode()).hexdigest()
        row=store.row(id)
        if row:
            check(matches_submission(row,repo,b,fp),'identity')
            return store.status(repo,b,unit)
        prof=profile_for(repo,b['presetId'],b['presetVersion'])
        check(p['nodeVersion']==prof['nodeVersion'] and p['lockSha256']==prof['lockSha256'] and hexval(p['lockSha256']),'environment')
        check(p['snapshot']['head']==b['head'] and p['snapshot']['digest']==b['snapshotDigest'],'snapshot')
        validate(p,prof)
        check(unit.probe()==prof['nodeVersion'],'environment')
        if store.reserve(repo,p,fp):
            unit.start(id) # receipt loss never causes another launch, even after restart
    else:
        check(action in ('test_status','test_cancel') and set(p)==base|{'binding'})
        if action=='test_cancel' and store.request_stop(repo,b):
            unit.stop(id) # scoped to the exact dynamic unit; confirmation still requires an inactive witness
    return store.status(repo,b,unit)
