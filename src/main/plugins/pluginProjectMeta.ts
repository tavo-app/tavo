// 声明了 permissions.project 的插件：宿主怎么把「项目目录」交给它。
//
// 铁律：**宿主是 `_meta.eas` 的唯一写入者**。调用方（shim 转发的 AI 工具调用、面板里渲染层自报的 ctx）
// 带来的任何 `_meta.eas` 都不可信，要么被宿主校验后的值覆盖，要么整个剥掉 —— 绝不原样放行。
//
// 2026-10-08（导演台 D3）：以前 projectParams 校验不过时 `return params`，而 params 里躺着 shim 写进去的
// `_meta.eas.context.cwd`（会话启动目录，没人校验）；面板侧又把渲染层自报的 ctx 整个写进去。
// 插件拿到的是一个「看着像宿主盖过章」的任意目录，导演台还把它收进 verified 集合。
//
// 单独成文件是为了可测：这里不 import electron / fsGuard，校验函数由调用方注入。

export type DirGuard = (target: unknown) => { ok: true; path: string } | { ok: false; error: string }

/** 复制一份 params，去掉 `_meta.eas`；`_meta` 里别的键保留。入参不动，畸形入参不抛。 */
export function stripEasMeta(params: unknown): Record<string, unknown> {
  const p = params && typeof params === 'object' && !Array.isArray(params) ? { ...(params as Record<string, unknown>) } : {}
  if (p._meta === undefined) return p
  const meta = p._meta && typeof p._meta === 'object' && !Array.isArray(p._meta) ? { ...(p._meta as Record<string, unknown>) } : {}
  delete meta.eas
  p._meta = meta
  return p
}

/** 目录要过两道：它本身在 projects.json 的项目根之内，且映射回项目根（worktree → 主工程）后仍在其内。 */
export function resolveProjectRoot(
  project: unknown,
  guard: DirGuard,
  rootOf: (p: string) => string
): { ok: true; path: string } | { ok: false; error: string } {
  const checked = guard(project)
  if (!checked.ok) return checked
  return guard(rootOf(checked.path))
}

/** AI 转发路径：先剥掉带来的 `_meta.eas`，目录校验过了再由宿主写入；过不了就**不给 cwd**，由插件自己报「缺少项目上下文」。 */
export function projectToolParams(
  params: Record<string, unknown>,
  project: unknown,
  guard: DirGuard,
  rootOf: (p: string) => string
): Record<string, unknown> {
  const clean = stripEasMeta(params)
  const root = resolveProjectRoot(project, guard, rootOf)
  if (!root.ok) return clean
  const meta = clean._meta && typeof clean._meta === 'object' ? (clean._meta as Record<string, unknown>) : {}
  return { ...clean, _meta: { ...meta, eas: { context: { cwd: root.path } } } }
}
