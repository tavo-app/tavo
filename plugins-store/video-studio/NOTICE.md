# 视频导演台 · 第三方声明 / Third-party notices

## 随插件分发的代码 / Bundled code

| 组件 | 版本 | 许可 | 位置 |
|---|---|---|---|
| mp4-muxer（Vanilagy） | 5.2.2 | MIT | `vendor/mp4-muxer.js`（原样）与 `vendor/mp4-muxer.min.js`（同一份经 esbuild `--minify` 生成，面板内联用的是它），许可原文 `vendor/mp4-muxer.LICENSE` |

## 吸收的数值与思路（未复制代码）/ Values and ideas adopted (no code copied)

| 来源 | 许可 | 用在哪 |
|---|---|---|
| Material Design 3 motion tokens（Google） | Apache-2.0 | `lib/engine/ease.mjs` 的 emphasized / decelerate / accelerate 曲线 |
| Carbon Design System motion（IBM） | Apache-2.0 | `lib/engine/ease.mjs` 的 productive / expressive 曲线 |
| JIZURA（852wa） | MIT | 入场 / 停留 / 出场的时间占比、逐字错开铺在入场前 45–62%（`lib/catalog.mjs` 的 `SPEC`） |
| Fluent UI motion、react-spring、Magic UI、motion-primitives | MIT | 情绪 → 时长 / 弹性 / 错开 的取值区间（`lib/engine/mood.mjs`） |
| EBU R95 | 标准 | 标题安全区 5%、动作安全区 3.5% |
| WCAG 2.x | 标准 | 对比度 4.5:1 / 3:1、闪烁 ≤3 次/秒 |

## 未使用 / Not used

GSAP、Remotion、react-bits、animate.css 的代码一概未打包、未依赖（许可限制见 `docs/video-plugin/research/03-emotion-motion.md`）。

## 字体 / Fonts

插件不带字体，使用系统字体（PingFang SC / SF Pro / Helvetica 等）；在别的电脑上渲染，字形可能不同。
The plugin ships no fonts and uses system fonts; glyphs may differ on another computer.
