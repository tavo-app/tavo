<p align="center"><img src="build/icon-source.png" width="96" alt="TAVO" /></p>
<h1 align="center">TAVO</h1>
<p align="center"><b>一个人，一支 AI 团队。</b><br/>一个桌面工作台，让 Claude Code、Codex 等多个 AI 在同一张画布上分工干活。</p>
<p align="center"><a href="https://heytavo.dev/">官网</a> · <a href="https://heytavo.dev/download.html">下载</a> · <a href="https://heytavo.dev/manual.html">使用手册</a> · <a href="README.md">English</a></p>

![TAVO 里两位 AI 分工：一位已交付，一位在复核](.github/assets/tavo-zh.webp)

同时开好几个 AI 干活，难的是记住谁在做什么。TAVO 把每个项目的对话、文件、网页和进度放到一起。和它相似的产品叫 ADE（智能体开发环境）；TAVO 还管代码以外的活：文案、图片、网页和文档。

## 能做什么

- **同时用多个 AI**：Claude Code、Codex、TAVO harness、OpenCode、Kimi Code、goose，用你自己的账号。
- **都摆在一张画布上**：对话、代码、图片、网页、文档并排放，也有分屏、看板和时间线。
- **把目标交给 Bot**：它先拆好分工，你确认后再派给几个 AI 成员。它在单独的一份代码里改，你同意了才合并。
- **用自己的服务器**：填 IP 接入一台机器，让对话在上面跑。
- **可以扩展**：插件能带自己的面板和工具。

## 安装

下载 [macOS 12 以上或 Windows 10 以上](https://heytavo.dev/download.html)的安装包。免费使用，AI 的费用由你自己的账号付给各家。

## 从源码构建

需要 Node.js 22 以上；macOS 还需要 Xcode 命令行工具。

```bash
git clone https://github.com/tavo-app/tavo.git
cd tavo
npm ci
npm run build
npm run preview
```

如果你的 npm 不允许安装脚本，第一次启动时会先下载 Electron。源码版的数据和官方安装包分开存放。

`npm run omp:fetch`、`npm run embed:fetch`、`npm run codex:fetch` 分别下载可选的 TAVO harness 引擎、本地记忆模型和 Codex。

这个仓库是 0.8.0 版的源码快照，不含单元测试、手机 App、发版工具和[一部分素材](ASSETS.md)。

## 许可

TAVO **源码公开**，使用 [Functional Source License 1.1（两年后转 Apache 2.0）](LICENSE.md)：

- 可以看、用、改、分享代码，公司内部也可以用。
- 不可以拿它做和 TAVO 竞争的商业产品或服务。
- 每个版本发布满两年，自动变成 Apache 2.0。

以上是概括，以许可原文为准。TAVO 的名称、标志和角色形象[不在许可范围内](ASSETS.md)。

## 反馈

问题和建议发到 [Issues](https://github.com/tavo-app/tavo/issues)。安全问题请按 [SECURITY.md](SECURITY.md) 私下报告，不要公开发 issue。
