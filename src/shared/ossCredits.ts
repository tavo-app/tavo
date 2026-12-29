
// 2026-09-30 合进主线时补英文界面（主线已做 i18n）：要翻的文字写成 { zh, en } 成对，
// 关于页按界面语言取，许可清单脚本两种都写。专有名词不用翻的直接写字符串。
export type OssText = string | { zh: string; en: string }
export const ossText = (t: OssText, lang: 'zh' | 'en'): string => (typeof t === 'string' ? t : t[lang])

export type OssCredit = {
  name: OssText
  author: OssText
  /** 在 Eas-Term 里做什么（给用户看的一句话） */
  role: OssText
  license: OssText
  /** 上游地址；汇总类条目（没有单一上游）可以不写，界面上就不做成链接 */
  url?: string
  /** 放在最前面的「真正借鉴」 */
  featured?: boolean
  /** 许可原文在包里的位置（相对 Resources），没有则只列名 */
  licenseFile?: string
}

export const OSS_CREDITS: OssCredit[] = [
  { name: 'oh-my-pi', author: { zh: 'Can Bölük，基于 Mario Zechner 的 pi', en: "Can Bölük, based on Mario Zechner's pi" },
    role: { zh: 'TAVO harness 的底座（随包分发固定版本，按清单校验 SHA-256；程序本身没有改动）', en: 'The foundation of TAVO harness (a pinned version ships with the app, verified against a SHA-256 manifest; the program itself is unmodified)' },
    license: 'MIT', url: 'https://github.com/can1357/oh-my-pi', featured: true, licenseFile: 'omp/THIRD-PARTY-NOTICES.txt' },
  // 2026-10-12 Codex 随包（Apache-2.0 第 4 条：再分发要附许可证副本；LICENSE / NOTICE 经 extraResources 放在 Resources/codex/）。发版前审查 R4 抓到这里漏了
  { name: 'OpenAI Codex CLI', author: 'OpenAI',
    role: { zh: '随安装包附带的 Codex 命令行（程序本身没有改动，只去掉了用不到的语音相关组件；登录由你自己按官方流程完成）', en: 'The Codex command line that ships with the app (its code is unchanged; only the speech-related components we do not use are left out; you sign in yourself through the official flow)' },
    license: 'Apache-2.0', url: 'https://github.com/openai/codex', licenseFile: 'codex/LICENSE' },
  { name: 'React Bits', author: 'David Haz',
    role: { zh: '创作参考里 139 个动效词条的原型（演示片段是组件运行的录像），看板层叠滚动的思路', en: "The originals behind 139 motion entries in Creative Reference (the demo clips are recordings of the components running), and the idea behind the board's stacked scrolling" },
    license: 'MIT + Commons Clause', url: 'https://github.com/DavidHDev/react-bits', featured: true },
  { name: 'Electron', author: { zh: 'OpenJS Foundation 与贡献者', en: 'OpenJS Foundation and contributors' }, role: { zh: '应用本体', en: 'The app itself' },
    license: { zh: 'MIT（Chromium 各组件见其许可清单）', en: 'MIT (see the Chromium license list for its components)' },
    url: 'https://github.com/electron/electron', licenseFile: 'licenses/electron-LICENSE.txt' },
  { name: 'xterm.js', author: 'The xterm.js authors', role: { zh: '终端显示', en: 'Terminal rendering' }, license: 'MIT', url: 'https://github.com/xtermjs/xterm.js' },
  { name: 'node-pty', author: 'Microsoft', role: { zh: '终端进程', en: 'Terminal processes' }, license: 'MIT', url: 'https://github.com/microsoft/node-pty' },
  { name: 'Konva', author: 'Anton Lavrenov', role: { zh: '无限画布', en: 'Infinite canvas' }, license: 'MIT', url: 'https://github.com/konvajs/konva' },
  { name: 'CodeMirror', author: 'Marijn Haverbeke', role: { zh: '代码与对比视图', en: 'Code and diff views' }, license: 'MIT', url: 'https://github.com/codemirror/dev' },
  { name: 'Model Context Protocol SDK', author: 'Anthropic', role: { zh: '把画布工具提供给 AI', en: 'Exposes canvas tools to the AI' }, license: 'MIT', url: 'https://github.com/modelcontextprotocol/typescript-sdk' },
  // 2026-12-01 文件预览适配器：3D / PDF 查看器包（按需下载，不进安装包；包里 licenses/ 带着各家原文）。许可读自 node_modules 里的原文：
  // three/LICENSE（MIT，原文另拷到 resources/licenses/three-LICENSE.txt）、pdfjs-dist/LICENSE（Apache-2.0）、three 附带的 Draco 解码器
  // （Google，Apache-2.0，three 包里没带原文，用 Apache-2.0.txt）、meshopt_decoder.module.js 文件头（MIT，Arseny Kapoulkine）、
  // fflate.module.js 文件头（MIT，101arrowz）；PDF.js 随附的组件一条汇总，原文在 pdfjs-dist 各目录的 LICENSE* 里、随 PDF 查看器包分发。
  { name: 'three.js', author: { zh: 'three.js 作者们', en: 'three.js authors' }, role: { zh: '3D 模型预览（首次使用时下载）', en: '3D model preview (downloaded on first use)' }, license: 'MIT',
    url: 'https://github.com/mrdoob/three.js', licenseFile: 'licenses/three-LICENSE.txt' },
  { name: 'PDF.js', author: 'Mozilla', role: { zh: 'PDF 预览（首次使用时下载）', en: 'PDF preview (downloaded on first use)' }, license: 'Apache-2.0', url: 'https://github.com/mozilla/pdf.js',
    licenseFile: 'licenses/Apache-2.0.txt' },
  { name: 'Draco', author: 'Google', role: { zh: '3D 预览里的 Draco 压缩网格解码器', en: 'Draco mesh decoder in the 3D preview' }, license: 'Apache-2.0', url: 'https://github.com/google/draco',
    licenseFile: 'licenses/Apache-2.0.txt' },
  { name: 'meshoptimizer', author: 'Arseny Kapoulkine', role: { zh: '3D 预览里的 meshopt 压缩解码器', en: 'meshopt decoder in the 3D preview' }, license: 'MIT', url: 'https://github.com/zeux/meshoptimizer' },
  { name: 'fflate', author: '101arrowz', role: { zh: '3D 预览读 FBX 时的解压', en: 'Decompression when the 3D preview reads FBX' }, license: 'MIT', url: 'https://github.com/101arrowz/fflate' },
  { name: { zh: 'PDF.js 随附组件', en: 'Components bundled with PDF.js' }, author: { zh: 'Adobe、PDFium、Red Hat、OpenJPEG、Mozilla、Fabrice Bellard 等', en: 'Adobe, PDFium, Red Hat, OpenJPEG, Mozilla, Fabrice Bellard and others' },
    role: { zh: 'PDF 预览的中日韩编码表、标准字体与图像 / 色彩解码器（随 PDF 查看器下载）', en: 'CJK character maps, standard fonts and image / colour decoders for the PDF preview (downloaded with the PDF viewer)' },
    license: { zh: '多种（BSD、SIL OFL 1.1、MIT、CC0，原文随查看器包分发）', en: 'Various (BSD, SIL OFL 1.1, MIT, CC0; full texts ship inside the viewer pack)' }, url: 'https://github.com/mozilla/pdf.js' },
  // 2026-12-14 高级矢量正式开放：引擎是 Graphite（上游 Cargo.toml `license = "MIT OR Apache-2.0"`，我们按 MIT 用，原文拷到
  // resources/licenses/Graphite-LICENSE-MIT.txt），编成 WASM 后打进按需下载的引擎包；包里带 Graphite-MIT.txt 与上游许可生成器出的
  // third-party-licenses.txt（Apache-2.0 / MIT / BSD / ISC / MPL-2.0 / OFL-1.1 / zlib / Unicode 等，无 GPL）和 Lato 字体的 OFL 原文。
  // 上游 branding/ 下的标志与图不在包里、也不使用。
  { name: 'Graphite', author: { zh: 'Graphite 贡献者', en: 'Graphite contributors' }, role: { zh: '高级矢量编辑器（首次使用时下载）', en: 'Advanced vector editor (downloaded on first use)' },
    license: { zh: 'MIT（上游为 MIT 或 Apache-2.0 双许可）', en: 'MIT (upstream is dual-licensed MIT or Apache-2.0)' }, url: 'https://github.com/GraphiteEditor/Graphite',
    licenseFile: 'licenses/Graphite-LICENSE-MIT.txt' },
  { name: { zh: 'Graphite 随附组件', en: 'Components bundled with Graphite' }, author: { zh: 'Linebender、Rust 生态各作者与 Lato 字体作者等', en: 'Linebender, Rust ecosystem authors, the Lato font authors and others' },
    role: { zh: '矢量引擎里的渲染、几何与字体组件（随矢量引擎下载）', en: 'Rendering, geometry and font components inside the vector engine (downloaded with it)' },
    license: { zh: '多种（Apache-2.0、MIT、BSD、ISC、MPL-2.0、SIL OFL 1.1、zlib 等，原文随引擎包分发）', en: 'Various (Apache-2.0, MIT, BSD, ISC, MPL-2.0, SIL OFL 1.1, zlib and others; full texts ship inside the engine pack)' },
    url: 'https://github.com/GraphiteEditor/Graphite' },
  { name: 'sherpa-onnx', author: 'k2-fsa / Next-gen Kaldi', role: { zh: '本地语音转文字引擎', en: 'On-device speech-to-text engine' }, license: 'Apache-2.0', url: 'https://github.com/k2-fsa/sherpa-onnx',
    licenseFile: 'licenses/Apache-2.0.txt' },
  { name: 'dependency-cruiser', author: 'Sander Verweij', role: { zh: '代码地图的依赖分析', en: 'Dependency analysis for the code map' }, license: 'MIT', url: 'https://github.com/sverweij/dependency-cruiser' },
  // 2026-10-25 模型厂商选择里的品牌标志（SVG，本地打包、不联网取图）。图标文件的逐项来源在 src/renderer/src/ui/cliBrands/README.md；
  // 标志本身的商标归各厂商所有，这里署的是整理这批 SVG 的 LobeHub（MIT）；GitLab 一枚取自 Simple Icons（CC0，无署名要求）。
  { name: 'LobeHub Icons', author: 'LobeHub',
    role: { zh: '模型厂商选择里的品牌标志（SVG 随应用本地打包，不联网取图；标志的商标归各厂商所有）', en: 'Brand marks in the model provider picker (SVGs bundled with the app, no network fetch; the marks are trademarks of their respective owners)' },
    license: 'MIT', url: 'https://github.com/lobehub/lobe-icons', licenseFile: 'licenses/lobe-icons-LICENSE.txt' },
  // 设计选型台里的开源设计系统（IBM Carbon、Material 3、Ant Design……）的设计令牌随应用分发。它们是一批而不是一个项目：
  // 这里只放一条汇总，逐项的「名称 / 上游地址 / 许可 / 版权署名」由 scripts/gen-third-party-notices.mjs 在构建时从各规范页的页头读出来、
  // 写进完整许可清单（scripts/lib/designSpecCredits.mjs），许可原文就附在各自的规范页末尾（design-specs/<页面>.html）。
  // 所以别在这里手抄名单；license 这一栏必须与规范页页头的许可集合一致（designSpecLicense.test.mjs 核对，新增一种许可会红）。
  { name: { zh: '设计选型台里的开源设计系统', en: 'Open-source design systems in the Design picker' },
    author: { zh: '各设计系统的原作者（逐项署名见下方完整许可清单）', en: 'Their original authors (per-project copyright lines are in the full license list below)' },
    role: { zh: '设计令牌（颜色、字号、圆角等取值）随应用分发，供设计选型台挑选；许可原文附在各自规范页的末尾，逐项的名称、地址、许可与署名见下方「完整许可」',
      en: 'Their design tokens (color, type and radius values) ship with the app for the Design picker; each license text is attached at the end of its spec page, and every project\'s name, address, license and copyright are in the full license list below' },
    license: 'Apache-2.0 / MIT' }
]

/** 首次使用语音时从上游下载的模型（不随包分发，但协议要求署名） */
export const MODEL_CREDITS: OssCredit[] = [
  { name: 'SenseVoice (SenseVoiceSmall)', author: { zh: '阿里巴巴通义实验室 FunAudioLLM / FunASR；sherpa-onnx 转换版由 csukuangfj 发布', en: 'Alibaba Tongyi Lab FunAudioLLM / FunASR; sherpa-onnx conversion published by csukuangfj' },
    role: { zh: '语音识别模型', en: 'Speech recognition model' }, license: 'FunASR Model Open Source License 1.1', url: 'https://huggingface.co/FunAudioLLM/SenseVoiceSmall',
    licenseFile: 'licenses/FunASR-MODEL_LICENSE.txt' },
  { name: 'multilingual-e5-small', author: { zh: 'intfloat；ONNX 转换版由 Xenova 发布', en: 'intfloat; ONNX conversion published by Xenova' },
    role: { zh: '记忆召回的多语言向量模型', en: 'Multilingual embedding model for memory recall' }, license: 'MIT', url: 'https://huggingface.co/intfloat/multilingual-e5-small',
    licenseFile: 'licenses/multilingual-e5-small-LICENSE.txt' },
  { name: 'Silero VAD', author: 'Silero Team', role: { zh: '说话检测（什么时候开始、停下）', en: 'Voice activity detection (when speech starts and stops)' }, license: 'MIT', url: 'https://github.com/snakers4/silero-vad' },
  // 2026-09-29 查 Hugging Face：这个转换版没有单独声明许可，照实写，不替它编
  { name: { zh: 'Zipformer 流式中文识别模型', en: 'Zipformer streaming Chinese ASR model' }, author: { zh: 'k2-fsa / Next-gen Kaldi；sherpa-onnx 转换版由 csukuangfj 发布', en: 'k2-fsa / Next-gen Kaldi; sherpa-onnx conversion published by csukuangfj' },
    role: { zh: '边说边出字的流式识别', en: 'Streaming recognition that transcribes as you speak' },
    license: { zh: '上游未单独声明', en: 'Not separately declared upstream' }, url: 'https://huggingface.co/csukuangfj/sherpa-onnx-streaming-zipformer-multi-zh-hans-int8-2023-12-13' }
]
