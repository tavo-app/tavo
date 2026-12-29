# 安全政策 / Security Policy


## 中文

### 如何报告漏洞

请**不要**在公开的 issue、社交媒体或群里披露安全问题。发邮件到 biily786063474@gmail.com，标题以 `[Security]` 开头，并尽量包含：

- 受影响的版本（软件内“关于”页，或安装包文件名）和系统（macOS / Windows，版本号）；
- 复现步骤或概念验证（最小即可）；
- 你认为的影响范围（例如：读取项目外文件、绕过审批、泄露密钥柜内容、远程触发代码执行）。

如果需要加密沟通，请在首封邮件里说明，我们会提供公钥。

### 我们的响应承诺

收到报告后，我们在 3 个工作日内确认收到并给出初步评估；确认的问题会在修复发布后（或协商好的披露日期）致谢报告者，除非你希望匿名。

### 范围

在范围内：

- TAVO 桌面软件（macOS、Windows）及其随包附带的组件；
- 手机连接 / 中转隧道服务（`eas.biily.top:8443` 及其客户端协议）；
- 账号相关的客户端实现；
- 官网 `heytavo.dev`。

不在范围内：

- 第三方 AI 命令行工具与服务本身（Claude Code、Codex 等）的漏洞——请报告给其提供方；
- 需要对你本机已有完全控制权（同用户权限的恶意程序）才能实现的攻击；
- 社会工程、物理接触设备、拒绝服务压测、自动化扫描器的无证据批量报告；
- 已知并在文档中说明的行为（见官网“隐私与数据”页）。

### 安全港

出于善意、在上述范围内、不破坏他人数据、不超出验证所需的研究，我们不会追究法律责任。请避免访问或保留他人的数据。

## English

### How to report

Please **do not** disclose security issues in public issues, social media or chat groups. Email biily786063474@gmail.com with a subject starting `[Security]` and, where you can, include:

- affected version (Settings > About, or the installer file name) and OS (macOS / Windows, version);
- reproduction steps or a minimal proof of concept;
- the impact you believe it has (for example: reading files outside a project, bypassing approvals, exposing vault contents, remote code execution).

If you need encrypted communication, say so in your first email and we will provide a public key.

### What you can expect

We aim to acknowledge your report and give an initial assessment within 3 business days. Confirmed issues are credited to the reporter once a fix ships (or on an agreed disclosure date), unless you prefer to stay anonymous.

### Scope

In scope:

- the TAVO desktop app (macOS, Windows) and the components bundled in its installer;
- the phone-connection / relay tunnel service (`eas.biily.top:8443` and its client protocol);
- the client-side account implementation;
- the website `heytavo.dev`.

Out of scope:

- vulnerabilities in third-party AI CLIs and services themselves (Claude Code, Codex, etc.) - please report those to their vendors;
- attacks that require full control of your machine already (malware running as the same user);
- social engineering, physical access, denial-of-service load testing, and bulk automated-scanner output without evidence;
- behavior that is already documented (see the "Privacy & Data" page on the website).

### Safe harbor

We will not pursue legal action over good-faith research that stays within the scope above, does not damage others' data, and goes no further than needed to demonstrate the issue. Please avoid accessing or retaining other people's data.
