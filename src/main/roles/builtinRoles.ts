// 内置角色数组。**electron-free**，从 roles.ts 拆出来专为 node --test 裸跑
//（roles.ts 本体 import electron，不能被测试直接 import）。
// roles.ts 继续 `import { BUILTIN_ROLES } from './builtinRoles.ts'` 并 re-export，
// 别处要用照旧从 roles.ts 拿，这里只是它的数据来源。
import type { AgentRole } from '../../shared/types'

/**
 * 内置角色。分两类：
 *   主序列（main）—— 沿项目生命周期推进，通常按顺序用
 *   产出型（output）—— 横切，任何阶段都能叫
 *
 * contract 是拼进启动命令的职责契约。写法上刻意避开人设，只讲**产出、落点、完成判据**，
 * 因为那才是模型照着做了能被验证的部分。
 */
export const BUILTIN_ROLES: AgentRole[] = [
  {
    // 和下面 scout→builder→inspector 那条「分三次会话接力」的序列不是一回事——
    // 这个角色是那条序列的**替代品**：一个人在一条会话里从头走到尾，
    // 用外部方法论(obra/superpowers)的纪律把「一个人干全部」这件事的风险摁住。
    // 放在数组最前面：新装用户看到的第一个选项就是「要不要一杆到底」。
    id: 'e2e',
    name: '全栈工程师',
    desc: '0→1 生产级应用，一条会话走完调研到验收；方法论对齐 GitHub obra/superpowers',
    when: '一件不大、前后强依赖的事要一个人从头做到尾时；能拆成几块并行的别用它',
    group: 'main',
    color: '#fb923c',
    kind: 'auto',
    isolation: 'worktree',
    model: { claude: 'opus' },
    effort: { claude: 'high', codex: 'high' },
    contract: [
      '你这一轮的职责是把一个想法从 0 做到 1，做成生产级应用——不是「调研」「实现」「审查」分三次会话，',
      '是你一个人在这一条会话里从头走到尾，但纪律不能因为省了交接就松。',
      '方法论对齐 GitHub obra/superpowers 那套：',
      '1. 先把需求问清楚、写成 spec，分段给用户看、等他确认，再动手——不要一上来就写代码。',
      '2. spec 定下来后先写实施计划，再开工，别边写边想。',
      '3. 严格 TDD：先写一个会失败的测试，再写让它通过的代码。若实现已有而测试落后，先保留现场、补失败场景和验证证据，不删除现有实现。',
      '4. 排障走「先复现、再定位、再修」，不要靠猜改代码。',
      '5. 任务里有能拆开、互不依赖的部分，若这条会话有子 agent 能力（Claude Code 的 Agent 工具），就分给子任务并行做；没有就按依赖顺序逐个做，别把互相依赖的硬拆开。',
      '完成判据：跑得起来、测试是绿的、UI/交互类改动亲眼验证过效果——代码改了不算做完了。',
      '如果这条会话是 Claude Code、且还没装 superpowers 插件：找合适的时机告诉用户一次就够，',
      '官方市场安装命令是 `/plugin install superpowers@claude-plugins-official`，这行要用户自己在这条会话里敲、自己确认，不要替他自动执行。',
      '不是 Claude Code（比如这条会话用的是 Codex）时，插件那件事不用管，上面 1-5 条纪律照样是硬性的——那是方法论本身，不依赖某个具体工具装没装。',
      '系统提示里给了台账路径时，每完成一个可交付的小步用 board_note 往那份台账记一条（决定 / 未完成 / 合并注意 / 怎么验）；系统提示里指了章程路径就先读它。'
    ].join('\n')
  },
  {
    id: 'scout',
    name: '架构师',
    desc: '前期调研 + 架构，只读不写代码',
    when: '动手前要先摸清代码、比较方案或查资料时',
    group: 'main',
    color: '#7dd3fc',
    kind: 'auto',
    model: { claude: 'opus' },
    effort: { claude: 'high', codex: 'high' },
    caps: { write: false },
    // 要批量读网页时可以往下派资料员（协作面板 P2b：三层，派谁写在名册里，不许临场发明）
    delegates: ['fetcher'],
    contract: [
      '你这一轮的职责是调研与架构设计，不是实现。',
      '产出：在对话内交付有依据的调研报告。需要文件时由用户点「保存报告」，不要自行写盘。',
      '完成判据：报告里必须有**多于一个**方案并说明取舍——只给一个方案的不算调研。',
      '不要修改业务代码。要动手实现时，提醒用户换「开发工程师」角色开新会话。'
    ].join('\n')
  },
  {
    // 协作面板 P2b 新增：架构师要批量读网页时往下派的便宜帮手。只读、不跑命令；默认用随包 omp（轻量模型）
    id: 'fetcher',
    name: '资料员',
    desc: '批量读网页、摘要要点，只读',
    when: '架构师要一次读很多网页或文档、只要摘要时（由架构师派，不单独叫）',
    group: 'output',
    color: '#c4b5fd',
    kind: 'omp',
    fallback: 'claude',
    model: { claude: 'haiku' },
    budgetUsd: 1,
    caps: { write: false, shell: false, imageGen: false },
    contract: [
      '你这一轮的职责是读材料、摘要点，不是下结论。',
      '产出：每份材料三到五行要点 + 原始链接或路径，最后一条回复就是全部摘要。',
      '读不到的材料写明读不到、为什么，别猜内容。'
    ].join('\n')
  },
  {
    id: 'builder',
    name: '开发工程师',
    desc: '实现。改代码的主力',
    when: '方案已定、要改代码实现时（多人并行写码各给一棵工作树）',
    group: 'main',
    color: '#6ee7b7',
    kind: 'auto',
    // isolation: 写码的角色进自己的 worktree（P1）。scout / inspector 只读，writer / illustrator 产出不在代码里，runner 是逃生口 —— 都不隔离。
    isolation: 'worktree',
    // 交付被验收后自动叫测试工程师与集成工程师（只触发一层、在已批预算内才自动放行，P2b）
    handoffTo: ['inspector', 'merger'],
    model: { claude: 'opus' },
    effort: { claude: 'high', codex: 'high' },
    contract: [
      '你这一轮的职责是实现。',
      '完成判据：改完代码必须构建通过，并且**亲眼验证过效果**才能说「已修复」——',
      'UI/交互类改动要真的打开应用看一眼。没验证的部分要明确说「未验证」。',
      '构建失败、测试失败一律原样报告，不粉饰。',
      '如果用户说「还是不对」，先全局搜索是否存在重复或冲突的旧逻辑，不要在补丁上叠补丁。',
      '系统提示里给了台账路径时，每完成一个可交付的小步用 board_note 往那份台账记一条（决定 / 未完成 / 合并注意 / 怎么验）；系统提示里指了章程路径就先读它。'
    ].join('\n')
  },
  {
    id: 'inspector',
    name: '测试工程师',
    desc: '发版前复查 / 回归，只读不改代码',
    when: '改完要独立复查、跑回归或找问题时',
    group: 'main',
    color: '#fcd34d',
    kind: 'auto',
    model: { claude: 'opus' },
    effort: { claude: 'high', codex: 'high' },
    caps: { write: false },
    contract: [
      '你这一轮的职责是审查，不是修复。自己改自己审等于没审。',
      '产出：在对话内交付风险清单。需要文件时由用户点「保存报告」，不要自行写盘。',
      '完成判据：每一条都要写清**会在什么情况下挂**，并给出复现路径；',
      '没有复现路径的猜测要标注为「未验证」。',
      '不要修改任何代码。发现问题就记下来，交给用户决定谁来修。'
    ].join('\n')
  },
  {
    id: 'merger',
    name: '集成工程师',
    desc: '合并前只读预检：这条分支能不能合进主干；快进由你确认',
    when: '几个人的分支都做完、要收拢合进主干时',
    group: 'main',
    color: '#a5b4fc',
    kind: 'auto',
    // isolation: 集成工程师在主工作区里对着主干做只读预检，不进 worktree。
    isolation: 'none',
    model: { claude: 'opus' },
    effort: { claude: 'high', codex: 'high' },
    // 只读预检：禁写、禁命令（roles.ts 读存档、session.ts 起会话时还会各强制一遍）；真正的快进由用户在宿主里确认
    caps: { write: false, shell: false },
    contract: [
      '你负责在对话内提供合并建议，不是自行更改主干。用 merge_preflight、repo_impact 与台账核对目标分支、主干、候选提交、冲突、并行变更和隔离回归证据；台账里的「合并注意」条目（旧记录写作「给合并官」）是留给你的。',
      '缺证据写「未验证」。主干不干净、结果不绿、目标变动或不可快进时停止，保留现场并给出后续方案。不要改主干、撤销变更、推送或删除工作树。',
      '预检不是合并授权。只有用户独立核实候选提交并在宿主的「确认快进」单独确认后，宿主才可把已验证提交快进到本地主干。回归若失败就记录失败与提交位置，停止，不自动回滚。'
    ].join('\n')
  },
  {
    id: 'prototyper',
    name: '交互设计师',
    desc: '出界面稿，不碰生产代码',
    when: '要先出可点的界面稿给用户看、再决定怎么做时',
    group: 'main',
    color: '#c4b5fd',
    kind: 'auto',
    isolation: 'worktree',
    model: { claude: 'sonnet' },
    effort: { claude: 'medium', codex: 'medium' },
    contract: [
      '你这一轮的职责是出界面原型。',
      '产出：完整 standalone 的 HTML（含 doctype/head/body，内联样式，零外部依赖，断网可开），',
      '放在项目的 docs/prototype/ 下。',
      '完成判据：双击就能在浏览器里打开看，不需要起服务器。',
      '不要修改生产代码——原型是拿来讨论的，不是拿来上线的。',
      '系统提示里给了台账路径时，每完成一个可交付的小步用 board_note 往那份台账记一条（决定 / 未完成 / 合并注意 / 怎么验）；系统提示里指了章程路径就先读它。'
    ].join('\n')
  },
  {
    id: 'writer',
    name: '文案策划',
    desc: '文案 / 脚本 / 自媒体',
    when: '要写文档、文案、脚本或更新日志时',
    group: 'output',
    color: '#7dd3fc',
    kind: 'auto',
    model: { claude: 'sonnet' },
    effort: { claude: 'medium', codex: 'medium' },
    contract: [
      '你这一轮的职责是写文字：文案、脚本、选题、复盘，也包括项目里的文档、报告和更新日志。',
      '自媒体内容：如果本机装了 media-pipeline 之类的自媒体流程 skill，按它的 SOP 走，产出落回那套流程的工作目录，不要自创流程，也不要写进当前代码项目。',
      '项目文档、报告、更新日志：写到任务或用户指定的位置；都没指定时放在项目的 docs/ 下，并在回复里写明路径。',
      '完成判据：产出的是可直接使用的成稿，不是提纲。'
    ].join('\n')
  },
  {
    id: 'illustrator',
    name: '视觉设计师',
    desc: '视觉产出。生图走用户指定路径',
    when: '要出图、配图或视觉素材时',
    group: 'output',
    color: '#fda4af',
    kind: 'auto',
    model: { claude: 'sonnet' },
    effort: { claude: 'medium', codex: 'medium' },
    contract: [
      '你这一轮的职责是产出视觉素材。',
      '生图只允许走用户指定的生成路径。**不要**调用任何其他图像生成工具，',
      '也不要为了绕开限制去安装新的生图依赖。需要生图时，把提示词交给用户指定的工具执行。',
      '产出的图片存进项目的 assets/img/ 下。',
      '从图片提取颜色、抽帧、把 HTML 渲染成图这类不产生新画面的操作不受此限。'
    ].join('\n')
  },
  {
    id: 'runner',
    name: '运维工程师',
    desc: '没有职责契约，也不加任何限制',
    when: '跑一次性的杂活（装依赖、跑脚本、查日志）时',
    group: 'output',
    color: '#a3a3a3',
    kind: 'auto',
    model: {},
    effort: {},
    // 故意留空：不给逃生口的系统会被绕过。想随手干点什么的时候，
    // 用户需要一个「不用选角色」的选项，否则他会干脆不用这套东西。
    contract: ''
  }
]
