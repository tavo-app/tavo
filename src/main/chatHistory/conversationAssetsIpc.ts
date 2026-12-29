import { app, nativeImage } from 'electron'
import { stat } from 'node:fs/promises'
import { guardedHandle } from '../ipcGuard'
import { guardPath, guardConversationBoxesFile } from '../fileAccess/fsGuard'
import { sensitiveFileLocation } from '../fileAccess/fsReadGuard.ts'
import { homedir } from 'node:os'
import { applicationHome } from '../appHome.ts'
import { loadProjects } from '../projects/projects'
import { createAssetStore } from './conversationAssetStore.ts'
import { createArchiveDigester, type DigestWorker } from './archiveDigest.ts'
import { createArchiveDigestWorker } from './archiveWorkerHost.ts'
import type { CrewFileRef } from '../../shared/shelfCrew'
import type { AssetFilter } from '../../shared/conversationShelf'
import type { AssetScope, AssetRef, BoxId } from '../../shared/assetTransfer.ts'

/** 这个真实路径能不能交给界面打开：在工作台能碰的根之内，且不是敏感位置（密钥、登录态…）。普通对话与项目 Bot 的协作页签共用 */
export function openableFile(input: string): { ok: boolean; path?: string } {
  const result = guardPath(input)
  return result.ok && !sensitiveFileLocation(result.path, [homedir(), applicationHome()], process.platform)
    ? result
    : { ok: false }
}
let shared: ReturnType<typeof createAssetStore> | undefined
/** 整个进程共用一份（2026-12-23）：电脑面板与手机看同一段对话时，归档只解析一次 */
export function conversationAssets(): ReturnType<typeof createAssetStore> {
  return (shared ??= createAssetStore({
    data: app.getPath('userData'),
    projects: loadProjects,
    boxFile: () => {
      const result = guardConversationBoxesFile()
      return result.ok ? result.path : null
    },
    guard: openableFile,
    read: createArchiveDigester({ createWorker: () => createArchiveDigestWorker({}) as unknown as DigestWorker })
  }))
}
export function registerConversationAssets(): void {
  const store = conversationAssets()
  guardedHandle('assetShelf:crew', (_e, scope: AssetScope) => store.crew(scope))
  guardedHandle('assetShelf:crewFile', (_e, scope: AssetScope, ref: CrewFileRef) =>
    store.crewFile(scope, ref)
  )
  guardedHandle('assetShelf:code', (_e, scope: AssetScope) => store.code(scope))
  // Task 6B (Controller Ruling 1): only a relative path listed in this chat's own code log (see store.codeFile)
  guardedHandle('assetShelf:codeFile', (_e, scope: AssetScope, rel: string) => store.codeFile(scope, rel))
  guardedHandle('assetShelf:codeDiff', (_e, scope: AssetScope, rel: string) => store.codeDiff(scope, rel))
  guardedHandle('assetShelf:usage', (_e, scope: AssetScope) => store.usage(scope))
  guardedHandle('assetShelf:catalog', (_e, scope: AssetScope, offset?: number, filter?: AssetFilter) =>
    store.catalog(scope, offset, filter)
  )
  guardedHandle('assetShelf:boxes', (_e, projectId: string) => store.boxes(projectId))
  guardedHandle('assetShelf:add', (_e, projectId: string, box: BoxId, ref: AssetRef) =>
    store.add(projectId, box, ref)
  )
  // Placing and the shelf's full-screen open share this one channel (2026-12-01: no 'open' purpose any more — nothing is refused
  // by file kind; how a file previews is shared/filePreview.ts previewOf's call in the renderer)
  guardedHandle('assetShelf:resolve', (_e, projectId: string, ref: AssetRef) => store.resolve(projectId, ref))
  guardedHandle('assetShelf:thumbnail', async (_e, projectId: string, ref: AssetRef) => {
    try {
      const r = await store.resolve(projectId, ref, true)
      if (
        !r.ok ||
        r.value.kind !== 'image' ||
        !/\.(png|jpe?g|webp)$/i.test(r.value.path) ||
        (await stat(r.value.path)).size > 12 * 1024 * 1024
      )
        return null
      const thumb = await nativeImage.createThumbnailFromPath(r.value.path, { width: 80, height: 80 })
      return thumb.isEmpty() ? null : thumb.toDataURL()
    } catch {
      return null
    }
  })
}
