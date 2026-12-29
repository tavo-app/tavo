// 行业词包：每个行业一份 JSON（词与文案）+ 一组演示，选到才加载。加一个行业 = 加一份 JSON、一份演示、这里一行。
import type { DictDomain } from '../dictViews.ts'
import type { Demo, Kit } from './kit.ts'
import type { Lab, UnitLab } from './lab.ts'

export interface DomainTerm {
  id: string
  /** 它的位置标在哪幅画面上 */
  scene: string
  zh: string
  en: string
  alias: string[]
  /** 用户可能怎么形容它（只用来搜） */
  plain: string
  /** 一眼看懂的一句话 */
  say: { zh: string; en: string }
  /** 引用时发给 AI 的说明 */
  def: { zh: string; en: string }
  /** 这个词的出处（核对用，不显示） */
  src: string
  /** 在总图里的位置 [x, y, 宽, 高]；没有 = 这个词不是画面里的一块 */
  spot?: Box
}
type Box = [number, number, number, number]
/** 画面上的一个分区。点它不插入任何东西，只是钻进去看里面的词 */
export interface DomainZone {
  id: string
  zh: string
  en: string
  /** 在画面上的位置，可以有几处（导航 = 小地图 + 罗盘 + 路标）；没有 = 这一类不是画面里的一块，只在右边列出 */
  boxes?: Box[]
  /** 里面的词；和 scene 二选一 */
  terms?: string[]
  /** 里面还有一幅画面（打击感） */
  scene?: string
}
export interface DomainScene { id: string; zh: string; en: string; zones: DomainZone[] }
/** 做法的一条。kind：spec 公开规范 / stat 统计 / common 常见做法 —— 三种可信度不同，界面上分开标 */
export interface UnitStep { phase: 'decide' | 'build' | 'check'; kind: 'spec' | 'stat' | 'common'; zh: string; en: string; src: [string, string]; url: string; /** 对错对照页用：短名字 + 哪张对照图 */ name?: { zh: string; en: string }; pair?: string }
/** 单元 = 能单独拿来设计的一块。键是词条 id：在分区里点这个词不是引用，是再钻一层 */
export interface DomainUnit { styles: string[]; parts: string[]; steps: UnitStep[]; /** 「怎么做」页的旋钮；没有 = 次要单元，那一页是对错对照，每条 step 都要有 name 和 pair */ lab?: UnitLab }
export interface DomainPack {
  id: string
  /** 第一幅 = 一进来看到的大画面 */
  scenes: DomainScene[]
  terms: DomainTerm[]
  units?: Record<string, DomainUnit>
  /** 画面里的字：[中文, 英文] */
  labels: Record<string, [string, string]>
}
export interface Domain { pack: DomainPack; demos: Record<string, Demo>; overview: Record<string, (k: Kit) => string>; /** 单元 id → 「怎么做」的活画面 */ labs: Record<string, Lab>; /** 对错对照图 */ pairs: Record<string, Demo> }

const LOAD: Record<Exclude<DictDomain, 'ui'>, () => Promise<Domain>> = {
  game: async () => {
    const [pack, hud, map, lab, combat, labs, feedback, status, way, feed, feel, hit] = await Promise.all([import('./game.json'), import('./gameHud.ts'), import('./gameMinimap.ts'), import('./gameMinimapLab.ts'), import('./gameCombat.ts'), import('./gameCombatLab.ts'), import('./gameFeedback.ts'), import('./gameStatus.ts'), import('./gameWay.ts'), import('./gameFeed.ts'), import('./gameHitLab.ts'), import('./gameHit.ts')])
    return { pack: pack.default as unknown as DomainPack, demos: { ...hud.HUD, ...map.MINIMAP, ...combat.HEALTH, ...combat.AIM, ...combat.SKILL, ...feedback.DAMAGE, ...feedback.QUEST, ...status.STATUS, ...status.DIRECTION, ...status.FOE, ...way.WAY, ...feed.FEED, ...feed.LAYOUT, ...hit.HIT, ...feel.FEEL }, overview: { hud: hud.hudOverview, hit: hit.hitOverview }, labs: { minimap: lab.minimapLab, 'health-bar': labs.healthLab, crosshair: labs.crosshairLab, hotbar: labs.hotbarLab, 'impact-feel': feel.feelLab }, pairs: { ...feedback.PAIRS, ...status.PAIRS2, ...way.PAIRS3, ...feed.PAIRS4 } }
  },
  finance: async () => {
    const [pack, k] = await Promise.all([import('./finance.json'), import('./financeK.ts')])
    return { pack: pack.default as unknown as DomainPack, demos: k.KLINE, overview: { kline: k.klineOverview }, labs: {}, pairs: {} }
  }
}
export const loadDomain = (d: Exclude<DictDomain, 'ui'>): Promise<Domain> => LOAD[d]()
