import { createHash } from 'node:crypto'

// Only a byte-identical historical factory prompt is migrated, never a user's edited/empty contract.
// 每个 id 一组 sha256：出厂契约每改一版，把**改之前那版**的指纹追加进对应的数组。
// 漏了的后果是存过档的用户继续用旧契约，没有任何报错（roleFactoryUpgrade.test.ts 第一条拿改名前的出厂快照钉着）。
// 每组里靠后的那个、以及 builder / prototyper / writer 三行，是 0.6.0 版（2026-11-26 改名之前）的出厂契约。
const previous: Record<string, readonly string[]> = {
  e2e: ['a5cb4fa1da07d24f58aeab294a549bfc03b7bc1f1d6dd5a765a69688dc64b2ac', '698d293fd7da4c8bd9563b4058071148bc49164cea5ce5af378e4c7c053f38e2'],
  scout: ['7f718eb021bd08f55e75abab3b069c209b54688f8b8ea991764bd8deaeea3670', '7153364e6e7b4680d70ef4959d8c71556212cd2fc66a8613ceac17fae3115546'],
  builder: ['c27c95e05dde8c7388d27da30b7f85d0750790dba8a30533af3ef3cd2995ef60'],
  inspector: ['268019cff153159c86e798ead8adfe6e8158fcbfea30ba869b920bb82ee6d563'],
  merger: ['800d7ede9a3d4ac3abb0ecd20628312b6d2ca97e6f878502005ee3eaab9a9ce9', 'd009d7de8c5614873b78e99ca4159955a1b4b2021aa1222689047b04c12e9536'],
  prototyper: ['c3610f6518770f62683746339a26c73878f3a9280c7075c5829270101f2ff16f'],
  writer: ['cf43815989bf3f142c255257bd27e7ae54b1b78417731e68f4f5d77539e2403b']
}

export function upgradeFactoryContract(id: string, saved: string, current: string): string {
  if (saved === current || !Object.hasOwn(previous, id)) return saved
  return previous[id]!.includes(createHash('sha256').update(saved).digest('hex')) ? current : saved
}
