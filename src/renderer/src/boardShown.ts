// 「画板出来了」：启动动画等的就是这一下（main/startupIntro/startupIntro.ts 收）。
// 不用 perfStartupMark 那个「第一次空闲」：读画板存档的间隙界面也会空闲，那时画板还没出来。
let told = false

/** 画板存档读完后调（读失败也调：没有东西可等了）。等它真的画到屏幕上才报，只报一次 */
export function announceBoardShown(): void {
  if (told) return
  told = true
  // 第一帧把节点挂上去，第二帧开始时上一帧已经画完；节点多、卡多久就自然晚多久
  requestAnimationFrame(() => requestAnimationFrame(() => {
    // 顺带报一句 TAVO 指针是不是真的在用（开关、触控、高对比都算在样式里了）：不在用就不变成指针
    window.api.perf.boardShown(getComputedStyle(document.body).cursor.includes('url('))
  }))
}
