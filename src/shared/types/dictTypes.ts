/** 用户自建词条。
 *
 *  钩子只负责发现「用了但词典没收录」的术语并记进待办；条目本身由 agent 补全，
 *  经 dict_add 校验后写入，**字段和内置的 242 条完全一致**——
 *  半截词条（只有英文名、没解释没图）混在里面既难看也没用，那是上一版的教训。 */
export interface UserTerm {
  id: string
  en: string
  zh: string
  /** 必须落在内置四类里，自建词条不另开分类。
   *  **老字段，保留** —— 用户机器上已装的 skill 还在按它写（它们只会写前三个，
   *  加第四个不影响它们：校验是白名单，只放宽不收紧）。
   *  `backend` 是 2026-09-04 加的：后端词条硬塞进 interaction/motion/visual
   *  任何一个都是假话，而这个值会显示在胶囊的色点上。 */
  category: 'interaction' | 'motion' | 'visual' | 'backend'
  /** 二级分类（2026-08-31）。**可选** —— 强制必填会让已装的老 skill 一调就被拒。
   *  给了就必须是 shared/dictTaxonomy.ts 里真实存在的一对；没给就落到界面的「未分类」。 */
  cat1?: string
  cat2?: string
  /** 区块标签（2026-09-04）：这条手法适合用在页面的哪一块。**可选**，
   *  且和 cat1/cat2 正交 —— 一条词条可以属于 0~3 个区块。
   *  合法值见 shared/dictBlocks.ts；**加了这个字段就必须同步 dict.ts 的
   *  readUser() 白名单**，否则每加一条新词会把已有条目的它洗掉一遍。 */
  blocks?: string[]
  keywords: string[]
  logic: string
  /** 点击后挂成 chip、发送时展开的完整提示词。可选，但没有它点下去只能插解释 */
  prompt?: string
  /** 演示缩略图（内联 SVG，写入前已清洗） */
  svg: string
  /** 第一次遇到的日期 */
  firstSeen: string
  /** 在哪个项目里遇到的 */
  project: string
}
