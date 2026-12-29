#!/usr/bin/env python3
"""Private execution protocol 1; Python 3.9+, Linux + unprivileged bubblewrap, or macOS + Seatbelt (sandbox-exec).

Install/configure explicitly; never installs packages, fetches a repo, reads SSH
keys or calls a model. Worktrees are NOT a sandbox. Any other system fails closed.
"""
import base64
import ctypes
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import signal
import sqlite3
import subprocess
import sys
import tarfile
import threading
import time

PROTOCOL = 1
MAX_BYTES = 32 * 1024 * 1024
MAX_OUTPUT = 65536
LAUNCH_LEASE_SECONDS = 15
ROOT = Path(__file__).resolve().parent
STATE = ROOT / 'state'
CONFIG = ROOT / 'config.json'
MAC = sys.platform == 'darwin'


def dump(value):
    return json.dumps(value, ensure_ascii=False, separators=(',', ':'))


def safe_file(name):
    if not isinstance(name, str) or not name or len(name) > 512 or re.search(r'[\x00-\x1f\\:]', name):
        return False
    if name.startswith('/') or any(p in ('', '.', '..') for p in name.split('/')):
        return False
    for p in name.split('/'):
        if re.match(r'^\.(git|env(?:\..*)?|ssh|aws|gnupg|kube|password-store|codex|claude|eas|openclaw|npmrc|pypirc|netrc|git-credentials|yarnrc(?:\.yml)?)$', p, re.I):
            return False
        if re.match(r'^(node_modules|\.worktrees|keys-vault|id_(?:rsa|dsa|ecdsa|ed25519)|credentials(?:\..*)?|secrets?(?:\..*)?|auth\.json)$', p, re.I):
            return False
        if re.search(r'\.(pem|key|p12|pfx|keystore)$', p, re.I):
            return False
    return True


def checked_config():
    if ROOT.stat().st_uid != os.getuid() or ROOT.stat().st_mode & 0o022:
        raise ValueError('configuration')
    st = CONFIG.stat()
    if st.st_uid != os.getuid() or st.st_mode & 0o077 or CONFIG.is_symlink():
        raise ValueError('configuration')
    cfg = json.loads(CONFIG.read_text())
    repos = cfg.get('repos')
    roots = cfg.get('roots', [])
    if not isinstance(repos, list) or any(not isinstance(p, str) or not p.startswith('/') for p in repos):
        raise ValueError('configuration')
    if not isinstance(roots, list) or any(not isinstance(p, str) or not p.startswith('/') for p in roots):
        raise ValueError('configuration')
    # Legacy: a non-empty exact repo list. Work roots may replace it (repos may then be empty).
    if not repos and not roots:
        raise ValueError('configuration')
    return cfg


def config():
    return {str(Path(p).resolve()) for p in checked_config()['repos']}


REPO_NAME = re.compile(r'[A-Za-z0-9][A-Za-z0-9._-]{0,99}\.git')


def work_roots():
    """Authorized work roots, re-checked at every use; a root failing the ownership/mode/symlink test is ignored."""
    found = set()
    for raw in checked_config().get('roots', []):
        p = Path(raw)
        try:
            st = p.stat()
            if p.is_symlink() or not p.is_dir() or st.st_uid != os.getuid() or st.st_mode & 0o022:
                continue
            found.add(p.resolve())
        except OSError:
            continue
    return found


def root_child(value):
    """Resolved path of a `<name>.git` directly under an authorized root (it may not exist yet), else None."""
    if not isinstance(value, str) or not value.startswith('/') or '\0' in value:
        return None
    resolved = Path(value).resolve()
    if not REPO_NAME.fullmatch(resolved.name) or resolved.parent not in work_roots():
        return None
    return resolved


def is_bare_repo(path):
    return path.is_dir() and (path / 'HEAD').is_file() and (path / 'objects').is_dir()


def authorized_repo(value):
    if not isinstance(value, str) or not value.startswith('/'):
        raise ValueError('policy')
    resolved = str(Path(value).resolve())
    if resolved in config():
        return resolved
    child = root_child(value)
    if child is None or not is_bare_repo(child):
        raise ValueError('policy')
    return str(child)


def ensure_repo(p):
    """Create an empty bare repo under a work root. Never runs project content, hooks or the sandbox."""
    try:
        value = p.get('repo')
        if not isinstance(value, str) or Path(value).is_symlink():
            raise ValueError('policy')
        target = root_child(value)
        if target is None:
            raise ValueError('policy')
        if target.exists() or target.is_symlink():
            if is_bare_repo(target):
                return {'protocol': PROTOCOL, 'ok': True, 'created': False}
            raise ValueError('policy')
        import pwd
        env = {'PATH': '/usr/bin:/bin', 'HOME': pwd.getpwuid(os.getuid()).pw_dir, 'GIT_CONFIG_NOSYSTEM': '1', 'GIT_CONFIG_GLOBAL': '/dev/null'}
        os.mkdir(str(target), 0o700)
        try:
            subprocess.run(['/usr/bin/git', 'init', '--quiet', '--bare', str(target)], env=env, check=True, timeout=20,
                           stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        except Exception:
            shutil.rmtree(str(target), ignore_errors=True)
            raise
        target.chmod(0o700)
        return {'protocol': PROTOCOL, 'ok': True, 'created': True}
    except Exception:
        return {'protocol': PROTOCOL, 'error': 'rejected'}


def os_name():
    try:
        for line in Path('/etc/os-release').read_text().splitlines():
            if line.startswith('PRETTY_NAME='):
                return line.split('=', 1)[1].strip().strip('"\'') or None
    except OSError:
        pass
    if MAC:
        try:
            import plistlib
            return 'macOS ' + plistlib.loads(Path('/System/Library/CoreServices/SystemVersion.plist').read_bytes())['ProductVersion']
        except Exception:
            pass
    return None


def database():
    STATE.mkdir(mode=0o700, exist_ok=True)
    if STATE.is_symlink() or STATE.stat().st_uid != os.getuid() or STATE.stat().st_mode & 0o077:
        raise ValueError('configuration')
    db = sqlite3.connect(str(STATE / 'jobs.sqlite'), timeout=5)
    db.execute('PRAGMA journal_mode=WAL')
    db.execute('CREATE TABLE IF NOT EXISTS jobs (id TEXT PRIMARY KEY, payload TEXT NOT NULL, result TEXT NOT NULL, cancel INTEGER NOT NULL DEFAULT 0, worker INTEGER, worker_start TEXT)')
    # Explicit deployment upgrades must be quiescent. Legacy unclaimed accepts have no valid lease.
    for name, declaration in (('accepted_at', 'REAL NOT NULL DEFAULT 0'), ('accepted_boot', 'TEXT')):
        if name not in {row[1] for row in db.execute('PRAGMA table_info(jobs)')}:
            try:
                db.execute('ALTER TABLE jobs ADD COLUMN ' + name + ' ' + declaration)
            except sqlite3.OperationalError:
                if name not in {row[1] for row in db.execute('PRAGMA table_info(jobs)')}:
                    raise
    return db


def sandbox_args(work, writable, repo=None):
    bwrap = shutil.which('bwrap')
    if sys.platform != 'linux' or os.getuid() == 0 or not bwrap:
        raise ValueError('isolation')
    args = [bwrap, '--unshare-all', '--die-with-parent', '--new-session', '--clearenv']
    # No host /, /home, /run, SSH agent, credential directory or network namespace.
    for folder in ('/usr', '/bin', '/lib', '/lib64'):
        if Path(folder).exists():
            args += ['--ro-bind', folder, folder]
    if Path('/etc/ld.so.cache').exists():
        args += ['--ro-bind', '/etc/ld.so.cache', '/etc/ld.so.cache']
    args += ['--proc', '/proc', '--dev', '/dev', '--tmpfs', '/tmp', '--dir', '/home', '--dir', '/home/runner',
             '--bind' if writable else '--ro-bind', str(work), '/workspace', '--chdir', '/workspace',
             '--setenv', 'HOME', '/home/runner', '--setenv', 'PATH', '/usr/bin:/bin',
             '--setenv', 'LANG', 'C.UTF-8', '--setenv', 'CI', '1']
    # Pre-provisioned project dependencies only, read-only. Never bind the repo, Git metadata or home.
    deps = Path(repo) / 'node_modules' if repo else None
    if deps and deps.is_dir() and not deps.is_symlink():
        args += ['--ro-bind', str(deps), '/workspace/node_modules']
    return args


# ---- macOS: Seatbelt instead of bubblewrap ----
# There is no PID namespace and no bind mount here, so three things differ from Linux: a command sees the real path of its
# workspace (not /workspace), gets its own temp and home folder in a private box, and whatever it leaves running is found by
# its sandbox and killed. The profile starts from "deny everything" and lists what a build or test needs to read.

MAC_SYSTEM = ('/usr/lib', '/usr/bin', '/bin', '/usr/share', '/usr/libexec', '/System/Library', '/System/Volumes/Preboot/Cryptexes',
              '/System/Cryptexes', '/private/var/db/dyld', '/Library/Preferences/Logging', '/private/etc/ssl', '/private/var/select',
              '/private/var/db/xcode_select_link', '/Library/Preferences/com.apple.dt.Xcode.plist')
MAC_CLT = '/Library/Developer/CommandLineTools'
# Homebrew / nodejs.org installs, program files only: their etc and var can hold service settings and databases.
MAC_EXTRA = tuple(root + '/' + name for root in ('/opt/homebrew', '/usr/local')
                  for name in ('bin', 'lib', 'libexec', 'opt', 'Cellar', 'Frameworks', 'include', 'share', 'etc/openssl@3', 'etc/ca-certificates'))
MAC_SYSCTL = ('kern.osversion', 'kern.osrelease', 'kern.ostype', 'kern.version', 'kern.osproductversion', 'kern.hostname', 'kern.argmax',
              'kern.ngroups', 'kern.maxfilesperproc', 'kern.usrstack64', 'kern.osvariant_status', 'kern.secure_kernel', 'kern.bootargs', 'vm.loadavg')
_LIBC = None


def mac_libc():
    global _LIBC
    if _LIBC is None:
        lib = ctypes.CDLL(None, use_errno=True)
        # sandbox_check is variadic (the filter value goes on the stack): only the fixed arguments are declared.
        lib.sandbox_check.argtypes = [ctypes.c_int, ctypes.c_char_p, ctypes.c_int]
        lib.sandbox_check.restype = ctypes.c_int
        lib.proc_listpids.argtypes = [ctypes.c_uint32, ctypes.c_uint32, ctypes.c_void_p, ctypes.c_int]
        lib.proc_pidinfo.argtypes = [ctypes.c_int, ctypes.c_int, ctypes.c_uint64, ctypes.c_void_p, ctypes.c_int]
        lib.sysctlbyname.argtypes = [ctypes.c_char_p, ctypes.c_void_p, ctypes.POINTER(ctypes.c_size_t), ctypes.c_void_p, ctypes.c_size_t]
        _LIBC = lib
    return _LIBC


def mac_mark(name):
    return 'dev.tavo.job.' + name


def mac_box(name):
    # Short on purpose: a unix socket path (temp folder + file name) must stay under 104 bytes.
    return STATE / ('box-' + name[:16])


def mac_developer_dir():
    out = subprocess.run(['/usr/bin/xcode-select', '-p'], capture_output=True, timeout=8, env={'PATH': '/usr/bin:/bin'}).stdout.decode('utf-8').strip()
    if not out.startswith('/') or not Path(out).is_dir():
        raise ValueError('isolation')
    return out


def mac_profile(name, work, box, writable, developer, deps=None):
    def q(path):
        text = str(path)
        if re.search(r'[\x00-\x1f\x7f]', text):
            raise ValueError('isolation')
        return '"' + text.replace('\\', '\\\\').replace('"', '\\"') + '"'
    def each(kind, paths):
        return ' '.join('(' + kind + ' ' + q(p) + ')' for p in paths)
    tools = [developer.split('/Contents/')[0] if '/Contents/' in developer else developer, MAC_CLT]
    extra = [p for p in MAC_EXTRA if Path(p).is_dir()]
    own = [str(work), str(box)] + ([str(deps)] if deps else [])
    readable = list(MAC_SYSTEM) + tools + extra + own
    parents = sorted({str(q_) for p in readable for q_ in Path(p).parents} - {'/'})
    writes = [str(box / 'tmp'), str(box / 'home')] + ([str(work)] if writable else [])
    sockets = each('subpath', writes)
    return '\n'.join([
        '(version 1)', '(deny default)',
        '(allow process-fork)',
        # The mark: only this job's processes may look this name up, which is how mac_marked() recognises them later.
        '(allow mach-lookup (global-name ' + q(mac_mark(name)) + '))',
        '(allow process-exec ' + each('subpath', ['/usr/bin', '/bin', '/usr/libexec'] + tools + extra + own) + ')',
        # Other programs of this account: neither their arguments and environment, nor signals.
        '(deny process-info* (target others))', '(deny sysctl-read (sysctl-name-prefix "kern.proc"))',
        '(allow signal (target same-sandbox))', '(allow process-info* (target same-sandbox))',
        '(allow file-read* ' + each('subpath', readable) + ' ' + each('literal', ['/', '/dev/null', '/dev/zero', '/dev/random', '/dev/urandom', '/dev/dtracehelper']) + ')',
        '(allow file-read* file-write-data (subpath "/dev/fd"))',
        '(allow file-read-metadata ' + each('literal', parents + ['/tmp', '/var', '/etc', '/dev', '/dev/stdin', '/dev/stdout', '/dev/stderr']) + ')',
        '(allow file-write-data file-ioctl ' + each('literal', ['/dev/null', '/dev/zero', '/dev/dtracehelper']) + ')',
        '(allow file-write* ' + each('subpath', writes) + ')',
        # No network at all, loopback included (it is the host's own loopback here). Unix sockets inside the job's folders only.
        '(allow system-socket (socket-domain AF_UNIX))',
        '(allow network-bind network-inbound (local unix-socket ' + sockets + '))',
        '(allow network-outbound (remote unix-socket ' + sockets + '))',
        '(allow sysctl-read (sysctl-name-prefix "hw.") (sysctl-name-prefix "machdep.") ' + each('sysctl-name', MAC_SYSCTL) + ')',
        '(allow ipc-posix-shm-read-data (ipc-posix-name "apple.shm.notification_center"))',
    ])


def mac_sandbox(name, work, writable, repo=None):
    """(argv prefix, Popen options) for one job. mac_cleanup(name) must follow, whatever happens. The new session is part of
    the isolation: macOS lets a sandboxed process read the arguments of other processes in its own session."""
    if not MAC or os.getuid() == 0 or not Path('/usr/bin/sandbox-exec').is_file():
        raise ValueError('isolation')
    work = Path(work).resolve()
    developer = mac_developer_dir()
    box = mac_box(name)
    for folder in (box, box / 'tmp', box / 'home'):
        folder.mkdir(mode=0o700)
    box = box.resolve()
    # Pre-provisioned project dependencies, read-only: a link, because macOS has no bind mounts.
    deps = Path(repo) / 'node_modules' if repo else None
    if deps and deps.is_dir() and not deps.is_symlink():
        deps = deps.resolve()
        os.symlink(str(deps), str(work / 'node_modules'))
    else:
        deps = None
    env = {'HOME': str(box / 'home'), 'TMPDIR': str(box / 'tmp'), 'DEVELOPER_DIR': developer, 'LANG': 'C.UTF-8', 'CI': '1',
           'PATH': ':'.join([developer + '/usr/bin', '/usr/bin', '/bin', '/opt/homebrew/bin', '/usr/local/bin'])}
    return ['/usr/bin/sandbox-exec', '-p', mac_profile(name, work, box, writable, developer, deps)], {'cwd': str(work), 'env': env, 'start_new_session': True}


def mac_marked(name):
    """This account's processes running in that job's sandbox. An unsandboxed process may look up any name, so a second,
    made-up name must be refused as well."""
    lib = mac_libc()
    def may(pid, mark):
        return lib.sandbox_check(pid, b'mach-lookup', 2 | 0x40000000, ctypes.c_char_p(mac_mark(mark).encode())) == 0
    size = lib.proc_listpids(4, os.getuid(), None, 0)
    pids = (ctypes.c_int * (max(size, 0) // 4 + 256))()
    size = lib.proc_listpids(4, os.getuid(), pids, ctypes.sizeof(pids))
    if size <= 0:
        raise ValueError('isolation')
    return [pid for pid in pids[:size // 4] if pid > 0 and pid != os.getpid() and may(pid, name) and not may(pid, '0' * 64)]


def mac_cleanup(name, budget=10):
    """Kill whatever the job left running, then remove its box."""
    deadline = time.monotonic() + budget
    while True:
        left = mac_marked(name)
        if not left:
            break
        if time.monotonic() >= deadline:
            raise ValueError('isolation')
        for pid in left:
            try:
                os.kill(pid, signal.SIGKILL)
            except OSError:
                pass
        time.sleep(0.02)
    shutil.rmtree(str(mac_box(name)), ignore_errors=True)


def mac_probe():
    import secrets
    import socket
    import tempfile
    name = secrets.token_hex(32)
    STATE.mkdir(mode=0o700, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='eas-isolation-') as tmp, socket.create_server(('127.0.0.1', 0)) as server:
        work = Path(tmp).resolve() / 'workspace'
        work.mkdir()
        outside = work.parent / 'forbidden'
        outside.write_text('not-exported')
        script = ('test ! -e "$1" && ! cat "$1" && test ! -e "$2" && ! touch forbidden-write && ! nc -z -G 2 127.0.0.1 "$3" '
                  '&& touch "$TMPDIR/ok" && echo isolated && read -r _')
        proc = None
        try:
            args, options = mac_sandbox(name, work, False)
            proc = subprocess.Popen(args + ['/bin/sh', '-c', script, 'probe', str(outside), str(CONFIG), str(server.getsockname()[1])],
                                    stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, **options)
            timer = threading.Timer(8, proc.kill)
            timer.start()
            try:
                said = proc.stdout.readline()
                # Finding leftovers by their sandbox is part of the isolation: it has to work on this very system.
                found = proc.pid in mac_marked(name)
            finally:
                timer.cancel()
            if said != b'isolated\n' or not found or (work / 'forbidden-write').exists():
                raise ValueError('isolation')
        finally:
            mac_cleanup(name)
            if proc:
                proc.wait(timeout=5)
                proc.stdin.close()
                proc.stdout.close()


def isolation_probe():
    import tempfile
    if MAC and process_start(os.getpid()) is not None:
        return mac_probe()
    if sys.platform != 'linux' or process_start(os.getpid()) is None:
        raise ValueError('isolation')
    with tempfile.TemporaryDirectory(prefix='eas-isolation-') as tmp:
        work = Path(tmp) / 'workspace'
        work.mkdir()
        outside = Path(tmp) / 'forbidden'
        outside.write_text('not-exported')
        args = sandbox_args(work, False)
        script = 'test ! -e "$1" && test ! -e /home/runner/.ssh && ! touch /workspace/forbidden-write && printf isolated'
        proc = subprocess.run(args + ['/bin/sh', '-c', script, 'probe', str(outside)], capture_output=True, timeout=8)
        if proc.returncode != 0 or proc.stdout != b'isolated' or (work / 'forbidden-write').exists():
            raise ValueError('isolation')


def manifest_digest(files):
    return hashlib.sha256(dump([[f['path'], f['sha256'], f['mode']] for f in files]).encode()).hexdigest()


def validate_payload(p):
    if p.get('protocol') != PROTOCOL or not isinstance(p.get('binding'), dict):
        raise ValueError('protocol')
    b = p['binding']
    for key in ('sessionId', 'conversationId', 'generation', 'turnId', 'toolCallId', 'jobId', 'nodeId'):
        if not isinstance(b.get(key), str) or not re.fullmatch(r'[\w:.-]{1,180}', b[key]):
            raise ValueError('protocol')
    if not re.fullmatch(r'[a-f0-9]{64}', b['jobId']):
        raise ValueError('protocol')
    if not isinstance(b.get('policyRevision'), int) or b['policyRevision'] < 1:
        raise ValueError('protocol')
    if not isinstance(p.get('command'), str) or not p['command'].strip() or len(p['command']) > 16384 or '\0' in p['command']:
        raise ValueError('protocol')
    if type(p.get('seconds')) != int or not 1 <= p['seconds'] <= 120 or type(p.get('writable')) != bool:
        raise ValueError('protocol')
    authorized_repo(p.get('repo'))
    validate_manifest(p)


def validate_manifest(p):
    b = p['binding']
    snap = p.get('snapshot', {})
    files = snap.get('files')
    if not re.fullmatch('[a-f0-9]{40,64}', snap.get('head', '')) or not isinstance(files, list) or len(files) > 8000:
        raise ValueError('snapshot')
    names = []
    total = 0
    for f in files:
        if not isinstance(f, dict) or not safe_file(f.get('path')) or f.get('mode') not in (0o644, 0o755) or not re.fullmatch('[a-f0-9]{64}', f.get('sha256', '')):
            raise ValueError('snapshot')
        names.append(f['path'])
        if 'content' in f:
            data = base64.b64decode(f['content'], validate=True)
            total += len(data)
            if total > MAX_BYTES or hashlib.sha256(data).hexdigest() != f['sha256']:
                raise ValueError('snapshot')
    if names != sorted(set(names), key=lambda s: s.encode('utf-8')) or manifest_digest(files) != snap.get('digest') or snap['digest'] != b.get('snapshotDigest'):
        raise ValueError('snapshot')


def approved_test_profile(repo, ident, version):
    if not isinstance(ident, str) or not re.fullmatch(r'[a-z][a-z0-9-]{0,63}', ident):
        raise ValueError('test-profile')
    profile = checked_config().get('testProfiles', {}).get(repo, {}).get(ident)
    if not isinstance(profile, dict) or profile.get('id') != ident or type(profile.get('version')) != int or profile['version'] < 1 or type(version) != int or profile['version'] != version:
        raise ValueError('test-profile')
    names = profile.get('files')
    if not isinstance(names, list) or not 1 <= len(names) <= 128 or any(not safe_file(n) or not re.fullmatch(r'[A-Za-z0-9_][A-Za-z0-9_./-]*', n) for n in names) or len(set(names)) != len(names):
        raise ValueError('test-profile')
    entry, lock = profile.get('entry'), profile.get('lockFile')
    if entry not in names or lock not in names or entry == lock or not re.search(r'\.(mjs|cjs|js|ts)$', entry):
        raise ValueError('test-profile')
    return profile


def validate_test_scope(p, profile, runtime_version):
    names = profile['files']
    lock = profile['lockFile']
    validate_manifest(p)
    files = p['snapshot']['files']
    if {f['path'] for f in files} != set(names):
        raise ValueError('test-profile')
    if (not isinstance(runtime_version, str) or not re.fullmatch(r'v[0-9]+\.[0-9]+\.[0-9]+', runtime_version)
            or runtime_version != profile.get('nodeVersion') or runtime_version != p.get('nodeVersion')
            or profile.get('dependencies') != 'builtin-only'
            or next(f['sha256'] for f in files if f['path'] == lock) != profile.get('lockSha256')
            or p.get('lockSha256') != profile['lockSha256']):
        raise ValueError('test-environment')


def prepare_test_workspace(p, work, runtime_version):
    repo = authorized_repo(p.get('repo'))
    profile = approved_test_profile(repo, p.get('presetId'), p.get('presetVersion'))
    validate_test_scope(p, profile, runtime_version)
    files = p['snapshot']['files']
    entry = profile['entry']
    # Literal, exact paths; unlike v1, never walk a multi-GiB archive to find three blobs.
    git = ['/usr/bin/git', '--no-pager', '--literal-pathspecs', '-C', repo]
    env = {'PATH':'/usr/bin:/bin', 'GIT_CONFIG_NOSYSTEM':'1', 'GIT_CONFIG_GLOBAL':'/dev/null',
           'GIT_NO_REPLACE_OBJECTS':'1','GIT_NO_LAZY_FETCH':'1','GIT_TERMINAL_PROMPT':'0'}
    def read_git(args):
        return subprocess.check_output(git + args, env=env, stderr=subprocess.DEVNULL, timeout=10)
    head = p['snapshot']['head']
    if read_git(['cat-file', '-t', head]).strip() != b'commit':
        raise ValueError('snapshot')
    total = 0
    for f in files:
        name = f['path']
        if 'content' in f:
            data = base64.b64decode(f['content'], validate=True)
        else:
            tree = read_git(['ls-tree', '-z', head, '--', name])
            row, sep, tail = tree.partition(b'\0')
            header, _, filename = row.partition(b'\t')
            fields = header.split()
            if not sep or tail or filename != name.encode() or len(fields) != 3 or fields[0] not in (b'100644', b'100755') or fields[1] != b'blob':
                raise ValueError('snapshot')
            oid = fields[2].decode('ascii')
            size = int(read_git(['cat-file','-s',oid]))
            if size < 0 or total + size > MAX_BYTES:
                raise ValueError('snapshot')
            data = read_git(['cat-file','blob',oid])
            if len(data) != size:
                raise ValueError('snapshot')
        total += len(data)
        if total > MAX_BYTES or hashlib.sha256(data).hexdigest() != f['sha256']:
            raise ValueError('snapshot')
        target = work / name
        target.parent.mkdir(parents=True, exist_ok=True)
        with target.open('xb') as dest:
            dest.write(data)
        target.chmod(f['mode'])
    return entry


def prepare_workspace(p, work):
    snap = p['snapshot']
    # Git archive cannot invoke repository hooks, checkout filters or fetch a network.
    proc = subprocess.Popen(['/usr/bin/git', '--no-pager', '-C', authorized_repo(p['repo']), 'archive', '--format=tar', snap['head']],
                            stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, env={'PATH': '/usr/bin:/bin', 'GIT_CONFIG_NOSYSTEM': '1'})
    wanted = {f['path']: f for f in snap['files']}
    total = 0
    try:
        with tarfile.open(fileobj=proc.stdout, mode='r|') as archive:
            for entry in archive:
                if entry.name not in wanted or 'content' in wanted[entry.name]:
                    continue
                if not entry.isfile() or not safe_file(entry.name):
                    raise ValueError('snapshot')
                total += entry.size
                if total > MAX_BYTES:
                    raise ValueError('snapshot')
                target = work / entry.name
                target.parent.mkdir(parents=True, exist_ok=True)
                with archive.extractfile(entry) as source, target.open('wb') as dest:
                    shutil.copyfileobj(source, dest)
        if proc.wait(timeout=5) != 0:
            raise ValueError('snapshot')
    finally:
        if proc.poll() is None:
            proc.kill()
            proc.wait()
        proc.stdout.close()
    total = 0
    for f in snap['files']:
        target = work / f['path']
        if 'content' in f:
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(base64.b64decode(f['content'], validate=True))
        if not target.is_file() or target.is_symlink():
            raise ValueError('snapshot')
        data = target.read_bytes()
        total += len(data)
        if total > MAX_BYTES or hashlib.sha256(data).hexdigest() != f['sha256']:
            raise ValueError('snapshot')
        target.chmod(f['mode'])


def stored_result(db, job_id):
    while True:
        row = db.execute('SELECT result,worker,worker_start,cancel,accepted_at,accepted_boot FROM jobs WHERE id=?', (job_id,)).fetchone()
        if not row:
            return {'protocol': PROTOCOL, 'absent': True}
        result = json.loads(row[0])
        transition = False
        if result['state'] == 'accepted' and row[1] is None:
            age = time.time() - row[4]
            if row[3]:
                result.update(state='cancelled', seq=2)
                transition = True
            elif row[5] != boot_id() or age > LAUNCH_LEASE_SECONDS or age < -LAUNCH_LEASE_SECONDS:
                result.update(state='failed', seq=2, stderr='runner-start-unconfirmed')
                transition = True
        elif result['state'] == 'running' and row[1] and process_start(row[1]) != row[2]:
            if MAC:  # Linux kills the sandbox with its worker; here the next caller does.
                mac_cleanup(job_id)
            result.update(state='failed', seq=2, stderr='runner-interrupted')
            transition = True
        if not transition:
            return result
        # Worker claim/completion may race this query. Never overwrite a newer/terminal witness.
        with db:
            changed = db.execute('UPDATE jobs SET result=? WHERE id=? AND result=?', (dump(result), job_id, row[0])).rowcount
        if changed == 1:
            return result


def boot_id():
    if MAC:
        text, size = ctypes.create_string_buffer(64), ctypes.c_size_t(64)
        return text.value.decode() or None if mac_libc().sysctlbyname(b'kern.bootsessionuuid', text, ctypes.byref(size), None, 0) == 0 else None
    try:
        return Path('/proc/sys/kernel/random/boot_id').read_text().strip()
    except OSError:
        return None


def process_start(pid):
    if MAC:
        # struct proc_bsdinfo: 136 bytes, start time (seconds, microseconds) in the last two u64. Only this account's processes answer.
        try:
            info = (ctypes.c_uint64 * 17)()
            return '{}.{:06d}'.format(info[15], info[16]) if mac_libc().proc_pidinfo(int(pid), 3, 0, info, 136) == 136 else None
        except Exception:
            return None
    try:
        # proc field 22; comm can contain spaces and parentheses.
        return Path('/proc/{}/stat'.format(pid)).read_text().rsplit(')', 1)[1].split()[19]
    except Exception:
        return None


def worker(job_id):
    db = database()
    if stored_result(db, job_id).get('state') != 'accepted':
        db.close()
        return
    row = db.execute('SELECT payload,result FROM jobs WHERE id=?', (job_id,)).fetchone()
    if not row:
        db.close()
        return
    p = json.loads(row[0])
    result = json.loads(row[1])
    if result['state'] != 'accepted':
        db.close()
        return
    result.update(state='running', seq=1)
    claimed = db.execute('UPDATE jobs SET result=?,worker=?,worker_start=? WHERE id=? AND worker IS NULL AND result=? AND accepted_at>=? AND accepted_at<=?',
                         (dump(result), os.getpid(), process_start(os.getpid()), job_id, row[1], time.time() - LAUNCH_LEASE_SECONDS, time.time() + LAUNCH_LEASE_SECONDS)).rowcount
    if claimed != 1:
        db.rollback()
        stored_result(db, job_id)
        db.close()
        return
    db.commit()
    work = STATE / ('work-' + job_id)
    proc = None
    try:
        def deadline_signal(_signum, _frame):
            raise TimeoutError('deadline')
        signal.signal(signal.SIGALRM, deadline_signal)
        signal.alarm(p['seconds'] + 60)
        work.mkdir(mode=0o700)
        prepare_workspace(p, work)
        if db.execute('SELECT cancel FROM jobs WHERE id=?', (job_id,)).fetchone()[0]:
            result['state'] = 'cancelled'
        else:
            args, options = mac_sandbox(job_id, work, p['writable'], authorized_repo(p['repo'])) if MAC \
                else (sandbox_args(work, p['writable'], authorized_repo(p['repo'])), {'start_new_session': True})
            proc = subprocess.Popen(args + ['/bin/sh', '-c', p['command']],
                                    stdout=subprocess.PIPE, stderr=subprocess.PIPE, **options)
            outputs = [bytearray(), bytearray()]
            def drain(stream, slot):
                while True:
                    chunk = stream.read(4096)
                    if not chunk:
                        break
                    remaining = MAX_OUTPUT - len(outputs[slot])
                    outputs[slot].extend(chunk[:max(remaining, 0)])
                    if len(chunk) > remaining:
                        result['truncated'] = True
            threads = [threading.Thread(target=drain, args=(proc.stdout, 0)), threading.Thread(target=drain, args=(proc.stderr, 1))]
            for t in threads:
                t.start()
            deadline = time.monotonic() + p['seconds']
            while proc.poll() is None:
                cancelled = db.execute('SELECT cancel FROM jobs WHERE id=?', (job_id,)).fetchone()[0]
                if cancelled or time.monotonic() >= deadline:
                    os.killpg(proc.pid, signal.SIGTERM)
                    try:
                        proc.wait(timeout=2)
                    except subprocess.TimeoutExpired:
                        os.killpg(proc.pid, signal.SIGKILL)
                        proc.wait()
                    result['state'] = 'cancelled' if cancelled else 'failed'
                    break
                time.sleep(0.1)
            if MAC:  # On Linux the namespace ends with the command; here background leftovers still hold the output pipes.
                mac_cleanup(job_id)
            for t in threads:
                t.join(timeout=3)
            result.update(exitCode=proc.returncode, stdout=outputs[0].decode('utf-8', errors='replace'), stderr=outputs[1].decode('utf-8', errors='replace'))
            if result['state'] == 'running':
                result['state'] = 'completed' if proc.returncode == 0 else 'failed'
    except Exception:
        # Fixed category only: never send internal paths, Python errors or config contents.
        result.update(state='failed', stderr='runner-preparation-or-isolation-failed')
    finally:
        signal.alarm(0)
        if proc and proc.poll() is None:
            os.killpg(proc.pid, signal.SIGKILL)
            proc.wait()
        if MAC:
            try:
                mac_cleanup(job_id)
            except Exception:
                result.update(state='failed', stderr='runner-preparation-or-isolation-failed')
        result['seq'] = 2
        db.execute('UPDATE jobs SET result=? WHERE id=?', (dump(result), job_id))
        db.commit()
        shutil.rmtree(work, ignore_errors=True)
        db.close()


def launch_worker(job_id):
    subprocess.Popen([sys.executable, str(Path(__file__).resolve()), 'worker', job_id], stdin=subprocess.DEVNULL,
                     stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True, close_fds=True)


def test_lane():
    # Optional companion modules. Loading by absolute sibling paths also works with
    # python -I in systemd. A single-file v1 installation stays fully functional.
    import importlib.util
    def load(name):
        spec = importlib.util.spec_from_file_location(name, ROOT / (name+'.py'))
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        return module
    ctrl, sup = load('test_control'), load('test_supervisor')
    for d in (STATE, STATE/'tests-v2'):
        d.mkdir(mode=0o700,exist_ok=True)
        if d.is_symlink() or d.stat().st_uid!=os.getuid() or d.stat().st_mode & 0o077:
            raise ValueError('configuration')
    private = STATE/'tests-v2'
    return ctrl,sup,ctrl.Store(private/'runs.sqlite',sup.boot),private


def test_rpc(p):
    try:
        recover = p.get('action') in ('test_status','test_cancel')
        cfg = checked_config()
        enabled = cfg.get('manualCloudTests') is True
        if not enabled and (not recover or not (STATE/'tests-v2'/'runs.sqlite').is_file()):
            return {'protocol':2,'error':'unsupported'}
        ctrl,sup,store,private=test_lane()
        unit=sup.Units(private)
        if 'manualTestControl' in cfg:
            if not isinstance(cfg['manualTestControl'],dict):raise ValueError('configuration')
            unit=sup.Units(private,cfg['manualTestControl'])
            if p.get('action')=='test_submit' and p.get('binding',{}).get('jobId') not in unit.exact:raise ValueError('policy')
        return ctrl.dispatch(p,store,authorized_repo,approved_test_profile,
                             lambda body,prof: validate_test_scope(body,prof,body['nodeVersion']),unit)
    except (ImportError, FileNotFoundError):
        return {'protocol':2,'error':'unsupported'}
    except ValueError as e:
        code=str(e)
        return {'protocol':2,'error':code if code in ('identity','environment','pending','capacity','snapshot','test-profile','test-environment','policy','protocol') else 'configuration'}
    except Exception:
        return {'protocol':2,'error':'unknown'}


_TASKS = None


class _Runner:
    """A live view of this module's globals, handed to runner_tasks (works however this file was loaded)."""
    def __getattr__(self, name):
        try:
            return globals()[name]
        except KeyError:
            raise AttributeError(name)


def tasks_module():
    """Optional sibling runner_tasks.py (remote AI subtasks). Loaded only if it is a regular file owned by this
    account and not writable by group/others; otherwise None and an older single-file install keeps working."""
    global _TASKS
    if _TASKS is None:
        import importlib.util
        import stat as stat_
        path = ROOT / 'runner_tasks.py'
        try:
            st = os.lstat(str(path))
        except OSError:
            return None
        if not stat_.S_ISREG(st.st_mode) or st.st_uid != os.getuid() or st.st_mode & 0o022:
            return None
        spec = importlib.util.spec_from_file_location('runner_tasks', str(path))
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        _TASKS = module
    return _TASKS


def task_hello():
    try:
        tasks = tasks_module()
        return tasks.hello_fields() if tasks else {}
    except Exception:
        return {}


def rpc(p):
    if type(p.get('protocol')) is int and p['protocol']==2:
        return test_rpc(p)
    if p.get('protocol') != PROTOCOL:
        raise ValueError('protocol')
    action = p.get('action')
    if action == 'hello':
        # 机器级检查可以不带 repo（不碰任何仓库）；带了就照旧必须是授权过的。
        if 'repo' in p:
            authorized_repo(p.get('repo'))
        try:
            isolation_probe()
            reply = {'protocol': PROTOCOL, 'ready': True, 'isolation': 'seatbelt' if MAC else 'bubblewrap', 'maxSeconds': 120, 'os': os_name()}
        except Exception:
            reply = {'protocol': PROTOCOL, 'ready': False, 'reason': 'isolation', 'os': os_name()}
        # Remote AI subtasks are a separate lane (not the sandbox): reported alongside, never part of `ready`.
        reply.update(task_hello())
        return reply
    if action == 'ensure_repo':
        return ensure_repo(p)
    if isinstance(action, str) and action.startswith('task_'):
        tasks = tasks_module()
        if tasks is None:
            raise ValueError('protocol')
        return tasks.rpc(_Runner(), p)
    db = database()
    try:
        if action == 'submit':
            validate_payload(p)
            isolation_probe()
            job_id = p['binding']['jobId']
            payload = dump(p)
            result = {'protocol': PROTOCOL, 'binding': p['binding'], 'state': 'accepted', 'seq': 0, 'stdout': '', 'stderr': '', 'truncated': False}
            with db:
                inserted = db.execute('INSERT OR IGNORE INTO jobs(id,payload,result,accepted_at,accepted_boot) VALUES(?,?,?,?,?)',
                                      (job_id, payload, dump(result), time.time(), boot_id())).rowcount == 1
                row = db.execute('SELECT payload FROM jobs WHERE id=?', (job_id,)).fetchone()
                if row[0] != payload:
                    raise ValueError('binding-conflict')
            # Only the first insert launches; expired/crashed startup is reconciled, never resubmitted.
            if inserted:
                launch_worker(job_id)
            return stored_result(db, job_id)
        if action in ('status', 'cancel'):
            job_id = p.get('jobId', '')
            if not isinstance(job_id, str) or not re.fullmatch(r'[a-f0-9]{64}', job_id):
                raise ValueError('protocol')
            if action == 'cancel':
                with db:
                    db.execute('UPDATE jobs SET cancel=1 WHERE id=?', (job_id,))
            return stored_result(db, job_id)
        raise ValueError('protocol')
    finally:
        db.close()


if __name__ == '__main__':
    os.umask(0o077)
    if len(sys.argv) == 3 and sys.argv[1] == 'worker' and re.fullmatch(r'[a-f0-9]{64}', sys.argv[2]):
        worker(sys.argv[2])
    elif len(sys.argv) == 3 and sys.argv[1] == 'task-worker' and re.fullmatch(r'[a-f0-9]{32}', sys.argv[2]):
        if tasks_module() is None:
            sys.exit(2)
        tasks_module().worker(_Runner(), sys.argv[2])
    elif len(sys.argv)==3 and sys.argv[1] in ('test-worker','test-settle'):
        _,sup,store,private=test_lane()
        if sys.argv[1]=='test-worker':
            if checked_config().get('manualCloudTests') is not True: sys.exit(2)
            sup.worker(sys.argv[2],store,private,prepare_test_workspace)
        else:sup.settled(sys.argv[2],store)
    elif len(sys.argv) == 2 and sys.argv[1] == 'rpc':
        try:
            raw = sys.stdin.buffer.read(50 * 1024 * 1024 + 1)
            if len(raw) > 50 * 1024 * 1024:
                raise ValueError('protocol')
            print(dump(rpc(json.loads(raw))))
        except Exception:
            print(dump({'protocol': PROTOCOL, 'error': 'rejected'}))
    else:
        sys.exit(2)
