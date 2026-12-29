// File operations only below the canonical, host-owned userData/bots root. None accepts a renderer path.
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import type { BotErrorCode } from '../../shared/projectBot.ts'

export class BotStoreError extends Error {
  readonly code: BotErrorCode
  constructor(code: BotErrorCode) {
    super(code)
    this.code = code
  }
}
export function fail(code: BotErrorCode): never {
  throw new BotStoreError(code)
}
const isMissing = (e: unknown) => (e as NodeJS.ErrnoException)?.code === 'ENOENT'

export function directory(parent: string, segment: string, create = false): string {
  const dst = path.join(parent, segment)
  let stat = fs.lstatSync(dst, { throwIfNoEntry: false })
  if (!stat && create) {
    try {
      fs.mkdirSync(dst, { mode: 0o700 })
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
    }
    stat = fs.lstatSync(dst, { throwIfNoEntry: false })
  }
  if (!stat) fail('not-found')
  if (!stat.isDirectory() || stat.isSymbolicLink()) fail('unsafe-store')
  return dst
}

const publishTemp = /^\.new-[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/

/** A crash after link and before unlink can leave exactly one sibling publishing alias.
 * With both links accounted for, the inode cannot also be linked outside the store. */
function onlyOwnedLinks(dir: string, name: string, st: fs.Stats): boolean {
  if (st.nlink === 1) return true
  if (st.nlink !== 2) return false
  return fs.readdirSync(dir).some((sibling) => {
    if (sibling === name || !publishTemp.test(sibling)) return false
    const alias = fs.lstatSync(path.join(dir, sibling), { throwIfNoEntry: false })
    return !!alias && alias.isFile() && alias.dev === st.dev && alias.ino === st.ino
  })
}

/** lstat + nofollow + descriptor identity. Read no more than the declared bounded file size. */
export function readOwned(dir: string, name: string, max: number, prefixBytes = max): Buffer {
  const file = path.join(dir, name),
    st = fs.lstatSync(file, { throwIfNoEntry: false })
  if (!st) fail('not-found')
  if (!st.isFile() || st.isSymbolicLink() || !onlyOwnedLinks(dir, name, st)) fail('unsafe-store')
  if (st.size > max) fail('damaged')
  let fd: number
  try {
    fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0))
  } catch (e) {
    if (isMissing(e)) fail('not-found')
    throw e
  }
  try {
    const live = fs.fstatSync(fd)
    if (!live.isFile() || !onlyOwnedLinks(dir, name, live) || live.dev !== st.dev || live.ino !== st.ino)
      fail('unsafe-store')
    if (live.size !== st.size) fail('damaged')
    const bytes = Buffer.alloc(Math.min(live.size, prefixBytes))
    let pos = 0
    while (pos < bytes.length) {
      const n = fs.readSync(fd, bytes, pos, bytes.length - pos, null)
      if (!n) fail('damaged')
      pos += n
    }
    if (fs.fstatSync(fd).size !== live.size) fail('damaged')
    return bytes
  } finally {
    fs.closeSync(fd)
  }
}

/** Publish an immutable record only if absent. Never follows an existing destination link or overwrites it. */
export function publishNew(dir: string, name: string, data: string | Uint8Array): void {
  const temp = path.join(dir, '.new-' + randomUUID()),
    dest = path.join(dir, name)
  const fd = fs.openSync(temp, 'wx', 0o600)
  try {
    try {
      fs.writeFileSync(fd, data)
      fs.fsyncSync(fd)
    } finally {
      fs.closeSync(fd)
    }
    fs.linkSync(temp, dest)
  } finally {
    fs.unlinkSync(temp)
  }
}

/** Update a verified private record by replacement, never truncate or follow a destination link.
 * Common atomicFile preserves destination symlinks, which is deliberately NOT this store's policy. */
export function replaceOwned(dir: string, name: string, data: string | Uint8Array): void {
  const dest = path.join(dir, name)
  const checked = () => {
    const s = fs.lstatSync(dest, { throwIfNoEntry: false })
    if (!s) return fail('not-found')
    if (!s.isFile() || !onlyOwnedLinks(dir, name, s)) return fail('unsafe-store')
    return s
  }
  const before = checked()
  const temporary = path.join(dir, '.new-' + randomUUID())
  const fd = fs.openSync(temporary, 'wx', 0o600)
  try {
    try {
      fs.writeFileSync(fd, data)
      fs.fsyncSync(fd)
    } finally {
      fs.closeSync(fd)
    }
    const live = checked()
    if (live.ino !== before.ino || live.dev !== before.dev) fail('unsafe-store')
    fs.renameSync(temporary, dest)
  } finally {
    try {
      fs.unlinkSync(temporary)
    } catch (e) {
      if (!isMissing(e)) throw e
    }
  }
}

export function optional<T>(fn: () => T): T | undefined {
  try {
    return fn()
  } catch (e) {
    if (e instanceof BotStoreError && e.code === 'not-found') return
    throw e
  }
}
