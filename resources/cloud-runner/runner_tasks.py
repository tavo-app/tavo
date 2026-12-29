"""Remote AI subtasks: protocol 1 `task_*` actions, loaded by runner.py from its own directory.

A logged-in Claude Code / Codex CLI runs as the runner account, OUTSIDE the bubblewrap sandbox, in its own git
worktree (state/tasks/<id>/tree) of an authorized repo, on its own new branch. The isolated command channel
(submit/status/cancel, sandbox_args, 120 s cap) is a different path and is not used or changed here.

Detection is read-only: the account's login shell (pw_shell -l) only prints its PATH, a few known per-user install
dirs (~/.local/bin, nvm) and, if a CLI is still missing, `npm config get prefix` are searched for the executable
(nothing is run to find it), and stat() on credential files (their contents are never opened). The task's CLI is
launched from that same resolved path. Nothing here logs in, opens a browser or calls a model except the task's own CLI.
Every post-run git command on a task tree names the repository explicitly (GIT_DIR = its worktree admin dir found in
the runner's bare repo, GIT_WORK_TREE = the tree) and never discovers it through the tree's `.git` file, which the CLI
can rewrite.
`R` is runner.py itself (a live view of its globals): authorized_repo, database, process_start, STATE...
"""
import glob
import json
import os
from pathlib import Path
import pwd
import re
import shutil
import signal
import subprocess
import sys
import threading
import time

MINUTE = 60  # seconds per task minute. Stored per task at start; tests shrink it in-process only.
MAX_RUNNING = 2
MIN_MINUTES, MAX_MINUTES = 5, 240
MAX_LOG = 20 * 1024 * 1024
MAX_LOG_READ = 256 * 1024
MAX_LINE = 4 * 1024 * 1024
MAX_SUMMARY = 8000
MAX_FILES = 2000
TAIL_LINES = 20
TAIL_LINE_MAX = 8192
PROMPT_MAX = 32768
TITLE_MAX = 80
KILL_GRACE = 2
SHELL = None  # None = the account's login shell (pw_shell -l): where its CLIs are installed. Tests pin a plain shell.
SH_FALLBACK = ('/bin/sh', '-l')
PATH_MARK = '__tavo_path__'
GIT = '/usr/bin/git'
CLIS = ('claude', 'codex')
# sshd on macOS starts a session with the system PATH only, without Homebrew.
EXTRA_DIRS = ('/opt/homebrew/bin', '/usr/local/bin') if sys.platform == 'darwin' else ()
CREDENTIALS = {'claude': ('.claude', '.credentials.json'), 'codex': ('.codex', 'auth.json')}
TERMINAL = ('completed', 'failed', 'cancelled')
TASK_ID = re.compile(r'[a-f0-9]{32}')
BASE = re.compile(r'[a-f0-9]{40}|[a-f0-9]{64}')
BRANCH = re.compile(r'tavo/[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?')
TRUNCATED = b'\n[tavo: log truncated at 20 MiB]\n'


# ---- environment ----

def now_ms():
    return int(time.time() * 1000)


def home():
    value = os.environ.get('HOME')
    if value and value.startswith('/'):
        return value
    import pwd
    return pwd.getpwuid(os.getuid()).pw_dir


def child_env():
    """The CLI's environment: the account's identity and locale only; its login shell sets up PATH itself."""
    env = {k: os.environ[k] for k in ('USER', 'LOGNAME', 'LANG', 'LC_ALL', 'LC_CTYPE', 'TZ', 'PATH', 'SHELL') if k in os.environ}
    env.setdefault('PATH', '/usr/local/bin:/usr/bin:/bin')
    env.update(HOME=home(), TERM='dumb', NO_COLOR='1')
    return env


def git(args, where, check=True, timeout=120, env_extra=None):
    """Runner's own git: no system/global config, no hooks, no fsmonitor, no auto-gc, no prompts."""
    env = {'PATH': '/usr/bin:/bin', 'HOME': home(), 'GIT_CONFIG_NOSYSTEM': '1', 'GIT_CONFIG_GLOBAL': '/dev/null',
           'GIT_TERMINAL_PROMPT': '0', 'LANG': 'C'}
    if env_extra:
        env.update(env_extra)
    cmd = [GIT, '--no-pager', '-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', '-c', 'gc.auto=0',
           '-C', str(where)] + args
    return subprocess.run(cmd, env=env, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                          timeout=timeout, check=check)


def worktree_admin(repo, tree):
    """The task tree's admin dir inside the runner's repo (<common>/worktrees/<name>), found from the repo side: its
    `gitdir` file names this tree. Never read from the tree, whose `.git` file the CLI can rewrite."""
    common = git(['rev-parse', '--absolute-git-dir'], repo).stdout.decode('utf-8', 'surrogateescape').strip()
    want = {os.path.normpath(os.path.join(str(tree), '.git')), os.path.normpath(os.path.join(os.path.realpath(str(tree)), '.git'))}
    base = os.path.join(common, 'worktrees')
    try:
        names = sorted(os.listdir(base))
    except OSError:
        names = []
    for name in names:
        admin = os.path.join(base, name)
        try:
            with open(os.path.join(admin, 'gitdir'), 'rb') as f:
                target = f.read().decode('utf-8', 'surrogateescape').strip()
        except OSError:
            continue
        if os.path.normpath(target) in want:
            return admin
    raise ValueError('worktree')


def tree_git(admin, tree, args, check=True, timeout=120):
    """Git on a task tree with the repository pinned by the runner (GIT_DIR / GIT_WORK_TREE): a rewritten `.git` file
    in the tree can't redirect it to a crafted gitdir (whose config could define filters / fsmonitor / hooks)."""
    return git(args, tree, check=check, timeout=timeout, env_extra={'GIT_DIR': admin, 'GIT_WORK_TREE': str(tree)})


def login_shell():
    """The account's login shell from the password database, run as a login shell; /bin/sh -l if it is missing."""
    if SHELL is not None:
        return tuple(SHELL)
    try:
        shell = pwd.getpwuid(os.getuid()).pw_shell or ''
    except KeyError:
        shell = ''
    if shell.startswith('/') and os.path.isfile(shell) and os.access(shell, os.X_OK):
        return (shell, '-l')
    return SH_FALLBACK


POSIX_SHELLS = ('sh', 'bash', 'zsh', 'dash', 'ksh', 'mksh', 'ash', 'yash')


def launch_shell():
    """The login shell the CLI is exec'd through: the account's own if it speaks `exec "$0" "$@"` (sh family),
    otherwise /bin/sh -l (e.g. fish / csh)."""
    shell = login_shell()
    if SHELL is None and os.path.basename(shell[0]) not in POSIX_SHELLS:
        return SH_FALLBACK
    return shell


CLI_EXEC = 'PATH="$TAVO_CLI_PATH:$PATH"; export PATH; unset TAVO_CLI_PATH; exec "$0" "$@"'


def cli_path_value(exe, dirs):
    """The dirs re-applied in front of the profile's PATH: the CLI's own dir first, then the resolved search dirs.
    Absolute paths without ':' only (a ':' would split one dir into two PATH entries)."""
    out = []
    for d in [os.path.dirname(exe)] + list(dirs):
        if d.startswith('/') and ':' not in d and d not in out:
            out.append(d)
    return ':'.join(out)


def login_path():
    """The PATH the account's login shell sets up. The shell only prints it (marked, so profile chatter is ignored)."""
    try:
        out = subprocess.run(list(login_shell()) + ['-c', 'printf "\\n%s%s\\n" "' + PATH_MARK + '" "$PATH"'], env=child_env(),
                             cwd=home(), stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=8).stdout
    except Exception:
        return []
    for line in reversed(out.decode('utf-8', 'replace').splitlines()):
        if line.startswith(PATH_MARK):
            return line[len(PATH_MARK):].split(':')
    return []


def known_dirs():
    """Per-user install dirs a login profile may not put on PATH (dash -l reads only ~/.profile; nvm lives in rc files)."""
    h = home()
    def version(path):
        return [int(n) for n in re.findall(r'\d+', os.path.basename(os.path.dirname(path)))]
    nvm = sorted(glob.glob(os.path.join(glob.escape(h), '.nvm', 'versions', 'node', '*', 'bin')), key=version, reverse=True)
    return [os.path.join(h, '.local', 'bin')] + nvm + list(EXTRA_DIRS)


def npm_prefix_bin(dirs):
    """<npm global prefix>/bin via `npm config get prefix` (reads npm's config only; no install, no update check)."""
    npm = shutil.which('npm', path=os.pathsep.join(dirs))
    if not npm:
        return None
    env = dict(child_env(), PATH=os.pathsep.join(dirs), NPM_CONFIG_UPDATE_NOTIFIER='false', NO_UPDATE_NOTIFIER='1')
    try:
        out = subprocess.run([npm, 'config', 'get', 'prefix'], env=env, cwd=home(), stdin=subprocess.DEVNULL,
                             stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=8).stdout
    except Exception:
        return None
    lines = [line.strip() for line in out.decode('utf-8', 'replace').splitlines() if line.strip()]
    return os.path.join(lines[-1], 'bin') if lines and lines[-1].startswith('/') else None


def resolve(names):
    """({cli: absolute path or None}, search dirs). Finding a CLI never runs it; the same dirs become its PATH at launch
    (an nvm-installed CLI is a `#!/usr/bin/env node` script that needs its own bin dir on PATH)."""
    dirs = []
    for d in login_path() + os.environ.get('PATH', '').split(':') + known_dirs():
        if d.startswith('/') and d not in dirs:
            dirs.append(d)
    found = {n: shutil.which(n, path=os.pathsep.join(dirs)) for n in names}
    if any(v is None for v in found.values()):
        extra = npm_prefix_bin(dirs)
        if extra and extra not in dirs:
            dirs.append(extra)
            for n in names:
                if found[n] is None:
                    found[n] = shutil.which(n, path=extra)
    return found, dirs


def cli_path(name):
    return resolve((name,))[0][name]


def installed_clis():
    try:
        found, _ = resolve(CLIS)
    except Exception:
        return set()
    return {n for n, path in found.items() if path}


def signed_in(cli):
    # stat() only: whether the credential file is there, never what is in it.
    return os.path.exists(os.path.join(home(), *CREDENTIALS[cli]))


def clis():
    found = installed_clis()
    return [{'id': c, 'installed': c in found, 'signedIn': signed_in(c)} for c in CLIS]


def hello_fields():
    return {'tasks': 1, 'clis': clis()}


def cli_args(p):
    prompt = p['prompt']
    if p['cli'] == 'claude':
        tier = ['--permission-mode', 'acceptEdits', '--disallowedTools', 'Bash'] if p['permission'] == 'worktree' \
            else ['--dangerously-skip-permissions']
        return ['-p', '--output-format', 'stream-json', '--verbose'] + tier + ['--', prompt]
    tier = ['--sandbox', 'workspace-write'] if p['permission'] == 'worktree' else ['--sandbox', 'danger-full-access']
    return ['exec', '--json'] + tier + ['--', prompt]


# ---- store ----

COLUMNS = ('id', 'payload', 'state', 'pid', 'pid_start', 'started_at', 'ended_at', 'result', 'cancel', 'cli_pid',
           'limit_seconds', 'created', 'cli_pid_start')


def tasks_db(R):
    db = R.database()
    db.execute('CREATE TABLE IF NOT EXISTS tasks (id TEXT PRIMARY KEY, payload TEXT NOT NULL, state TEXT NOT NULL, '
               'pid INTEGER, pid_start TEXT, started_at INTEGER NOT NULL, ended_at INTEGER, result TEXT, '
               'cancel INTEGER NOT NULL DEFAULT 0, cli_pid INTEGER, limit_seconds REAL NOT NULL, created INTEGER NOT NULL DEFAULT 0, '
               'cli_pid_start TEXT)')
    if 'cli_pid_start' not in {r[1] for r in db.execute('PRAGMA table_info(tasks)')}:
        db.execute('ALTER TABLE tasks ADD COLUMN cli_pid_start TEXT')
    db.commit()
    return db


def fetch(db, task_id):
    row = db.execute('SELECT ' + ','.join(COLUMNS) + ' FROM tasks WHERE id=?', (task_id,)).fetchone()
    return dict(zip(COLUMNS, row)) if row else None


def private_dir(path):
    path.mkdir(mode=0o700, exist_ok=True)
    st = os.lstat(str(path))
    if path.is_symlink() or st.st_uid != os.getuid() or st.st_mode & 0o077:
        raise ValueError('configuration')
    return path


def task_dir(R, task_id):
    return R.STATE / 'tasks' / task_id


def empty_result(error=None, exit_code=None):
    result = {'summary': '', 'changedFiles': [], 'diffStat': {'files': 0, 'insertions': 0, 'deletions': 0}, 'exitCode': exit_code}
    if error:
        result['error'] = error
    return result


def alive(R, pid, start):
    if not pid:
        return False
    current = R.process_start(pid)
    if start is not None:
        return current == start
    try:  # recorded without a start time: existence only
        os.kill(pid, 0)
        return True
    except OSError:
        return False


def stop_cli(R, row):
    """SIGKILL the task's CLI process group, but only while cli_pid is still that same CLI process (never a reused pid).
    The CLI runs in its own session, so a worker that died (SIGKILL / OOM) does not take it down by itself."""
    pid = row.get('cli_pid')
    if not pid or not alive(R, pid, row.get('cli_pid_start')):
        return
    try:
        os.killpg(pid, signal.SIGKILL)
    except OSError:
        pass


def settle(R, db, task_id):
    """A running task whose worker never claimed it within the lease, or whose worker is gone, reads as interrupted."""
    row = fetch(db, task_id)
    if not row or row['state'] != 'running':
        return row
    if row['pid'] is None:
        dead = abs(now_ms() - row['started_at']) > R.LAUNCH_LEASE_SECONDS * 1000
    else:
        dead = not alive(R, row['pid'], row['pid_start'])
    if dead:
        stop_cli(R, row)  # an orphan must not keep working (or hold the tree) after the slot is freed
        with db:
            # Never overwrite a worker's own terminal write or a claim that raced this read.
            db.execute("UPDATE tasks SET state='failed', result=?, ended_at=? WHERE id=? AND state='running' AND pid IS ?",
                       (R.dump(empty_result('interrupted')), now_ms(), task_id, row['pid']))
        row = fetch(db, task_id)
    return row


def tail(path):
    try:
        with open(str(path), 'rb') as f:
            size = os.fstat(f.fileno()).st_size
            start = max(0, size - 65536)
            f.seek(start)
            data = f.read()
    except OSError:
        return []
    lines = data.decode('utf-8', 'replace').splitlines()
    if start and lines:
        lines = lines[1:]
    # Whole lines up to TAIL_LINE_MAX: the CLIs print one JSON event per line and the app turns them into readable
    # text, which a mid-line cut would break. 20 x 8 KiB stays well under the app's 1 MiB reply cap.
    return [line[:TAIL_LINE_MAX] for line in lines if line.strip()][-TAIL_LINES:]


def view(R, row):
    out = {'protocol': R.PROTOCOL, 'state': row['state'], 'tail': tail(task_dir(R, row['id']) / 'log'), 'startedAt': row['started_at']}
    if row['ended_at'] is not None:
        out['endedAt'] = row['ended_at']
    if row['result']:
        out['result'] = json.loads(row['result'])
    return out


# ---- actions ----

def task_id_of(p):
    value = p.get('taskId')
    if not isinstance(value, str) or not TASK_ID.fullmatch(value):
        raise ValueError('protocol')
    return value


def parse_start(R, p):
    task_id = task_id_of(p)
    base, branch, cli, prompt, permission, minutes = (p.get(k) for k in ('base', 'branch', 'cli', 'prompt', 'permission', 'minutes'))
    title = p.get('title', '')
    if not isinstance(base, str) or not BASE.fullmatch(base) or not isinstance(branch, str) or not BRANCH.fullmatch(branch):
        raise ValueError('protocol')
    if cli not in CLIS or permission not in ('worktree', 'open'):
        raise ValueError('protocol')
    if not isinstance(prompt, str) or not prompt or '\0' in prompt or len(prompt.encode('utf-8', 'surrogatepass')) > PROMPT_MAX:
        raise ValueError('protocol')
    if type(minutes) is not int or not MIN_MINUTES <= minutes <= MAX_MINUTES:
        raise ValueError('protocol')
    if not isinstance(title, str) or len(title) > TITLE_MAX or re.search(r'[\x00-\x1f\x7f]', title):
        raise ValueError('protocol')
    repo = R.authorized_repo(p.get('repo'))
    return {'repo': repo, 'taskId': task_id, 'base': base, 'branch': branch, 'cli': cli, 'prompt': prompt,
            'permission': permission, 'minutes': minutes, 'title': title}


def error(R, code):
    return {'protocol': R.PROTOCOL, 'error': code}


def start(R, p):
    task = parse_start(R, p)
    payload = R.dump(task)
    task_id = task['taskId']
    db = tasks_db(R)
    try:
        row = settle(R, db, task_id)
        if row:
            if row['payload'] != payload:
                raise ValueError('conflict')
            return {'protocol': R.PROTOCOL, 'ok': True, 'state': row['state']}
        if task['cli'] not in installed_clis():
            return error(R, 'cli-missing')
        if not signed_in(task['cli']):
            return error(R, 'cli-signed-out')
        repo = task['repo']
        if git(['rev-parse', '--verify', '--quiet', 'refs/heads/' + task['branch']], repo, check=False).returncode == 0:
            return error(R, 'branch-exists')
        if git(['cat-file', '-t', task['base']], repo, check=False).stdout.strip() != b'commit':
            raise ValueError('base')
        for (other,) in db.execute("SELECT id FROM tasks WHERE state='running'").fetchall():
            settle(R, db, other)
        db.commit()
        db.execute('BEGIN IMMEDIATE')
        try:
            if db.execute("SELECT COUNT(*) FROM tasks WHERE state='running'").fetchone()[0] >= MAX_RUNNING:
                db.rollback()
                return error(R, 'capacity')
            inserted = db.execute('INSERT OR IGNORE INTO tasks(id,payload,state,started_at,limit_seconds) VALUES(?,?,?,?,?)',
                                  (task_id, payload, 'running', now_ms(), task['minutes'] * MINUTE)).rowcount == 1
            db.commit()
        except BaseException:
            db.rollback()
            raise
        if not inserted:  # an identical start raced this one
            row = fetch(db, task_id)
            if row['payload'] != payload:
                raise ValueError('conflict')
            return {'protocol': R.PROTOCOL, 'ok': True, 'state': row['state']}
        launch(R, task_id)
        return {'protocol': R.PROTOCOL, 'ok': True, 'state': 'running'}
    finally:
        db.close()


def launch(R, task_id):
    # Same detachment as runner.py's launch_worker: survives the SSH session ending.
    subprocess.Popen([sys.executable, str(Path(R.__file__).resolve()), 'task-worker', task_id], stdin=subprocess.DEVNULL,
                     stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True, close_fds=True)


def status(R, p):
    task_id = task_id_of(p)
    db = tasks_db(R)
    try:
        row = settle(R, db, task_id)
        return view(R, row) if row else {'protocol': R.PROTOCOL, 'absent': True}
    finally:
        db.close()


def read_log(R, p):
    task_id = task_id_of(p)
    offset = p.get('offset')
    if type(offset) is not int or offset < 0:
        raise ValueError('protocol')
    db = tasks_db(R)
    try:
        row = settle(R, db, task_id)
    finally:
        db.close()
    if not row:
        return {'protocol': R.PROTOCOL, 'absent': True}
    data, size = b'', 0
    try:
        fd = os.open(str(task_dir(R, task_id) / 'log'), os.O_RDONLY | os.O_NOFOLLOW)
        with os.fdopen(fd, 'rb') as f:
            size = os.fstat(f.fileno()).st_size
            if offset < size:
                f.seek(offset)
                data = f.read(MAX_LOG_READ)
    except FileNotFoundError:
        pass
    # Never cut a UTF-8 character in half at the chunk edge (unless the file itself ends there).
    keep = len(data)
    if offset + keep < size:
        for cut in range(0, min(4, keep)):
            try:
                data[:keep - cut].decode('utf-8')
                keep -= cut
                break
            except UnicodeDecodeError:
                continue
    text = data[:keep].decode('utf-8', 'replace')
    nxt = offset + keep if offset < size else offset
    return {'protocol': R.PROTOCOL, 'text': text, 'next': nxt, 'done': row['state'] in TERMINAL and nxt >= size}


def cancel(R, p):
    task_id = task_id_of(p)
    db = tasks_db(R)
    try:
        with db:
            db.execute("UPDATE tasks SET cancel=1 WHERE id=? AND state='running'", (task_id,))
        row = settle(R, db, task_id)
        return view(R, row) if row else {'protocol': R.PROTOCOL, 'absent': True}
    finally:
        db.close()


def discard(R, p):
    task_id = task_id_of(p)
    repo = R.authorized_repo(p.get('repo'))
    db = tasks_db(R)
    try:
        row = settle(R, db, task_id)
        if not row:
            return {'protocol': R.PROTOCOL, 'ok': True}
        task = json.loads(row['payload'])
        if task['repo'] != repo:
            raise ValueError('policy')
        if row['state'] == 'running':
            with db:
                db.execute('UPDATE tasks SET cancel=1 WHERE id=?', (task_id,))
            deadline = time.monotonic() + KILL_GRACE + 8
            while time.monotonic() < deadline and row and row['state'] == 'running':
                time.sleep(0.1)
                row = settle(R, db, task_id)
            if row and row['state'] == 'running':
                # The worker didn't wind down in time: stop it and its CLI outright (only while it is still the same process).
                if alive(R, row['pid'], row['pid_start']):
                    try:
                        os.kill(row['pid'], signal.SIGKILL)
                    except OSError:
                        pass
                with db:
                    db.execute("UPDATE tasks SET state='failed', result=?, ended_at=? WHERE id=? AND state='running'",
                               (R.dump(empty_result('interrupted')), now_ms(), task_id))
                row = fetch(db, task_id)
        stop_cli(R, row)  # whatever the state reads, no CLI may still be running in the tree we are about to remove
        folder = task_dir(R, task_id)
        if row['created']:
            # Runs from the repo side; refuses (harmlessly) if the CLI rewrote the tree's .git file — the rmtree + prune below
            # still clear the worktree, then the branch can go.
            git(['worktree', 'remove', '--force', str(folder / 'tree')], repo, check=False)
        if folder.exists() and not folder.is_symlink():
            shutil.rmtree(str(folder), ignore_errors=True)
        git(['worktree', 'prune'], repo, check=False)
        if row['created']:
            # Only a branch this task created is ever deleted; a pre-existing one is never touched.
            git(['branch', '-D', task['branch']], repo, check=False)
        with db:
            db.execute('DELETE FROM tasks WHERE id=?', (task_id,))
        return {'protocol': R.PROTOCOL, 'ok': True}
    finally:
        db.close()


def rpc(R, p):
    action = p.get('action')
    handlers = {'task_start': start, 'task_status': status, 'task_log': read_log, 'task_cancel': cancel, 'task_discard': discard}
    if action not in handlers:
        raise ValueError('protocol')
    try:
        return handlers[action](R, p)
    except ValueError:
        return error(R, 'rejected')


# ---- the task process ----

def conclusion(line):
    """Claude stream-json `result` event; Codex --json agent message (new item.* or older msg.* shape)."""
    try:
        event = json.loads(line)
    except ValueError:
        return None
    if not isinstance(event, dict):
        return None
    if event.get('type') == 'result' and isinstance(event.get('result'), str):
        return event['result']
    item = event.get('item')
    if event.get('type') == 'item.completed' and isinstance(item, dict) and item.get('type') == 'agent_message' and isinstance(item.get('text'), str):
        return item['text']
    msg = event.get('msg')
    if isinstance(msg, dict) and msg.get('type') == 'agent_message' and isinstance(msg.get('message'), str):
        return msg['message']
    return None


def die_with_parent():
    """Linux: the CLI gets SIGKILL when its worker dies (PR_SET_PDEATHSIG survives exec). Elsewhere: none."""
    if not sys.platform.startswith('linux'):
        return None
    try:
        import ctypes
        libc = ctypes.CDLL(None, use_errno=True)
        prctl = libc.prctl
    except Exception:
        return None
    def arm():
        prctl(1, signal.SIGKILL, 0, 0, 0)  # PR_SET_PDEATHSIG
    return arm


def run_cli(R, db, task_id, p, tree, log_path, limit_seconds):
    """Returns (state, error, exitCode, summary)."""
    found, dirs = resolve((p['cli'],))
    exe = found[p['cli']]
    if not exe:
        return 'failed', 'cli-missing', None, ''
    fd = os.open(str(log_path), os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW | os.O_APPEND, 0o600)
    found = {'summary': None}
    written = [0]
    proc = None
    try:
        # Through the account's login shell (its profile sets proxy vars / API base URLs the CLI needs), exec'ing the
        # absolute path detection found. A profile may reset PATH (Debian / Alpine /etc/profile for non-root; nvm lives
        # in ~/.bashrc), so the resolved dirs travel in TAVO_CLI_PATH and a constant script puts them back in front
        # after the profile: nvm's `#!/usr/bin/env node` still finds node. Nothing is interpolated; the prompt is an
        # argv element after `--`.
        proc = subprocess.Popen(list(launch_shell()) + ['-c', CLI_EXEC, exe] + cli_args(p), cwd=str(tree),
                                env=dict(child_env(), PATH=os.pathsep.join(dirs), TAVO_CLI_PATH=cli_path_value(exe, dirs)),
                                stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                                start_new_session=True, close_fds=True, preexec_fn=die_with_parent())
        with db:
            db.execute('UPDATE tasks SET cli_pid=?, cli_pid_start=? WHERE id=?', (proc.pid, R.process_start(proc.pid), task_id))

        def drain():
            pending = bytearray()
            skipping = False
            while True:
                chunk = proc.stdout.read1(65536) if hasattr(proc.stdout, 'read1') else proc.stdout.read(65536)
                if not chunk:
                    break
                room = MAX_LOG - written[0]
                if room > 0:
                    part = chunk[:room]
                    os.write(fd, part)
                    written[0] += len(part)
                    if len(chunk) > room:
                        os.write(fd, TRUNCATED)
                        written[0] = MAX_LOG + 1
                pending.extend(chunk)
                while True:
                    cut = pending.find(b'\n')
                    if cut < 0:
                        break
                    line = bytes(pending[:cut])
                    del pending[:cut + 1]
                    if skipping:
                        skipping = False
                        continue
                    text = conclusion(line.decode('utf-8', 'replace'))
                    if text is not None:
                        found['summary'] = text
                if len(pending) > MAX_LINE:
                    pending.clear()
                    skipping = True
            if pending and not skipping:
                text = conclusion(pending.decode('utf-8', 'replace'))
                if text is not None:
                    found['summary'] = text

        reader = threading.Thread(target=drain, daemon=True)
        reader.start()
        deadline = time.monotonic() + limit_seconds
        ended = None
        while proc.poll() is None:
            cancelled = db.execute('SELECT cancel FROM tasks WHERE id=?', (task_id,)).fetchone()[0]
            if cancelled or time.monotonic() >= deadline:
                ended = 'cancelled' if cancelled else 'timeout'
                try:
                    os.killpg(proc.pid, signal.SIGTERM)
                except OSError:
                    pass
                try:
                    proc.wait(timeout=KILL_GRACE)
                except subprocess.TimeoutExpired:
                    try:
                        os.killpg(proc.pid, signal.SIGKILL)
                    except OSError:
                        pass
                    proc.wait()
                break
            time.sleep(0.2)
        reader.join(timeout=5)
    finally:
        # Always, even when something above raised (e.g. sqlite busy): nothing of the CLI's group outlives this call.
        if proc is not None:
            try:
                os.killpg(proc.pid, signal.SIGKILL)
            except OSError:
                pass
            try:
                proc.wait(timeout=5)
            except Exception:
                pass
        os.close(fd)
    code = proc.returncode
    summary = found['summary']
    if summary is None:
        with open(str(log_path), 'rb') as f:
            f.seek(max(0, os.fstat(f.fileno()).st_size - 2048))
            summary = f.read().decode('utf-8', 'replace').strip()
    summary = summary[-MAX_SUMMARY:]
    if ended == 'cancelled':
        return 'cancelled', None, code, summary
    if ended == 'timeout':
        return 'failed', 'timeout', code, summary
    if code == 0:
        return 'completed', None, code, summary
    return 'failed', 'cli-missing' if code == 127 else 'cli-failed', code, summary


def record(repo, tree, p):
    """Commit whatever the CLI left (nothing → no commit), then measure base → branch tip. Every git call here pins the
    repository (tree_git): the tree's `.git` file is the CLI's to rewrite, the admin dir in the runner's repo is not."""
    admin = worktree_admin(repo, tree)
    tree_git(admin, tree, ['add', '-A'], timeout=600)
    if tree_git(admin, tree, ['diff', '--cached', '--quiet'], check=False).returncode == 1:
        message = 'tavo: ' + (p.get('title') or p['branch'][len('tavo/'):])
        tree_git(admin, tree, ['-c', 'user.name=TAVO', '-c', 'user.email=tavo@localhost', 'commit', '--quiet', '--no-verify',
                               '--no-gpg-sign', '-m', message], timeout=600)
    tip = git(['rev-parse', '--verify', 'refs/heads/' + p['branch']], repo).stdout.strip().decode()
    names = [n.decode('utf-8', 'replace') for n in git(['diff', '--no-renames', '--name-only', '-z', p['base'], tip], repo).stdout.split(b'\0') if n]
    files = insertions = deletions = 0
    for record_ in git(['diff', '--no-renames', '--numstat', '-z', p['base'], tip], repo).stdout.split(b'\0'):
        fields = record_.split(b'\t', 2)
        if len(fields) != 3:
            continue
        files += 1
        insertions += int(fields[0]) if fields[0].isdigit() else 0
        deletions += int(fields[1]) if fields[1].isdigit() else 0
    return names[:MAX_FILES], {'files': files, 'insertions': insertions, 'deletions': deletions}


def worker(R, task_id):
    db = tasks_db(R)
    try:
        row = fetch(db, task_id)
        if not row or row['state'] != 'running' or row['pid'] is not None:
            return
        with db:
            claimed = db.execute("UPDATE tasks SET pid=?, pid_start=? WHERE id=? AND state='running' AND pid IS NULL",
                                 (os.getpid(), R.process_start(os.getpid()), task_id)).rowcount
        if claimed != 1:
            return
        p = json.loads(row['payload'])
        result = empty_result('cli-failed')
        state = 'failed'
        try:
            private_dir(R.STATE / 'tasks')
            folder = private_dir(task_dir(R, task_id))
            tree = folder / 'tree'
            add = git(['worktree', 'add', '--quiet', '-b', p['branch'], str(tree), p['base']], p['repo'], check=False, timeout=600)
            if add.returncode != 0:
                exists = git(['rev-parse', '--verify', '--quiet', 'refs/heads/' + p['branch']], p['repo'], check=False).returncode == 0
                result = empty_result('branch-exists' if exists else 'cli-failed')
            else:
                with db:
                    db.execute('UPDATE tasks SET created=1 WHERE id=?', (task_id,))
                state, err, code, summary = run_cli(R, db, task_id, p, tree, folder / 'log', row['limit_seconds'])
                result = empty_result(err, code)
                result['summary'] = summary
                try:
                    result['changedFiles'], result['diffStat'] = record(p['repo'], tree, p)
                except Exception:
                    pass  # the CLI's outcome stands; the tree is still there to inspect
        except Exception:
            state, result = 'failed', dict(result, error=result.get('error') or 'cli-failed')
        with db:
            db.execute("UPDATE tasks SET state=?, result=?, ended_at=? WHERE id=? AND state='running'",
                       (state, R.dump(result), now_ms(), task_id))
    finally:
        db.close()
