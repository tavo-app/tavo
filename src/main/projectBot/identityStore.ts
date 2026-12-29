import {presetBytes, presetForVersion} from './animalAvatars.ts'
import fs from 'node:fs'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { clampName } from '../../shared/names.ts'
import { MAX_BOT_MISSION, MAX_BOT_NAME, MAX_BOT_PROJECT_BRIEF } from '../../shared/projectBot.ts'
import type {
  BotBindingReceipt,
  BotIdentity,
  BotKey,
  BotOrder,
  BotOrderView,
  BotRunKey,
  ProjectBotView
} from '../../shared/projectBot.ts'
import { BotStoreError, directory, fail, optional, publishNew, readOwned, replaceOwned } from './ownedFiles.ts'
export { BotStoreError } from './ownedFiles.ts'

type Project = { id: string; name: string; path: string }
interface RepositoryOptions {
  userData: string
  projects(): readonly Project[]
  knownEngine(cli: string): boolean
  normalizeAvatar?(src: Uint8Array): Uint8Array
}
export const AVATAR_MAX_BYTES = 256 * 1024
const MAX_AVATAR_VERSIONS = 64
const HASH = /^[a-f0-9]{64}$/
const AVATAR_BLOB = /^avatar\.[a-f0-9]{64}\.png$/
const digest = (v: string | Uint8Array) => createHash('sha256').update(v).digest('hex')
type BaseIdentity = Omit<BotIdentity, 'revision' | 'avatarVersion' | 'avatarPreset'>
interface IdentityEdit {
  v: 1
  baseDigest: string
  stamp: string
  name: string
  mission: string
  avatarDigest: string | null
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const ID = /^[a-zA-Z0-9_-]{1,80}$/,
  RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i
function opaque(v: unknown): string {
  return typeof v === 'string' && ID.test(v) && !RESERVED.test(v) ? v : fail('invalid-input')
}
function generated(v: unknown): string {
  return typeof v === 'string' && UUID.test(v) ? v : fail('invalid-input')
}
function object(x: unknown, keys: string[]): Record<string, unknown> {
  if (
    x === null ||
    typeof x !== 'object' ||
    Array.isArray(x) ||
    ![Object.prototype, null].includes(Object.getPrototypeOf(x)) ||
    Object.keys(x).some((k) => !keys.includes(k))
  )
    fail('invalid-input')
  return x as Record<string, unknown>
}
function txt(v: unknown, max: number, allowEmpty = false, multiline = false): string {
  if (
    typeof v !== 'string' ||
    v.length > max ||
    (!allowEmpty && !v.trim()) ||
    (multiline ? /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/ : /[\x00-\x1f\x7f]/).test(v)
  )
    fail('invalid-input')
  return v.trim()
}
function humanName(v: unknown, max: number): string {
  if (typeof v !== 'string' || v.length > 2048) fail('invalid-input')
  return clampName(v, max) || fail('invalid-input')
}
function storedName(v: unknown, max: number): string {
  const normalized = humanName(v, max)
  return normalized === v ? normalized : fail('damaged')
}
function stamp(v: unknown): number {
  return typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : fail('damaged')
}
const json = (x: unknown) => JSON.stringify(x, null, 2) + '\n'
function record<T>(dir: string, name: string, parse: (v: unknown) => T): T {
  const bytes = readOwned(dir, name, 24 * 1024)
  try {
    return parse(JSON.parse(bytes.toString('utf8')))
  } catch {
    return fail('damaged')
  }
}
function binding(input: unknown): BotBindingReceipt {
  const d = object(input, ['parentId', 'members']),
    parentId = opaque(d.parentId)
  if (!Array.isArray(d.members) || !d.members.length || d.members.length > 6) fail('invalid-input')
  const ids = new Set<string>()
  const members = d.members
    .map((x) => {
      const m = object(x, ['batchId', 'taskId']),
        taskId = opaque(m.taskId)
      if (ids.has(taskId) || parentId === taskId) fail('invalid-input')
      ids.add(taskId)
      return { batchId: opaque(m.batchId), taskId }
    })
    .sort((a, b) => (a.taskId < b.taskId ? -1 : a.taskId > b.taskId ? 1 : 0))
  return { parentId, members }
}
export function createBotRepository(o: RepositoryOptions) {
  const root = (create = false) => directory(fs.realpathSync(o.userData), 'bots', create)
  const project = (v: unknown) => {
    const id = opaque(v),
      matches = o.projects().filter((p) => p.id === id)
    if (matches.length !== 1) fail('project-not-found')
    return matches[0]
  }
  function location(key: BotKey) {
    const p = project(key.projectId),
      id = generated(key.botId),
      home = directory(root(), id),
      part = directory(directory(home, 'projects'), p.id)
    record(part, 'project.json', (v) => {
      const d = object(v, ['v', 'botId', 'projectId'])
      if (d.v !== 1 || d.botId !== id || d.projectId !== p.id) fail('damaged')
    })
    return { p, home, part, id }
  }
  function baseIdentity(home: string, id: string): BaseIdentity {
    return record(home, 'identity.json', (v) => {
      const d = object(v, ['v', 'id', 'name', 'mission', 'coordinatorCliId', 'hasAvatar', 'createdAt'])
      if (d.v !== 1 || d.id !== id || typeof d.hasAvatar !== 'boolean') fail('damaged')
      return {
        id,
        name: storedName(d.name, MAX_BOT_NAME),
        mission: txt(d.mission, MAX_BOT_MISSION, true, true),
        coordinatorCliId: opaque(d.coordinatorCliId),
        hasAvatar: d.hasAvatar,
        createdAt: stamp(d.createdAt)
      }
    })
  }
  function projectIdentity(base: BaseIdentity, baseDigest: string, edit?: IdentityEdit): BotIdentity {
    const avatarVersion = edit?.avatarDigest ?? (base.hasAvatar ? 'legacy' : null)
    const avatarPreset = presetForVersion(avatarVersion)
    return {
      ...base,
      ...(avatarPreset ? {avatarPreset} : {}),
      name: edit?.name ?? base.name,
      mission: edit?.mission ?? base.mission,
      hasAvatar: avatarVersion !== null,
      avatarVersion,
      revision: edit ? digest(json(edit)) : baseDigest
    }
  }
  function identityState(home: string, id: string) {
    const base = baseIdentity(home, id), baseDigest = digest(json(base))
    // The create-time record remains readable by older builds. Only this atomic overlay
    // chooses edited text and a previously verified avatar blob; a loose blob is not a save.
    const edit = optional(() => record<IdentityEdit>(home, 'identity-edit.json', (v) => {
      const d = object(v, ['v', 'baseDigest', 'stamp', 'name', 'mission', 'avatarDigest'])
      const avatarDigest = d.avatarDigest
      if (d.v !== 1 || d.baseDigest !== baseDigest ||
        (avatarDigest !== null && (typeof avatarDigest !== 'string' || !HASH.test(avatarDigest)))) fail('damaged')
      return {
        v: 1, baseDigest, stamp: generated(d.stamp),
        name: storedName(d.name, MAX_BOT_NAME), mission: txt(d.mission, MAX_BOT_MISSION, true, true),
        avatarDigest
      }
    }))
    return { base, baseDigest, edit, view: projectIdentity(base, baseDigest, edit) }
  }
  function identity(home: string, id: string): BotIdentity {
    return identityState(home, id).view
  }
  function normalizeAvatar(src: unknown): Uint8Array {
    const normalize = o.normalizeAvatar
    if (!(src instanceof Uint8Array) || !src.length || src.length > AVATAR_MAX_BYTES || !normalize)
      return fail('invalid-avatar')
    const bytes = normalize(src)
    if (!(bytes instanceof Uint8Array) || !bytes.length || bytes.length > AVATAR_MAX_BYTES)
      return fail('invalid-avatar')
    return bytes
  }
  function readAvatarBlob(home: string, hash: string): Uint8Array {
    if (!HASH.test(hash)) return fail('damaged')
    const bytes = readOwned(home, 'avatar.' + hash + '.png', AVATAR_MAX_BYTES)
    if (digest(bytes) !== hash) return fail('damaged')
    return bytes
  }
  function stageAvatarBlob(home: string, bytes: Uint8Array): string {
    const hash = digest(bytes)
    if (!optional(() => readAvatarBlob(home, hash))) {
      if (fs.readdirSync(home).filter(name => AVATAR_BLOB.test(name)).length >= MAX_AVATAR_VERSIONS) fail('context-limit')
      publishNew(home, 'avatar.' + hash + '.png', bytes)
    }
    return hash
  }
  function updateIdentity(input: unknown): BotIdentity {
    const d = object(input, ['projectId', 'botId', 'expectedRevision', 'name', 'mission', 'avatarPng', 'avatarPreset'])
    if (typeof d.expectedRevision !== 'string' || !HASH.test(d.expectedRevision)) return fail('invalid-input')
    const name = humanName(d.name, MAX_BOT_NAME), mission = txt(d.mission, MAX_BOT_MISSION, true, true)
    const l = location(key({ projectId: d.projectId, botId: d.botId }))
    const s = identityState(l.home, l.id)
    if (s.view.revision !== d.expectedRevision) return fail('binding-conflict')
    const prevAvatar = s.edit?.avatarDigest ?? null
    const bytes = presetBytes(d.avatarPreset,d.avatarPng) ?? (d.avatarPng === undefined ? undefined : normalizeAvatar(d.avatarPng))
    const avatarDigest = bytes ? stageAvatarBlob(l.home,bytes) : prevAvatar
    if (s.view.name === name && s.view.mission === mission && prevAvatar === avatarDigest) return s.view
    const next: IdentityEdit = { v: 1, baseDigest: s.baseDigest, stamp: randomUUID(), name, mission, avatarDigest }
    if (s.edit) replaceOwned(l.home, 'identity-edit.json', json(next))
    else publishNew(l.home, 'identity-edit.json', json(next))
    return projectIdentity(s.base, s.baseDigest, next)
  }
  function order(dir: string, id: string, k: BotKey): BotOrder {
    return record(dir, id + '.json', (v) => {
      const d = object(v, ['v', 'id', 'botId', 'projectId', 'title', 'createdAt'])
      if (d.v !== 1 || d.id !== id || d.botId !== k.botId || d.projectId !== k.projectId) fail('damaged')
      return {
        id,
        botId: k.botId,
        projectId: k.projectId,
        title: storedName(d.title, 100),
        createdAt: stamp(d.createdAt)
      }
    })
  }
  function rows(dir: string, k: BotKey): BotOrder[] {
    return fs
      .readdirSync(dir)
      .filter((n) => n.endsWith('.json') && UUID.test(n.slice(0, -5)))
      .map((n) => order(dir, n.slice(0, -5), k))
      .sort((a, b) => b.createdAt - a.createdAt || a.id.localeCompare(b.id))
  }
  function key(input: unknown): BotKey {
    const v = object(input, ['projectId', 'botId'])
    return { projectId: opaque(v.projectId), botId: generated(v.botId) }
  }
  function runKey(input: unknown): BotRunKey {
    const v = object(input, ['projectId', 'botId', 'runId'])
    return { projectId: opaque(v.projectId), botId: generated(v.botId), runId: generated(v.runId) }
  }
  function projectBrief(part: string): string {
    const brief = readOwned(part, 'profile.md', 8192).toString('utf8').trim()
    if (brief.length > MAX_BOT_PROJECT_BRIEF) fail('damaged')
    return brief
  }
  function open(input: unknown): ProjectBotView {
    const k = key(input), l = location(k), brief = projectBrief(l.part)
    return {
      identity: identity(l.home, l.id),
      project: { id: l.p.id, name: l.p.name },
      projectBrief: brief,
      runs: rows(directory(l.part, 'runs'), k)
    }
  }
  // No renderer-provided path or directory creation: edit one verified Bot × project profile.
  function updateProjectBrief(input: unknown): string {
    const d = object(input, ['projectId', 'botId', 'expectedBrief', 'projectBrief'])
    const expected = txt(d.expectedBrief, MAX_BOT_PROJECT_BRIEF, true, true)
    const next = txt(d.projectBrief, MAX_BOT_PROJECT_BRIEF, true, true)
    const l = location(key({ projectId: d.projectId, botId: d.botId }))
    identity(l.home, l.id)
    const current = projectBrief(l.part)
    if (expected !== current) fail('binding-conflict')
    if (next !== current) replaceOwned(l.part, 'profile.md', next + '\n')
    return next
  }
  function list(projectId: unknown): BotIdentity[] {
    const p = project(projectId),
      base = optional(() => root())
    if (!base) return []
    const out: BotIdentity[] = []
    for (const botId of fs.readdirSync(base).filter((s) => UUID.test(s))) {
      const home = directory(base, botId),
        parts = directory(home, 'projects')
      if (!optional(() => directory(parts, p.id))) continue
      const loc = location({ projectId: p.id, botId })
      out.push(identity(loc.home, botId))
    }
    return out.sort((a, b) => b.createdAt - a.createdAt || a.id.localeCompare(b.id))
  }
  function create(input: unknown): ProjectBotView {
    const d = object(input, ['projectId', 'name', 'mission', 'coordinatorCliId', 'projectBrief', 'avatarPng', 'avatarPreset'])
    const p = project(d.projectId),
      name = humanName(d.name, MAX_BOT_NAME),
      mission = txt(d.mission, MAX_BOT_MISSION, true, true),
      engine = opaque(d.coordinatorCliId),
      brief = txt(d.projectBrief === undefined ? '' : d.projectBrief, MAX_BOT_PROJECT_BRIEF, true, true)
    if (!o.knownEngine(engine)) fail('engine-unknown')
    const preset = presetBytes(d.avatarPreset,d.avatarPng)
    const avatar = d.avatarPng === undefined ? undefined : normalizeAvatar(d.avatarPng)
    const base = root(true),
      id = randomUUID(),
      home = path.join(base, id),
      stage = fs.mkdtempSync(path.join(base, '.create-'))
    try {
      const part = directory(directory(stage, 'projects', true), p.id, true)
      directory(part, 'runs', true)
      publishNew(
        stage,
        'identity.json',
        json({ v: 1, id, name, mission, coordinatorCliId: engine, hasAvatar: !!avatar, createdAt: Date.now() })
      )
      if (avatar) publishNew(stage, 'avatar.png', avatar)
      if (preset) {
        const baseDigest = digest(json(baseIdentity(stage,id)))
        const edit:IdentityEdit={v:1,baseDigest,stamp:randomUUID(),name,mission,avatarDigest:stageAvatarBlob(stage,preset)}
        publishNew(stage,'identity-edit.json',json(edit))
      }
      publishNew(part, 'project.json', json({ v: 1, botId: id, projectId: p.id }))
      publishNew(part, 'profile.md', brief + '\n')
      if (fs.lstatSync(home, { throwIfNoEntry: false })) fail('storage-failed')
      fs.renameSync(stage, home)
    } catch (e) {
      fs.rmSync(stage, { force: true, recursive: true })
      throw e
    }
    return open({ projectId: p.id, botId: id })
  }
  function createRun(input: unknown): BotOrder {
    const d = object(input, ['projectId', 'botId', 'title']),
      k = { projectId: opaque(d.projectId), botId: generated(d.botId) },
      title = humanName(d.title, 100)
    const l = location(k)
    identity(l.home, l.id)
    const r: BotOrder = { ...k, id: randomUUID(), title, createdAt: Date.now() }
    publishNew(directory(l.part, 'runs'), r.id + '.json', json({ v: 1, ...r }))
    return r
  }
  function orderAt(k: BotRunKey) {
    const l = location(k)
    identity(l.home, l.id)
    const dir = directory(l.part, 'runs')
    return { dir, r: order(dir, k.runId, k) }
  }
  function readBinding(dir: string, k: BotRunKey): BotBindingReceipt | undefined {
    return optional(() =>
      record(dir, k.runId + '.binding.json', (v) => {
        const d = object(v, ['v', 'projectId', 'botId', 'runId', 'receipt'])
        if (d.v !== 1 || d.projectId !== k.projectId || d.botId !== k.botId || d.runId !== k.runId) fail('damaged')
        return binding(d.receipt)
      })
    )
  }
  function readRun(raw: unknown): BotOrderView {
    const k = runKey(raw),
      { dir, r } = orderAt(k),
      b = readBinding(dir, k)
    return b ? { ...r, evidence: 'requires-recheck', binding: b } : { ...r, evidence: 'unbound' }
  }
  // Main-only. A saved reference is history, never an executable permission.
  function keepBinding(raw: unknown, input: unknown): void {
    const k = runKey(raw),
      next = binding(input),
      { dir } = orderAt(k),
      prior = readBinding(dir, k)
    if (prior) {
      if (json(prior) !== json(next)) fail('binding-conflict')
      return
    }
    publishNew(dir, k.runId + '.binding.json', json({ v: 1, ...k, receipt: next }))
  }
  function avatar(raw: unknown): Uint8Array | null {
    const k = key(raw),
      l = location(k)
    const version = identity(l.home, l.id).avatarVersion
    if (version === null) return null
    return new Uint8Array(version === 'legacy' ? readOwned(l.home, 'avatar.png', AVATAR_MAX_BYTES) : readAvatarBlob(l.home, version))
  }
  function identityFor(raw: unknown): BotIdentity {
    const k = key(raw),
      l = location(k)
    return identity(l.home, l.id)
  }
  // Main-only: private Bot data, never a path supplied by (or returned to) a renderer.
  function projectPartition(raw: unknown): string {
    const l = location(key(raw))
    identity(l.home, l.id)
    return l.part
  }
  function conversationDirectory(raw: unknown, create = false): string | undefined {
    const part = projectPartition(raw)
    return create ? directory(part, 'conversations', true) : optional(() => directory(part, 'conversations'))
  }
  return { list, create, open, updateProjectBrief, updateIdentity, createRun, readRun, keepBinding, avatar, identityFor, projectPartition, conversationDirectory }
}
export type BotRepository = ReturnType<typeof createBotRepository>
