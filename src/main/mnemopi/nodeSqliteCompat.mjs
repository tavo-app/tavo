import { DatabaseSync } from 'node:sqlite'
import { createHash } from 'node:crypto'
import { spawnSync as nodeSpawnSync } from 'node:child_process'

function statementOf(statement) {
  return new Proxy(statement, {
    get(target, key, receiver) {
      if (key === Symbol.dispose) return () => {}
      if (key === 'get') return (...params) => target.get(...params) ?? null
      if (key === 'run') return (...params) => target.run(...(params.length === 1 && Array.isArray(params[0]) ? params[0] : params))
      const value = Reflect.get(target, key, receiver)
      return typeof value === 'function' ? value.bind(target) : value
    }
  })
}

/** Bun Database 的薄兼容：query/prepare/run/inTransaction；SQL 与事务仍由 Mnemopi 自己管理 */
export class Database {
  #db
  #transactionDepth = 0

  constructor(file, _options = {}) {
    this.#db = new DatabaseSync(file)
  }

  query(sql) { return statementOf(this.#db.prepare(sql)) }
  prepare(sql) { return statementOf(this.#db.prepare(sql)) }
  run(sql, params = []) { return this.query(sql).run(...params) }
  exec(sql) {
    const sqlHead = sql.trim().split(/\s+/, 1)[0]?.toUpperCase()
    if (sqlHead === 'BEGIN') this.#transactionDepth++
    const result = this.#db.exec(sql)
    if (sqlHead === 'COMMIT' || sqlHead === 'ROLLBACK') this.#transactionDepth = Math.max(0, this.#transactionDepth - 1)
    return result
  }
  /** Bun 的 db.transaction(fn)：返回一个包好 BEGIN / COMMIT（抛错 ROLLBACK）的函数；已在事务里就直接跑。
   *  Mnemopi 只在写入后算向量那处用（beam/helpers.ts runEmbedding）——没有它，那条路静默失败、向量一行也写不进去 */
  transaction(fn) {
    return (...args) => {
      if (this.inTransaction) return fn(...args)
      this.exec('BEGIN')
      try {
        const out = fn(...args)
        this.exec('COMMIT')
        return out
      } catch (e) {
        try { this.exec('ROLLBACK') } catch { /* 已经回滚了 */ }
        throw e
      }
    }
  }
  close() { this.#db.close() }
  loadExtension(file) { this.#db.loadExtension(file) }
  get inTransaction() { return this.#transactionDepth > 0 }
}

class CryptoHasherCompat {
  #hash
  constructor(algorithm) { this.#hash = createHash(algorithm) }
  update(value) { this.#hash.update(value); return this }
  digest(encoding) { return this.#hash.digest(encoding) }
}
function hashData(algorithm, data, encoding) {
  const digest = createHash(algorithm).update(data).digest()
  if (encoding instanceof Uint8Array) { encoding.set(digest); return encoding }
  return encoding === 'hex' ? digest.toString('hex') : digest
}

function installHash(algorithm) {
  class Hash extends CryptoHasherCompat { constructor() { super(algorithm) } }
  Hash.hash = (data, encoding) => hashData(algorithm, data, encoding)
  return Hash
}

/** Mnemopi 的记忆 ID / 缓存键用到这些 Bun 哈希 API；不覆盖真实 Bun */
export function installBunCompat() {
  if (globalThis.Bun) return
  globalThis.Bun = {
    CryptoHasher: CryptoHasherCompat,
    env: process.env,
    SHA256: installHash('sha256'),
    SHA1: installHash('sha1'),
    hash(data) { return createHash('sha256').update(data).digest().readBigUInt64BE(0) },
    spawnSync(command, options) { return nodeSpawnSync(command[0], command.slice(1), options) }
  }
}
