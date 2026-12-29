/** JS 里「等退场动画放完再卸载」的计时器用这个，不要再各写各的毫秒数。
 *  与 base.css 的 `--dur-med`（0.24s）同值——令牌迁移把一批 180ms 的退场动画并成了 `--dur-med`，
 *  JS 侧的 180ms 没跟着改，动画放到 75% 元素就被卸载了（发版审查抓到）。durations.test.ts 钉着两边一致。 */
export const DUR_MED_MS = 240
