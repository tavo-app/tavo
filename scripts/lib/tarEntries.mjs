// `tar -t` 输出的解析与安全检查（scripts/fetch-codex.mjs 用；运行时的同类检查在 src/main/cliUpdates/packages.ts 的 safeArchiveEntries）。
//
// 为什么单独成文件：Windows 自带的 tar.exe（bsdtar）往管道里写列表是 \r\n 结尾，
// 按 '\n' 切会把 \r 留在每条路径末尾，"控制字符"那条检查就把几乎所有条目都当成异常路径——
// 0.4.132 发版前的 Windows 预跑在 codex:fetch 这一步为此失败（"压缩包里有越界或异常路径"），
// 而 Mac 上的 tar 只写 \n，本机复现不了，所以要有单测钉住。

/** `tar -t` 的输出 → 条目列表（兼容 \n 与 \r\n） */
export function parseTarList(text) {
  return String(text).split(/\r?\n/).filter(Boolean)
}

/** 第一条不合规的条目；全部合规返回 null。规则：必须在 package/ 下、不含 ..、没有反斜杠与控制字符；空列表也算异常 */
export function firstUnsafeEntry(list) {
  if (!list.length) return '(空列表)'
  return list.find((p) => !p.startsWith('package/') || p.includes('\\') || p.split('/').includes('..') || /[\x00-\x1f]/.test(p)) ?? null
}
