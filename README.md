<p align="center"><img src="build/icon-source.png" width="96" alt="TAVO" /></p>
<h1 align="center">TAVO</h1>
<p align="center"><b>One person, one AI team.</b><br/>A desktop workspace where Claude Code, Codex and other AI agents work side by side on one canvas.</p>
<p align="center"><a href="https://heytavo.dev/en/">Website</a> · <a href="https://heytavo.dev/en/download.html">Download</a> · <a href="https://heytavo.dev/en/manual.html">Manual</a> · <a href="README.zh-CN.md">简体中文</a></p>

![Two AI members working in TAVO: one has delivered, one is reviewing](.github/assets/tavo-en.webp)

When several AI agents are running, the hard part is knowing who is doing what. TAVO puts the chats, files, web pages and progress of each project in one place. Similar products are called ADEs (agent development environments). TAVO also covers the work around the code: copy, images, web pages and documents.

## What you can do

- **Run several agents at once:** Claude Code, Codex, TAVO harness, OpenCode, Kimi Code and goose, with your own accounts.
- **See everything on a canvas:** chats, code, images, web pages and documents sit side by side. Split view, a board and a timeline are there too.
- **Hand a goal to a Bot:** it proposes a plan and, once you confirm, assigns the parts to AI members. It works in its own copy of the code and merges only after you approve.
- **Use your own server:** add a machine by IP and run chats there.
- **Extend it:** add plugins with their own panels and tools.

## Install

Download the app for [macOS 12+ or Windows 10+](https://heytavo.dev/en/download.html). It is free. You pay your AI providers separately.

## Build from source

You need Node.js 22 or later, and Xcode Command Line Tools on macOS.

```bash
git clone https://github.com/tavo-app/tavo.git
cd tavo
npm ci
npm run build
npm run preview
```

If your npm blocks install scripts, Electron downloads the first time you run the app. A source build keeps its data separate from the official app.

`npm run omp:fetch`, `npm run embed:fetch` and `npm run codex:fetch` download the optional TAVO harness engine, the local memory model and Codex.

This repository is a source snapshot of version 0.8.0. It doesn't include the unit tests, mobile app, release tooling or [some assets](ASSETS.md). Most code comments are in Chinese.

## Licence

TAVO is **source-available** under the [Functional Source License 1.1, ALv2 future licence](LICENSE.md):

- You can read, use, change and share the code, including inside your company.
- You can't use it to offer a competing commercial product or service.
- Each version becomes Apache 2.0 two years after its release.

This is a summary, and the licence text is what counts. The TAVO name, logo and characters are [not included](ASSETS.md).

## Get help

Report bugs and ideas in [Issues](https://github.com/tavo-app/tavo/issues). For security problems, follow [SECURITY.md](SECURITY.md) and don't open a public issue.
