// **测试专用**：对源码文本做断言时用的两个小工具（去注释、取一段花括号）。产品代码不引它。
// 给 lanFollowWiring.test.ts（电脑端局域网口的接线）和 iosRouteWiring.test.ts（App 选路的接线）共用——
// 这类测试钉的是「接没接对」：接错了不会报错，只会悄悄变成另一种行为，而且真机验收未必碰得到那条路。
import assert from 'node:assert/strict'

/**
 * 去掉注释再看：注释里写着「别走 stop → start」「绝不绑 0.0.0.0」，不能把它们当成代码。
 * 按行走一个小状态机：块注释（可以跨行，里面的行不要求以 * 开头）、整行的 //、行尾的 //（前面要有空白，`http://` 不会被误伤）。
 * 块注释的开头只认「行首或空白之后的 /*」——server.ts 里有 'image/*' 这样的字符串，不能当成注释开头
 *（第一版用「从 /* 删到 *\/」的整段正则，就把后面的代码一起吃掉了）。Swift 的 `///` 文档注释也是整行的 //，同样去掉。
 */
export function code(s: string): string {
  let inBlock = false
  return s
    .split('\n')
    .map((line) => {
      let l = line
      if (inBlock) {
        const end = l.indexOf('*/')
        if (end < 0) return ''
        l = l.slice(end + 2)
        inBlock = false
      }
      for (;;) {
        const m = /(^|\s)\/\*/.exec(l)
        if (!m) break
        const start = m.index + m[1].length
        const end = l.indexOf('*/', start + 2)
        if (end < 0) { l = l.slice(0, start); inBlock = true; break }
        l = l.slice(0, start) + l.slice(end + 2)
      }
      if (l.trimStart().startsWith('//')) return ''
      return l.replace(/\s\/\/[^\n]*$/, '')
    })
    .join('\n')
}

/**
 * 从 `head` 第一次出现的地方起，取它后面第一对花括号包着的那一段（含花括号）。`tail` = 这一段应该以什么结尾：
 * 数花括号不认字符串和正则，万一里面有不成对的花括号会截错地方——截短了的话「里面不许出现某某」这类断言会假绿，所以每次都核对结尾。
 */
export function block(src: string, head: string, tail: RegExp): string {
  const at = src.indexOf(head)
  assert.ok(at >= 0, `源码里找不到：${head}`)
  const open = src.indexOf('{', at + head.length - 1)
  assert.ok(open >= 0, `${head} 后面没有花括号`)
  let depth = 0
  for (let i = open; i < src.length; i++) {
    if (src[i] === '{') depth++
    else if (src[i] === '}' && --depth === 0) {
      const out = src.slice(open, i + 1)
      assert.match(out, tail, `${head} 这一段截得不对（结尾对不上）`)
      return out
    }
  }
  assert.fail(`${head} 的花括号没配上`)
}
