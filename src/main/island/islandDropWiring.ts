// 灵动岛投递的接线：把 islandDrop.ts 的流程接到附件暂存、对话、主窗口和麦克风上（2026-12-21）。
//
// 投递复用手机发消息那一整套（session.ts 的 enqueueExternal：忙时排队、闲时当场发），只是来源记成 island：
// 人就在电脑前，不标「手机」。**文件路径不出主进程**：岛页面只有名字和缩略图，对话里画的是附件芯片。
import { app, nativeImage, systemPreferences } from 'electron'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { t } from '../i18n.ts'
import { applicationHome } from '../appHome.ts'
import { getAttachmentService } from '../attachments/runtime'
import { enqueueExternal, noteExternalFirstMessage, phoneCanAttach, readChatView, type ExternalQueueResult } from '../agentChat/session'
import { queryRenderer } from '../phone/server'
import { phoneSendParts } from '../phone/upload'
import { voiceModelsReady } from '../voice/stt'
import type { Attachment } from '../../shared/attachments.ts'
import { classifyKind, composeAttachmentPayload } from '../../shared/attachments.ts'
import { isHostCommand } from '../../shared/hostCommands.ts'
import { newTargetProject, sanitizeTargets } from '../../shared/islandDrop.ts'
import { createIslandDrop, type DeliverResult, type DropHooks, type IslandDrop } from './islandDrop.ts'
import { folderVerdict } from '../fileAccess/projectFolderGuard.ts'
import { folderGuardCtx } from '../projects/projects.ts'
import { folderRefusal, insideProject, inspectDrop, planDrop, promiseDirOf, refusalOf, type DropFilesCtx, type DropItem } from './islandDropFiles.ts'

/** 起一段新对话要等 CLI 起来，比普通问询久 */
const START_TIMEOUT_MS = 30_000

async function thumbOf(file: string, image: boolean): Promise<string | undefined> {
  const img = image && process.platform !== 'linux'
    ? await nativeImage.createThumbnailFromPath(file, { width: 96, height: 96 }).catch(() => null)
    : null
  const got = img && !img.isEmpty() ? img : await app.getFileIcon(file, { size: 'normal' })
  const url = got.isEmpty() ? '' : got.toDataURL()
  return url && url.length < 60_000 ? url : undefined
}

export function createDropWiring(hooks: DropHooks): IslandDrop {
  /** 手上这一批：按拖进来的顺序，副本（暂存好的附件）或原位置 */
  type Held = { copy: Attachment } | { place: DropItem }
  type Sent = Pick<Attachment, 'id' | 'path' | 'name' | 'size' | 'kind'>
  const held = new Map<string, { items: Held[]; created: Map<string, string> }>()
  const ctx = (): DropFilesCtx => ({
    homes: [...new Set([os.homedir(), os.userInfo().homedir, applicationHome()])], platform: process.platform, denyRoots: [app.getPath('userData')],
    folder: (real) => folderRefusal(folderVerdict(real, folderGuardCtx()))
  })
  const say = (e: Extract<ExternalQueueResult, { ok: false }>['error']): string =>
    e === 'desk-command' ? t('island.drop.err.command') : e === 'queue-full' ? t('island.drop.err.queueFull') : e === 'read-only' ? t('island.drop.err.readOnly') : e === 'gone' ? t('island.drop.err.gone') : t('island.drop.err.failed')

  const inPlace = (p: string, name: string, size: number, dir: boolean): Sent =>
    ({ id: '', path: dir ? p + path.sep : p, name: dir ? name + '/' : name, size, kind: dir ? 'other' : classifyKind(name) })
  /** 变成目标对话能用的一批：副本带进它自己的附件目录（只有它的目录 AI 读得到），原位置的再核对一次还在不在。有一个不成就整批不发 */
  const adopt = async (key: string, cwd: string, items: Held[]): Promise<Sent[] | null> => {
    const out: Sent[] = []
    for (const it of items) {
      if ('place' in it) {
        const p = it.place
        if ((await fs.promises.realpath(p.path).catch(() => null)) !== p.path) break
        out.push(inPlace(p.path, p.name, p.size, p.dir))
        continue
      }
      const own = await insideProject(it.copy.srcPath, cwd)
      if (own) { out.push(inPlace(own, it.copy.name, it.copy.size, false)); continue }
      const [r] = (await getAttachmentService().adopt({ key, cwd, items: [{ path: it.copy.path }] })).results
      if (!r?.ok) break
      out.push(r.attachment)
    }
    if (out.length === items.length) return out
    drop(key, out)
    return null
  }
  const drop = (key: string, atts: Sent[]): void => { void getAttachmentService().release(key, atts.flatMap((a) => a.id || [])) }

  const deliver = async (targetId: string, text: string, holdId: string): Promise<DeliverResult> => {
    const h = held.get(holdId)
    if (!h) return { ok: false, error: t('island.drop.err.failed') }
    if (text && isHostCommand(text)) return { ok: false, error: say('desk-command') }
    let nodeId = targetId
    const pid = newTargetProject(targetId)
    if (pid !== null) {
      // 新开的对话只建一次：起会话失败后再点发送，接着用那一个，不在画布上越堆越多
      const made = h.created.get(pid) ?? ((await queryRenderer('createSession', { projectId: pid })) as { nodeId?: string } | null)?.nodeId
      if (!made) return { ok: false, error: t('island.drop.err.create') }
      h.created.set(pid, made)
      nodeId = made
    }
    // 目标的事实在投递这一刻重新问：从选中到点发送之间，它可能启动了、关了、换了会话
    const f = (await queryRenderer('dropResolve', { nodeId })) as { projectId: string; cwd: string; sessionId?: string } | null
    if (!f) return { ok: false, error: say('gone') }
    if (f.sessionId) {
      const can = phoneCanAttach(f.sessionId)
      if (!can.ok) return { ok: false, error: can.error === 'no-key' ? t('island.drop.err.failed') : say(can.error) }
      const atts = await adopt(can.key, f.cwd, h.items)
      if (!atts) return { ok: false, error: t('island.drop.err.files') }
      const r = enqueueExternal(f.sessionId, text, phoneSendParts(text, atts, readChatView(f.sessionId)?.capabilities?.nativeSlash?.map((c) => c.name)), undefined, 'island')
      if (!r.ok) { drop(can.key, atts); return { ok: false, error: say(r.error) } }
      void getAttachmentService().touch(can.key, atts.flatMap((a) => a.id || []))
      return { ok: true, receipt: r.released ? 'sent' : 'queued' }
    }
    const atts = await adopt(nodeId, f.cwd, h.items)
    if (!atts) return { ok: false, error: t('island.drop.err.files') }
    const s = (await queryRenderer('islandStart', { projectId: f.projectId, nodeId, message: composeAttachmentPayload(text, atts) }, START_TIMEOUT_MS)) as { ok: boolean; sessionId?: string; error?: string } | null
    if (!s?.ok || !s.sessionId) { drop(nodeId, atts); return { ok: false, error: s?.error ?? t('island.drop.err.failed') } }
    noteExternalFirstMessage(s.sessionId, text, atts.map((a) => ({ name: a.name, kind: a.kind, size: a.size })))
    return { ok: true, receipt: 'started' }
  }

  return createIslandDrop({
    canStart: hooks.canStart,
    changed: hooks.changed,
    targetsChanged: hooks.targetsChanged,
    voice: hooks.voice,
    failText: () => t('island.drop.err.failed'),
    setTimer: (fn, ms) => { const h = setTimeout(fn, ms); h.unref?.(); return h },
    clearTimer: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
    inspect: (paths, landed) => inspectDrop(paths, landed, ctx(), thumbOf),
    async hold(paths) {
      const id = 'island-' + randomUUID()
      const tmp = fs.realpathSync(os.tmpdir())
      // cwd 给一个不会是项目的目录：项目里的文件也照样拷一份副本 —— 这时还不知道会发给哪个项目
      const plan = await planDrop(paths, true, ctx())
      const items = plan.items.flatMap((i) => i ?? [])
      const copies = items.filter((i) => i.how === 'copy')
      const r = plan.refused || !copies.length ? { results: [] } : await getAttachmentService().stage({ key: id, cwd: path.join(tmp, id), origin: 'drop', items: copies.map((c) => ({ path: c.path })) })
      for (const p of paths) {
        const dir = promiseDirOf(await fs.promises.realpath(p).catch(() => p), tmp)
        if (dir) await fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {})
      }
      if (plan.refused) return { ok: false, refused: plan.refused }
      const bad = r.results.find((x) => !x.ok)
      if (bad && !bad.ok) { void getAttachmentService().releaseKey(id); return { ok: false, refused: refusalOf(bad.code) } }
      const staged = r.results.flatMap((x) => (x.ok ? [x.attachment] : []))
      held.set(id, { items: items.map((i) => (i.how === 'copy' ? { copy: staged.shift()! } : { place: i })), created: new Map() })
      return { ok: true, id }
    },
    discard(id) { held.delete(id); void getAttachmentService().releaseKey(id) },
    targets: async () => sanitizeTargets(await queryRenderer('dropTargets', {})),
    deliver,
    canListen: async () => (process.platform === 'linux' || systemPreferences.getMediaAccessStatus('microphone') === 'granted') && voiceModelsReady()
  })
}
