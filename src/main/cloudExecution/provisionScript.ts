import { CloudError } from '../../shared/cloudExecution.ts'
import { shQuote } from './sshDirect.ts'

/** A one-time bootstrap script for a server the *user* owns. Two ways to run it (2026-12-21):
 *  · 「填 IP 就能用」: after the user presses 「同意并安装」, machineSetup.ts runs this exact text as root through the one-time
 *    login in sshBootstrap.ts. The user approved that boundary change on 2026-12-21; before it, the app never ran the script.
 *  · Advanced: the user copies it and runs it in their own root shell, as before.
 *  This file stays a text-only generator, and the app's everyday SSH transport (transport.ts) stays pinned to a single
 *  fixed invocation of an already-installed runner.py — it never carries this script. See docs/architecture/10d-专题记录.md "一键部署" for the full shape:
 *  this script only gets the server ready (account, packages, runner.py in place, an empty work root); the
 *  app later creates one bare repo per project under that root on first use (ensure_repo), pushes HEAD and
 *  checks the machine with hello — all already-built, already-tested paths, untouched by this file.
 *  Rerunning it never reduces what runner's config.json already authorizes: it merges (residual Important 1). */
export interface ProvisionInput {
  /** Dedicated non-root Linux account the script creates if missing. Linux username rules. */
  account: string
  /** Where the script places runner.py. Must match what the user later types into Settings → AI → Cloud execution. */
  runnerPath: string
  /** Work root: authorized as a whole in config.json `roots`; the app later creates one bare repo per project under it. */
  workRoot: string
  /** Exact repos to keep authorized in `repos` (this machine's existing folders that aren't directly under workRoot,
   *  e.g. migrated ones). Comes from the saved machine in the main process, never from the renderer. */
  repos?: readonly string[]
  /** The exact contents of resources/cloud-runner/runner.py — read by the caller, not by this pure function. */
  runnerSource: string
  /** The exact contents of resources/cloud-runner/runner_tasks.py (remote AI subtasks), placed beside runner.py the
   *  same way. Optional: without it the install is a plain single-file runner (hello then reports no `tasks`). */
  runnerTasksSource?: string
  /** Only for the app-run install: this Mac's TAVO public key (`ssh-ed25519 AAAA…`), added to the dedicated account's
   *  authorized_keys so root is not needed afterwards. */
  publicKey?: string
  /** Only for the app-run install: print `eas-step:` / `eas-fail:` lines the app turns into progress. */
  progress?: boolean
  /** 'mac' = the script for a Mac (2026-12-22, app-run only). Left out = Linux, whose text this option never changes. */
  os?: 'mac'
}
const ACCOUNT_RE = /^[a-z_][a-z0-9_-]{0,31}$/
const HEREDOC_TAG = 'EAS_RUNNER_PY_PROVISION'
const TASKS_TAG = 'EAS_RUNNER_TASKS_PY_PROVISION'
const MAX_REPOS = 512
const PUBLIC_KEY = /^ssh-ed25519 [A-Za-z0-9+/]{60,80}={0,2}$/

function absolutePosix(v: string): boolean {
  return v.startsWith('/') && v.length <= 1024 && !/[\x00-\x1f]/.test(v) && v !== '/' && !v.split('/').some(p => p === '..')
}

/** Runs as the runner account (via as_account, never as root) on the user's server inside the generated script. Merges this machine's grants into runner's
 *  config.json without ever dropping what is already there (other machines sharing this runner, extra keys such as
 *  manualCloudTests). A config it can't read or validate stops the script and is left byte-for-byte as it was.
 *  Never follows a symlinked config.json: opened with O_NOFOLLOW, written through a fresh mkstemp file whose owner
 *  and mode are set on the fd, then renamed over the name — no root chown/chmod by path afterwards. */
const MERGE_PY = `import json, os, pwd, stat, sys, tempfile
path, account, root, extra = sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4:]
def bad(why):
    print(path + ': ' + why + '; nothing was changed. Fix or remove it yourself, then rerun.', file=sys.stderr)
    sys.exit(1)
cfg = {}
try:
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW)
except FileNotFoundError:
    fd = None
except OSError:
    bad('config.json is a symlink or cannot be opened')
if fd is not None:
    with os.fdopen(fd, 'rb') as f:
        if not stat.S_ISREG(os.fstat(f.fileno()).st_mode):
            bad('config.json is not a regular file')
        data = f.read(1048577)
    if len(data) > 1048576:
        bad('config.json is too large')
    try:
        cfg = json.loads(data)
    except ValueError:
        bad('config.json is not valid JSON')
    if not isinstance(cfg, dict):
        bad('config.json is not a JSON object')
for key in ('repos', 'roots'):
    v = cfg.get(key, [])
    if not isinstance(v, list) or any(not isinstance(p, str) or not p.startswith('/') for p in v):
        bad('config.json has an invalid ' + key + ' list')
def merged(*lists):
    out = []
    for items in lists:
        for p in items:
            if p not in out:
                out.append(p)
    return out
cfg['repos'] = merged(cfg.get('repos', []), extra)
cfg['roots'] = merged(cfg.get('roots', []), [root])
who = pwd.getpwnam(account)
fd, tmp = tempfile.mkstemp(dir=os.path.dirname(path), prefix='.config.', suffix='.tmp')
try:
    os.fchown(fd, who.pw_uid, who.pw_gid)
    os.fchmod(fd, 0o600)
    with os.fdopen(fd, 'w') as f:
        json.dump(cfg, f)
        f.flush()
        os.fsync(f.fileno())
    os.replace(tmp, path)
except BaseException:
    try:
        os.unlink(tmp)
    except OSError:
        pass
    raise`
const MERGE_TAG = 'EAS_MERGE_CONFIG_PY'

/** Exit 0 only if the parent of argv[1] is a real directory (no symlink anywhere on the way), and it and every
 *  ancestor up to / are owned by root and not group/world-writable — the only place root may create a directory
 *  for the runner account, because nobody else can swap anything there between the check and the mkdir. */
const ROOT_PARENT_PY = `import os, stat, sys
p = os.path.dirname(sys.argv[1].rstrip('/')) or '/'
if os.path.realpath(p) != p:
    sys.exit(1)
while True:
    try:
        st = os.lstat(p)
    except OSError:
        sys.exit(1)
    if not stat.S_ISDIR(st.st_mode) or st.st_uid != 0 or st.st_mode & 0o022:
        sys.exit(1)
    if p == '/':
        sys.exit(0)
    p = os.path.dirname(p)`
const ROOT_PARENT_TAG = 'EAS_ROOT_PARENT_PY'

/** Everything Linux-specific, redone for a Mac. The account's group is its own, never `staff`: on macOS every person's home
 *  folder is readable by staff, and remote AI subtasks run as this account outside the sandbox. */
const MAC_SETUP = String.raw`step system
[ "$(uname -s)" = Darwin ] || wrong_system "$(uname -s)" "This is the installer for a Mac."
version=$(sw_vers -productVersion)
[ "$(sysctl -n hw.optional.arm64 2>/dev/null || echo 0)" = 1 ] || wrong_system "macOS $version (Intel)" "This runs on Macs with Apple silicon."
[ "\${version%%.*}" -ge 15 ] || wrong_system "macOS $version" "This needs macOS 15 or later."
# The app tells the user once: a sleeping Mac can't be reached.
if pmset -g custom 2>/dev/null | awk '/^AC Power/ { ac = 1; next } /^[^ ]/ { ac = 0 } ac && $1 == "sleep" && $2 != 0 { found = 1 } END { exit !found }'; then echo 'eas-note:sleep'; fi

free_id() {
  # One number that is free both as a user and as a group.
  n=550
  while [ "$n" -lt 1000 ]; do
    if ! { dscl . -list /Users UniqueID; dscl . -list /Groups PrimaryGroupID; } | awk -v n="$n" '$NF == n { hit = 1 } END { exit !hit }'; then echo "$n"; return 0; fi
    n=$((n + 1))
  done
  return 1
}
record() { dscl . -read "$1" "$2" 2>/dev/null | sed "1s/^[^:]*: *//" | tr -d '
' | sed 's/^ *//'; }
ensure_account() {
  # A hidden account of its own, with no usable password (keys only). Written attribute by attribute, UniqueID last, so
  # an attempt that was cut short is simply completed by the next one. An account that already works is left alone.
  user=/Users/$ACCOUNT group=/Groups/$ACCOUNT
  if [ -n "$(record "$user" UniqueID)" ]; then
    case "$(record "$user" UserShell)" in
      */nologin|*/false|'') dscl . -create "$user" UserShell /bin/zsh ;;
    esac
  else
    new=$(free_id) || fail "No free user number between 550 and 999 on this Mac."
    gid=$(record "$group" PrimaryGroupID)
    if [ -z "$gid" ]; then
      gid=$new
      dscl . -create "$group"
      dscl . -create "$group" RealName "TAVO"
      dscl . -create "$group" Password '*'
      dscl . -create "$group" PrimaryGroupID "$gid"
    fi
    dscl . -create "$user"
    dscl . -create "$user" RealName "TAVO"
    dscl . -create "$user" IsHidden 1
    dscl . -create "$user" Password '*'
    dscl . -create "$user" UserShell /bin/zsh
    dscl . -create "$user" NFSHomeDirectory "/Users/$ACCOUNT"
    dscl . -create "$user" PrimaryGroupID "$gid"
    dscl . -create "$user" UniqueID "$new"
    dscacheutil -flushcache || true
  fi
  waited=0
  until id "$ACCOUNT" >/dev/null 2>&1; do
    waited=$((waited + 1)); [ "$waited" -lt 20 ] || fail "The account $ACCOUNT did not appear on this Mac."
    sleep 0.5
  done
  home=$(record "$user" NFSHomeDirectory)
  if [ "$home" = "/Users/$ACCOUNT" ]; then
    guard_owned "$home" "The home folder"
    if [ ! -e "$home" ]; then
      mkdir -m 0700 "$home"
      chown -h "$ACCOUNT:$(id -gn "$ACCOUNT")" "$home"
    fi
  fi
}
allow_login() {
  # Remote Login limited to chosen people is this group; without the group, everyone may log in.
  dscl . -read /Groups/com.apple.access_ssh >/dev/null 2>&1 || return 0
  dseditgroup -o checkmember -m "$ACCOUNT" com.apple.access_ssh >/dev/null 2>&1 || dseditgroup -o edit -a "$ACCOUNT" -t user com.apple.access_ssh
}
step account
ensure_account
allow_login
step runtime
# python3 and git come with Apple's command line tools. Without the tools, /usr/bin/python3 and git only pop up a dialog on
# the Mac's screen, so look before touching them.
has_tools() { xcode-select -p >/dev/null 2>&1; }
install_tools() {
  # What Homebrew does: this file makes softwareupdate list the tools.
  flag=/tmp/.com.apple.dt.CommandLineTools.installondemand.in-progress
  touch "$flag"
  label=$(softwareupdate --list 2>/dev/null </dev/null | sed -n 's/^.*Label: \(Command Line Tools.*\)$//p' | sort -V | tail -n 1)
  if [ -n "$label" ]; then softwareupdate --install "$label" </dev/null || true; fi
  rm -f "$flag"
  if ! has_tools && [ -d /Library/Developer/CommandLineTools/usr/bin ]; then xcode-select --switch /Library/Developer/CommandLineTools || true; fi
}
has_tools || install_tools
has_tools || no_tools install "Apple's command line tools are missing and could not be installed automatically."
out=$(/usr/bin/git --version 2>&1 </dev/null && /usr/bin/python3 -I -c 'import sqlite3, sys; sys.exit(sys.version_info < (3, 9))' 2>&1 </dev/null) || {
  printf '%s
' "$out" >&2
  case "$out" in *[Ll]icense*) no_tools license "The Xcode license has not been accepted on this Mac." ;; esac
  no_tools install "git or python3 from Apple's command line tools does not work on this Mac."
}
`.replaceAll('\\$', '$')

/** Pure text generation only (who runs it: see the header). Throws CloudError('configuration') on unsafe input,
 *  including the pathological case where runner.py's own content would prematurely close the heredoc. */
export function provisionScript(input: ProvisionInput): string {
  if (!ACCOUNT_RE.test(input.account)) throw new CloudError('configuration')
  if (!absolutePosix(input.runnerPath) || !absolutePosix(input.workRoot)) throw new CloudError('configuration')
  const repos = [...new Set(input.repos ?? [])]
  if (repos.length > MAX_REPOS || repos.some(r => typeof r !== 'string' || !absolutePosix(r))) throw new CloudError('configuration')
  if (input.publicKey !== undefined && !PUBLIC_KEY.test(input.publicKey)) throw new CloudError('configuration')
  const tags = [HEREDOC_TAG, TASKS_TAG, MERGE_TAG, ROOT_PARENT_TAG]
  for (const source of [input.runnerSource, input.runnerTasksSource ?? '']) {
    if (source.split('\n').some(line => tags.includes(line))) throw new CloudError('configuration')
  }
  const tasks = input.runnerTasksSource === undefined ? '' : `place_runner "$RUNNER_DIR/runner_tasks.py" <<'${TASKS_TAG}'
${input.runnerTasksSource}
${TASKS_TAG}
`
  // As the account itself, like everything else in its own home: root never follows a path there.
  const mac = input.os === 'mac'
  const authorize = input.publicKey === undefined ? '' : `authorize_key() {
  as_account sh -c 'umask 077; d="${mac ? '$HOME' : '$(getent passwd "$(id -un)" | cut -d: -f6)'}/.ssh"; f="$d/authorized_keys"
    mkdir -p "$d" && chmod 0700 "$d" && touch "$f" && chmod 0600 "$f" || exit 1
    grep -qF -- "$1" "$f" && exit 0
    if [ -s "$f" ] && [ -n "$(tail -c 1 "$f")" ]; then echo >> "$f"; fi
    printf "restrict %s tavo\\\\n" "$1" >> "$f"' sh "$1"
}
authorize_key ${shQuote(input.publicKey)}
`
  const account = input.account
  const runnerDir = input.runnerPath.slice(0, input.runnerPath.lastIndexOf('/')) || '/'
  const q = { account: shQuote(account), runnerDir: shQuote(runnerDir), runnerPath: shQuote(input.runnerPath), workRoot: shQuote(input.workRoot) }
  const repoArgs = repos.map(r => ' ' + shQuote(r)).join('')
  const head = `#!/bin/sh
# Eas-Term cloud execution: one-time server bootstrap. Generated locally; runs as root on your own server, either by the
# app after you agree to it, or by yourself (for example: ssh my-vps 'sudo sh' < this-file). Re-running repairs the install; it never touches
# the project folders under the work root, and it only ever adds to runner's config.json (other machines' grants
# on this runner stay). Does not fetch this project's source or push anything — that is a separate,
# ordinary \`git push\` from your own machine over the same SSH alias, after this finishes.
set -eu
ACCOUNT=${q.account}
RUNNER_DIR=${q.runnerDir}
RUNNER_PATH=${q.runnerPath}
WORK_ROOT=${q.workRoot}
fail() { printf '%s\\n' "$*" >&2; exit 1; }
step() { ${input.progress ? `printf 'eas-step:%s\\n' "$1"` : ':'}; }
wrong_system() { ${input.progress ? `printf 'eas-fail:system:%s\\n' "$1"; ` : ''}fail "$2"; }
${mac ? `no_tools() { printf 'eas-fail:tools:%s\\n' "$1"; fail "$2"; }
` : ''}[ "$(id -u)" = 0 ] || fail "Please run this as root: sudo sh, or ssh ... 'sudo sh' < this file."
`
  const helpers = `guard_owned() {
  # make_dir hands the directory to the account and sets it to 0700: never take over one the account doesn't own,
  # and never follow a symlink there.
  if [ -L "$1" ]; then
    fail "$2 is a symlink; pick a real directory."
  fi
  if [ -e "$1" ] && [ -z "$(find "$1" -prune -user "$ACCOUNT" -print 2>/dev/null)" ]; then
    fail "$2 already exists and is not owned by $ACCOUNT; pick an empty path or chown it yourself."
  fi
}
as_account() {
  # Everything inside the runner account's own directories happens as that account, never as root: it will run
  # remote work, so a symlink it planted there could otherwise make root write or chown anywhere. As itself, a
  # symlink only reaches what it could already write.
  ( cd / && ${mac ? 'sudo -n -H -u' : 'runuser -u'} "$ACCOUNT" -- "$@" )
}
root_parent_ok() {
  python3 -I - "$1" <<'${ROOT_PARENT_TAG}'
${ROOT_PARENT_PY}
${ROOT_PARENT_TAG}
}
make_dir() {
  # Create $1 for the account: as the account when it can; otherwise root makes only the last component, and only
  # in a parent chain that is root-only with no symlinks. Guarded before and after; mode set as the account.
  guard_owned "$1" "$2"
  if [ ! -e "$1" ]; then
    if ! as_account mkdir -p -m 0700 "$1" 2>/dev/null; then
      root_parent_ok "$1" || fail "$2 ($1): $ACCOUNT can't create it and its parent isn't a root-only directory; create it yourself and chown it to $ACCOUNT."
      mkdir -m 0700 "$1"
      chown -h "$ACCOUNT":"$ACCOUNT" "$1"
    fi
  fi
  guard_owned "$1" "$2"
  as_account chmod 0700 "$1"
}
place_runner() {
  # runner.py (or, given a path, a companion file beside it) from stdin, written as the account into a fresh file and
  # renamed over the name: a symlink planted there is replaced, not written through.
  as_account sh -c 'umask 077; t="$1.new.$$"; cat > "$t" && chmod 0700 "$t" && mv -f "$t" "$1"' sh "\${1:-$RUNNER_PATH}"
}
merge_config() {
  # Merge this machine's grants into runner's config.json; never drops an existing entry, never writes through a symlink.
  as_account python3 -I - "$@" <<'${MERGE_TAG}'
${MERGE_PY}
${MERGE_TAG}
}
`
  const place = `make_dir "$RUNNER_DIR" RUNNER_DIR
place_runner <<'${HEREDOC_TAG}'
${input.runnerSource}
${HEREDOC_TAG}
${tasks}
make_dir "$WORK_ROOT" WORK_ROOT
merge_config "$RUNNER_DIR/config.json" "$ACCOUNT" "$WORK_ROOT"${repoArgs}
${authorize}
echo "eas-cloud-provision-ok"
`
  if (mac) return head + 'PATH=/usr/bin:/bin:/usr/sbin:/sbin; export PATH\n' + helpers + MAC_SETUP + place
  return head + helpers + `step system
[ -r /etc/os-release ] || wrong_system "$(uname -s)" "Can't identify this server's OS. Ubuntu 22.04/24.04 or Debian 12 only."
. /etc/os-release
case "\${ID:-} \${VERSION_ID:-}" in
  "ubuntu 22.04" | "ubuntu 24.04" | "debian 12") ;;
  *) wrong_system "\${PRETTY_NAME:-\${ID:-} \${VERSION_ID:-}}" "This runs on Ubuntu 22.04/24.04 or Debian 12. This server is \${PRETTY_NAME:-\$ID \$VERSION_ID}." ;;
esac
[ "$(uname -m)" = x86_64 ] || wrong_system "\${PRETTY_NAME:-Linux} $(uname -m)" "This runs on x86_64 servers. This server is $(uname -m)."
command -v apt-get >/dev/null || fail "apt-get not found."

ensure_account() {
  # sshd runs remote commands through the login shell: nologin would refuse runner.py and git-receive-pack.
  # A new account gets /bin/sh with its password locked (keys only); an old nologin/false account is repaired; a real shell is left alone.
  if id "$ACCOUNT" >/dev/null 2>&1; then
    case "$(getent passwd "$ACCOUNT" | cut -d: -f7)" in
      */nologin|*/false|'') usermod --shell /bin/sh "$ACCOUNT" ;;
    esac
  else
    useradd --create-home --shell /bin/sh "$ACCOUNT"
    passwd -l "$ACCOUNT" >/dev/null
  fi
}
step account
ensure_account
step runtime
# This script usually arrives on stdin (ssh host 'sudo sh' < install.sh): nothing it runs may read stdin, or it eats the
# rest of the script (debconf did on a fresh Ubuntu: runner.py came out truncated and sh still exited 0).
export DEBIAN_FRONTEND=noninteractive
# Ubuntu's needrestart would otherwise restart the user's own services after any apt run: only let it list them.
export NEEDRESTART_MODE=l
apt_get() {
  # A fresh cloud server is often updating itself and holds dpkg's lock: wait up to 3 minutes instead of failing at once.
  LC_ALL=C apt-get -qq -o DPkg::Lock::Timeout=180 "$@" </dev/null
}
refresh_lists() {
  # The package lists have their own lock, which that timeout does not cover: wait for it as long. Anything else (a
  # broken third-party source, a network blip) gets three tries, then the install below decides: it often still works.
  waited=0 failed=0
  until out=$(apt_get update 2>&1); do
    printf '%s\n' "$out" >&2
    case "$out" in
      *[Uu]"nable to lock"* | *"ould not get lock"*) waited=$((waited + 1)); [ "$waited" -lt 18 ] || return 0 ;;
      *) failed=$((failed + 1)); [ "$failed" -lt 3 ] || return 0 ;;
    esac
    sleep 10
  done
}
# Only what is missing: naming an installed package would upgrade it.
missing=
[ -x /usr/bin/python3 ] || missing="$missing python3"
command -v git >/dev/null || missing="$missing git"
command -v bwrap >/dev/null || missing="$missing bubblewrap"
if [ -n "$missing" ]; then
  refresh_lists
  # shellcheck disable=SC2086
  apt_get install -y $missing >/dev/null
fi
command -v bwrap >/dev/null || fail "bubblewrap installed but bwrap not on PATH; something is wrong with this image."
command -v runuser >/dev/null || fail "runuser not found (util-linux); something is wrong with this image."

sandbox_ok() {
  as_account bwrap --unshare-all --ro-bind / / /bin/true
}
allow_sandbox() {
  # Ubuntu 24.04 stops ordinary accounts from creating user namespaces, which is what bubblewrap isolates with. Allow
  # just /usr/bin/bwrap, and only when that restriction is what is in the way; the system-wide switch stays as it is.
  [ "$(cat /proc/sys/kernel/apparmor_restrict_unprivileged_userns 2>/dev/null || echo 0)" = 1 ] || return 0
  command -v apparmor_parser >/dev/null || return 0
  profile=/etc/apparmor.d/tavo-bwrap
  if [ -e "$profile" ] || [ -L "$profile" ] || grep -rqsE '^[[:space:]]*(profile[[:space:]][^#{]*)?"?/usr/bin/bwrap"?[^#]*\{' /etc/apparmor.d; then return 0; fi
  ( umask 022; printf '%s\\n' '# Added by TAVO: lets bubblewrap create its sandbox.' 'abi <abi/4.0>,' 'include <tunables/global>' \\
    'profile tavo-bwrap /usr/bin/bwrap flags=(unconfined) {' '  userns,' '}' > "$profile" )
  apparmor_parser -r "$profile" </dev/null || rm -f "$profile"
}
sandbox_ok 2>/dev/null || allow_sandbox
# Not fatal here: the app's own check decides. The reason goes to the output, so it isn't lost.
sandbox_ok || printf '%s\\n' "The sandbox (bubblewrap) can't start on this server." >&2

` + place
}
