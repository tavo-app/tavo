// PDF 按块懒取（文件预览适配器 Task 6）。为什么不直接把 easview 地址交给 pdf.js：pdf.js 只对 http(s) 用 fetch 与 Range
// （isValidFetchUrl），别的协议落到 PDFNetworkStream——一次不带 Range 的 XHR、responseType arraybuffer，300MB 的 PDF 会整份读进内存。
// 所以这里自己实现 pdf.js 的 PDFDataRangeTransport：先取头 64 KiB（fetchInitial），之后 pdf.js 要哪段就 fetch 哪段（带 Range，
// easview 的 f 路由回 206 + Content-Range，Task 0 实测 RANGE=yes）。配合 disableAutoFetch + disableStream，只读看到的页用到的块。
// 文件在查看期间被改写（导出工具重新生成 PDF 很常见）：后面的块就来自另一份文件。两层拦（评审裁定 T6-1）——
//   主进程会话开页时钉住主文件身份（dev / ino / size / mtime），之后对不上的请求一律 404（原地改写、原子替换、删掉都算）；
//   这里再核每一块的 Content-Range 总长必须等于开的时候的长度。开好之后的 404 与总长不符都报 FileChangedException（→ changed，
//   宿主提示「文件已更改」、重新领票打开），**不把那段字节交给 pdf.js**。头一块的 404 还是 missing（开页那一刻文件就没了；
//   也可能是开页那一刻文件正在被写——身份已经和开页时钉的对不上——重开即可）。
// 失败当场经 onFail 报给页面：pdf.js 的范围传输没有出错回调，不报的话页面一直等。基类与 fetch 都由调用方给（node 里测，transport.test.mjs）。

/** 头一块的大小 = 页面传给 pdf.js 的 rangeChunkSize。 */
export const INITIAL_CHUNK = 65536

/** `bytes <start>-<end>/<total>` → 数字；格式不对、end < start、end 越过 total → null。 */
export function parseContentRange(h) {
  const m = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(typeof h === 'string' ? h : '')
  if (!m) return null
  const start = Number(m[1]), end = Number(m[2]), total = Number(m[3])
  if (end < start || end >= total) return null
  return { start, end, total }
}

/** pdf.js 给的 end 不含、HTTP 的含。 */
export const rangeHeader = (begin, end) => `bytes=${begin}-${end - 1}`

/** 与 pdf.js 6 的 ResponseException 同形（name / status / missing），classifyPdfError 一并认。 */
function responseError(status, why = '') {
  const e = new Error(`easview responded ${status}${why ? ': ' + why : ''}`)
  e.name = 'ResponseException'
  e.status = status
  e.missing = status === 404
  return e
}

/** 文档已经打开、之后文件变了（classifyPdfError → changed）：会话钉住的主文件身份对不上（404 / 410），或某块的总长和开的时候不一样。 */
function fileChanged(status, why) {
  const e = new Error(`file changed since the document was opened (${why})`)
  e.name = 'FileChangedException'
  e.status = status
  return e
}

const defaultFetch = (...a) => globalThis.fetch(...a)

/**
 * 头一块：文件比一块大 → `Range: bytes=0-65535`（206 → 总长以 Content-Range 为准，领票之后文件变了也不信页面 config 的 size）；
 * 不比一块大 → 整份一次取完。服务器无视 Range 回 200 整份 → 也照收（退化成整读，不出错）。回 { length, initial, done }。
 */
export async function fetchInitial(url, size, fetchImpl = defaultFetch) {
  const ranged = size > INITIAL_CHUNK
  const r = await fetchImpl(url, ranged ? { headers: { Range: rangeHeader(0, INITIAL_CHUNK) } } : {})
  if (r.status === 206) {
    const cr = parseContentRange(r.headers.get('content-range'))
    const initial = new Uint8Array(await r.arrayBuffer())
    if (!cr || cr.start !== 0 || initial.length !== cr.end + 1) throw responseError(206, 'bad Content-Range')
    return { length: cr.total, initial, done: initial.length >= cr.total }
  }
  if (r.status === 200) {
    const initial = new Uint8Array(await r.arrayBuffer())
    return { length: initial.length, initial, done: true }
  }
  throw responseError(r.status)
}

/**
 * 造一个 Base（pdf.js 的 PDFDataRangeTransport）的子类实例：requestDataRange(begin, end) → fetch 那一段 → onDataRange(begin, 字节)。
 * 回 404 / 410（会话钉的文件身份对不上）或 Content-Range 总长 ≠ 开的时候的长度 → FileChangedException；别的非 206、起点不对、
 * 长度不对 → ResponseException。都不把字节交给 pdf.js。失败只报一次；abort 之后什么都不交、不报、不再取。
 * pdf.js 已经不要这一段了（读取器没了，onDataRange 抛断言）不算文件出错。stats() → { requests, bytes } 给验收看。
 */
export function createRangeTransport(Base, { url, length, initial, done, fetchImpl = defaultFetch, onFail }) {
  class EasviewRangeTransport extends Base {
    #ctls = new Set()
    #aborted = false
    #failed = false
    #stats = { requests: 0, bytes: 0 }

    requestDataRange(begin, end) {
      if (this.#aborted) return
      const ctl = new AbortController()
      this.#ctls.add(ctl)
      this.#stats.requests++
      const want = Math.min(end, this.length) - begin
      fetchImpl(url, { headers: { Range: rangeHeader(begin, begin + want) }, signal: ctl.signal })
        .then(async (r) => {
          if (r.status === 404 || r.status === 410) throw fileChanged(r.status, 'range ' + begin)
          if (r.status !== 206) throw responseError(r.status, 'range ' + begin)
          const cr = parseContentRange(r.headers.get('content-range'))
          if (cr && cr.total !== this.length) throw fileChanged(206, `total ${cr.total} ≠ ${this.length}`)
          const bytes = new Uint8Array(await r.arrayBuffer())
          if (!cr || cr.start !== begin || bytes.length !== want) throw responseError(206, 'bad range ' + begin)
          return bytes
        })
        .then(
          (bytes) => {
            if (this.#aborted) return
            this.#stats.bytes += bytes.length
            try {
              this.onDataRange(begin, bytes)
            } catch {
              // pdf.js 那头的读取器已经取消了（滚走 / 文档销毁），这段没人要了
            }
          },
          (e) => {
            if (this.#aborted || e?.name === 'AbortError' || this.#failed) return
            this.#failed = true
            onFail(e)
          }
        )
        .finally(() => this.#ctls.delete(ctl))
    }

    abort() {
      this.#aborted = true
      for (const c of this.#ctls) c.abort()
      this.#ctls.clear()
      super.abort?.()
    }

    stats() {
      return { ...this.#stats }
    }
  }
  return new EasviewRangeTransport(length, initial, done)
}
