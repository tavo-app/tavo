// 面板数据目录里那个文件到底在哪、能不能给（2026-11-13，P2）。**两个表面唯一的一份实现。**
//
// 词法那一半在 `shared/panelDataUrl.ts`（纯字符串，裸 node 可测）；这里是 fs 那一半。
// 原来只有电脑那条路（`pluginHost` 的 `eas-plugin://` 协议处理）有这段，手机接上来的时候
// **没有照抄一份** —— 抄一份就意味着以后补一道闸要记得补两处，漏哪处哪处就是洞。
//
// 闸门一个都不能省（来源：03b「面板的只读静态资源通道」）：
//   · base 先 `realpath`：数据目录可能在带软链的路径上（HOME 是软链的机器很常见），不先解析会把合法文件判成越界；
//   · 末节点 `lstat` 拒符号链接：`realpath` 后的包含判断能挡「指到目录外」，这一道挡的是「指到目录内的别处」；
//   · `realpath` 之后必须仍落在 base 内；
//   · 必须是普通文件；
//   · 超 `PANEL_DATA_MAX_BYTES` 回 413。
import fs from 'node:fs'
import path from 'node:path'
import { PANEL_DATA_MAX_BYTES, panelDataContentType } from '../../shared/panelDataUrl.ts'

export type PanelDataFile =
  | { ok: true; path: string; size: number; dev: number; ino: number; mtimeMs: number; contentType: string }
  /** 403=越界 / 软链；404=不在 / 不是普通文件；413=太大 */
  | { ok: false; status: 403 | 404 | 413 }

/** 解析 `<插件数据目录>/<rel…>`，过完全部闸门才回 ok。`rel` 必须已经过 `panelDataRelPath` 的词法检查。 */
export function resolvePanelDataFile(baseDir: string, rel: readonly string[]): PanelDataFile {
  try {
    const base = fs.realpathSync(baseDir)
    const target = path.join(base, ...rel)
    if (fs.lstatSync(target).isSymbolicLink()) return { ok: false, status: 403 }
    const real = fs.realpathSync(target)
    if (real !== base && !real.startsWith(base + path.sep)) return { ok: false, status: 403 }
    const st = fs.statSync(real)
    if (!st.isFile()) return { ok: false, status: 404 }
    if (st.size > PANEL_DATA_MAX_BYTES) return { ok: false, status: 413 }
    return {
      ok: true,
      path: real,
      size: st.size,
      dev: Number(st.dev),
      ino: Number(st.ino),
      mtimeMs: st.mtimeMs,
      contentType: panelDataContentType(real)
    }
  } catch {
    // 不存在 / 读不了 / 路径里有一截不是目录 —— 一律 404，不把 errno 告诉面板
    return { ok: false, status: 404 }
  }
}
