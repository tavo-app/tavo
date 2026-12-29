'use strict'
// 视频导演台面板。依赖：window.VS（引擎，server 拼进来）、window.Mp4Muxer（MIT，vendor/）。
// 读写全走 panel/state（AI 发不出）、批准走 panel/grant；渲染在本面板里做：Canvas2D 逐帧画 → WebCodecs 编码 → 分块交给插件进程落盘。

// ── 中英词典（键缺失时 tests 会拦） ─────────────────────────────
const T = {
  zh: {
    eyebrow: '视频导演台', pick: '切换项目', play: '播放', pause: '暂停', safe: '安全区',
    gates: { G0: '简报', G1: '结构', G2: '观感', G3: '草图', G4: '对拍', G5: '成片' },
    g0: '确认这条视频要传达的一句话：「{msg}」', g0btn: '确认简报',
    g1: '确认段落结构：{n} 场，约 {s} 秒', g1btn: '确认结构',
    g2: '从三个观感里选一个（点卡片）', g2load: '正在生成三个观感…',
    g3: '看一遍草图预览，节奏和版式没问题就确认', g3btn: '确认草图',
    g4: '带着配乐播一遍：切点和标题落定都卡在拍上就确认', g4btn: '确认对拍', g4wait: '正在分析配乐…',
    music: '配乐', musicNone: '没有配乐。让 AI 用 video_patch 设置 music.file（项目里的音频文件）', analyzing: '正在分析配乐…', reanalyze: '重新分析', startEarlier: '起点 −1 小节', startLater: '起点 +1 小节', alignStart: '对齐起点', alignDone: '起点已对齐，第一场落在强拍上', alignNone: '附近找不到能让第一场落在强拍上的起点',
    musicInfo: '{b} BPM · {n} 段 · {l} LUFS', musicStart: '从 {s} 秒开始', musicFailed: '配乐分析失败：{m}', mixing: '混入配乐…',
    sections: { intro: '引子', build: '铺垫', main: '主体', peak: '高潮', break: '间歇', outro: '结尾' },
    g5: '闸门都过了，可以导出成片', stale: '「{g}」的内容改过了，需要重新确认', auto: '直接做完：只在导出成片时停一次',
    ask: 'AI 请你确认「{g}」', blocked: '还有 {n} 个错误要先修（见右侧问题）',
    scene: '这一场', title: '标题', sub: '副标', kicker: '小标签', layout: '版式', nextLayout: '换一个',
    enter: '入场', redo: '让 AI 重做这场', redoText: '请重做视频 {id} 的场景 {sid}（当前文案：「{txt}」）。保持整片风格，只改这一场，用 video_patch。',
    look: '整片观感', mood: '情绪', intensity: '强度', theme: '主题', aspect: '画幅',
    issues: '问题', noIssues: '没有问题', autoLabel: '直接做完', draft: '导出草稿', final: '导出成片',
    rendering: '渲染中 {p}%（{q}）', writing: '写入文件…', done: '已导出：{f}', opened: '已在画布打开', failed: '导出失败：{m}',
    busyRender: '正在渲染导出视频', busyStill: '正在给 AI 出画面',
    waitingUser: '等你确认导出成片', queued: '排队中…', draftQ: '草稿', finalQ: '成片',
    emptyTitle: '从一个 AI 对话开始', emptyBodyDock: '在左边的对话里说说你想做什么视频，或者从下面开始。', emptyBody: '在这个项目里开一个接好导演台的 AI 对话，说说你想做什么视频。', startChat: '开始：接好导演台的 AI 对话', chatFailed: '没开成：{m}',
    libBtn: '片库', libTitle: '片库', libBack: '返回项目', libEmptyTitle: '片库是空的', libEmptyBody: '', libEmptyHint: '把视频放进项目文件夹，再点「重新扫描」。', libEmptyDrop: '把视频文件拖到面板里，会自动登记到这里。', assetsH: '素材 · {n}',
    startNew: '做一条新片', startImport: '导入已有视频', startLook: '只是看看',
    startNewText: '我要做一条新片：先问我简报三问（一句话信息、受众、发到哪），不需要任何样片。', // i18n-allow: 发给 AI 的原文
    importTitle: '导入已有视频', importHint: '把视频放进项目文件夹后点「重新扫描」；也可以填项目内的相对路径直接登记。', importPath: '项目内相对路径，如 out/成片.mp4', importBtn: '登记', rescan: '重新扫描',
    playLabel: '播放', openCanvas: '在画布上打开', playNeedFfmpeg: '这台电脑还没装视频工具 ffmpeg，装好后这里就能直接播放。', playNeedCanvas: '先把对话放到画布上，再点「在画布上打开」。', askInstall: '让 AI 帮我装',
    installFfmpegText: '请帮我在这台电脑上安装 ffmpeg。先告诉我你打算用什么方式安装，等我同意再动手。', // i18n-allow: 发给 AI 的原文
    playerLabel: '视频播放', playQuality: '低清播放 · 原片与导出不受影响', playMaking: '正在生成播放用的小视频 {pct}%', playMakingNoPct: '正在生成播放用的小视频…', playQueued: '排队中，前面还有 {n} 个', playLoading: '加载中 {a} / {b} MB', playReady: '点一下开始播放',
    playCancel: '取消', playClose: '关闭', framePrev: '上一帧', frameNext: '下一帧', playFallback: '改用「在画布上打开」', cacheInfo: '播放缓存 {mb} MB', cacheClear: '清理',
    'why_no-ffmpeg': '没找到视频工具 ffmpeg。装好后再点播放；现在可以先「在画布上打开」。', 'why_no-encoder': '这台电脑的 ffmpeg 没有 H.264 编码器，没法生成播放用的小视频。可以先「在画布上打开」。', 'why_too-long': '这条视频超过 20 分钟，面板里不能直接播。请用「在画布上打开」。', 'why_too-big': '生成的播放视频太大，面板里放不下。请用「在画布上打开」。', 'why_disk': '磁盘空间不足，没法生成播放用的小视频。', 'why_stale': '源视频刚被改动，请再点一次播放。', 'why_failed': '生成播放视频失败了（视频可能已损坏或格式特殊）。',
    found: '发现 {n} 个视频', register: '登记', removeAsset: '移除', assetN: '已登记 {n} 个',
    assetMeta: '{s} 秒 · {w}×{h}', assetNoProbe: '没读到元数据', srcUnknown: '来源未填',
    pinNote: '预览会在画布上开一个视频节点；它计入内容上限（5 个），想留住请点节点右上角的图钉。',
    unverified: '这个项目还没被确认：先在接好视频导演台的 AI 对话里用一次视频工具。', openList: '已有项目', scenesN: '{n} 场',
    qcIssues: '质检：{e} 个错误、{w} 个警告', qcClean: '质检通过', total: '{s} 秒', loading: '读取中…',
    ai: 'AI 进度', aiMore: '最近', aiLess: '收起', justNow: '刚刚', secAgo: '{n} 秒前', minAgo: '{n} 分钟前', hourAgo: '{n} 小时前',
    aiState: { working: '进行中', waiting: '等你', done: '完成', error: '卡住了' },
    aiAuto: { video_project_new: '新建了视频项目', video_patch: '改了分镜（{n} 处）', video_gate: '请你在面板确认「{g}」', video_render: '开始渲染{q}', render_done: '{q}已导出：{f}', render_failed: '渲染失败', render_confirm: '成片已备好，等你点「导出成片」', render_confirmed: '你确认了，开始渲染成片' },
    clip: '片段', clipN: '片段 {i}/{n}', clipRange: '{a} – {b}（{d} 秒）', clipIn: '从这里开始', clipOut: '到这里结束', clipSplit: '在这里切开（S）', clipMute: '静音', clipUnmute: '取消静音', clipVol: '音量', clipVolReset: '恢复 100%', clipSpeed: '速度', clipSound: '声音与速度', clipSpeedReset: '恢复原速', clipSpeedNote: '变速后时间线上的长度 {d} 秒', clipDelete: '删除',
    clipPrev: '前移', clipNext: '后移', clipExact: '精确设置', clipInSec: '入点（秒）', clipOutSec: '出点（秒）', clipNeedHead: '先把播放头移到这个片段里', clipDeleted: '已删除 {id}',
    undo: '撤销', redo: '重做', undone: '已撤销', redone: '已重做', nothingUndo: '没有可撤销的操作：别处改过，或更早的版本已清理', zoomFit: '适配', zoomIn: '放大',
    addToVideo: '加入视频', addedToVideo: '已加入视频', noDuration: '这个素材读不到时长，暂时不能加入', cutDefaultTitle: '剪辑 {name}', cutEmpty: '还没有片段。到「片库」里点素材的「加入视频」。',
    edlBtn: '导出剪辑清单', edlTip: '给 Premiere / 达芬奇 / Final Cut 精剪：EDL + JSON 清单（不需要 ffmpeg）', edlDone: '已导出剪辑清单：{f}',
    cutRunning: '正在导出成片 {p}%', cutFinal: '正在合成成片 {p}%', cutCancel: '取消导出', cutCancelled: '已取消导出',
    clipMixedNoFinal: '含动效场景的项目：现在只能导出剪辑清单；成片导出只支持全是实拍片段的项目。', clipNeedG1: '先确认「结构」，再导出成片',
    clipPreparing: '正在准备预览 {pct}%', clipPrepQueued: '排队准备预览…', clipPrepWait: '正在准备预览…',
    clipNoPreview: '没有视频工具 ffmpeg，预览不可用；剪辑照常', clipPrepFailed: '预览准备失败；剪辑照常', clipSource: '素材 {n}',
    typePure: '纯实拍', typeMixed: '混排', nextStep: '下一步：{x}', ctaConfirmFinal: '确认导出成片', ctaPickLook: '选一个观感（点上面的卡片）', ctaExport: '导出', menuMore: '更多',
    modeH: '审批节奏', modeGuided: '逐道确认', modeGuidedTip: '每一步都等你点确认', modeDraft: '做到草稿再确认', modeDraftTip: 'AI 一路做到草稿，你看完草稿一次确认全部', ctaApproveAll: '确认草稿 · 一次通过 {n} 道', askAll: 'AI 做好了，请看草稿后一次确认', approveAllTip: '会依次确认：{g}',
    viewScript: '脚本', viewCut: '剪辑', briefT: '简报', briefMsg: '这条视频要传达什么', briefAud: '受众', briefPlat: '发到哪', briefDur: '目标时长', scriptSum: '{n} 场 · 约 {d}', scriptEmpty: '还没有场景。点「让 AI 帮你」起草，或把素材加进视频。',
    scOpen: '在剪辑里打开', scRedo: '让 AI 重写', kindClip: '实拍', kindMotion: '动效', atT: '引用', atMenuT: '怎么参考它？', chipSent: '已放进输入框：{x}', trayT: '素材', refsT: '参考', trayBack: '返回脚本',
    dropT: '把文件拖到面板里', dropS: '视频进「素材」，参考包（.json）进「参考」', dropNone: '这个宿主版本不能拖入：把文件放进项目文件夹，再点「重新扫描」。', dropDone: '已放入 {n} 个文件', dropPart: '已放入 {ok} 个，{bad} 个没收（原因见提示条）', dropCancelled: '已取消拖入',
    trayAssetsEmpty: '项目里还没有素材。', foundN: '发现 {n} 个未登记的视频', refsEmpty: '还没有参考。把参考包（.json，格式 eas.video.ref/1）拖进来，或在 Opus 画廊里点「发给导演台」。', refFrom: '来自', refThird: '第三方内容，仅作灵感', refOrig: '原作品',
    refRemove: '移除', refRemoveSure: '确认移除', refSkipped: '{n} 个文件不合格，已跳过', refRemoved: '已移除参考「{x}」', scriptAskH: '让 AI 帮你写', askScript: '起草 / 补全脚本', askRefine: '压缩成 30 秒', askAudience: '换个受众重写',
    roleUse: '用这段', rolePace: '参考节奏', roleStyle: '参考画面风格', roleStruct: '参考剪辑结构', roleMusic: '参考配乐',
    keyH: '键盘快捷键', menuKeys: '快捷键', keyNote: '焦点在输入框里时不触发；按钮上的空格仍是点击。', kPlay: '播放 / 暂停', kSeek1: '快退 / 快进 1 秒', kFrame: '逐帧', kJump5: '跳 5 秒', kEnds: '到开头 / 结尾', kSplit: '在播放头切开', kTrimQ: '去掉播放头之前的部分', kTrimW: '去掉播放头之后的部分', kDel: '删除所选', kDup: '复制一份', kAll: '全选 / 取消多选', kMove: '把所选片段前移 / 后移', kSnap: '吸附开 / 关', kZoom: '放大 / 缩小时间轴（Ctrl/⌘ + 滚轮同）', zoomOut: '缩小', multiN: '已选 {n} 个片段', multiLen: '实拍片段合计 {d} 秒', multiClear: '取消选择', multiNote: 'Ctrl/⌘ 点击增减，Shift 点击连选；批量操作一步完成、一次撤销。', clipsDeleted: '已删除 {n} 个片段', sortBy: '排序', sort_added: '最近登记', sort_name: '名称', sort_dur: '时长（长→短）', sort_dur_asc: '时长（短→长）', view_grid: '卡片', view_list: '列表', timeJump: '输入时间跳转：秒、分:秒、分:秒:帧', timeBad: '看不懂这个时间。可以写 12.5、1:30 或 0:03:10（分:秒:帧）', handleIn: '拖动改入点', handleOut: '拖动改出点', tipTrim: '入点 {a} · 出点 {b} · {d} 秒', kUndo: '撤销 / 重做', kMark: '在播放头加标记', marksH: '标记', markHere: '在播放头加标记', markPh: '这里要做什么？比如：去掉口癖', markAt: '标记在 {s} 的 {t}s 处', markAdd: '添加', markCancel: '取消', refAttach: '参考', refPick: '这场参考哪一条？', refGone: '已删除', refDetach: '不再参考它', shelfT: '素材', shelfTip: '展开 / 收起素材抽屉：把素材拖到时间线上', shelfDrag: '拖到时间线上；点一下 = 加到选中那段后面', shelfEmpty: '片库里还没有素材。把视频拖进面板，或在「⋯」里打开片库。', markNone: '还没有标记。播放到想留话的地方按 M，AI 会照备注处理。', markNote: '标记跟着场景走：重排、变速、切开后位置自己跟；被裁掉的标记不导出。', markJump: '跳到这里', markDel: '删除标记', markTrimmed: '已裁掉', markNeedClip: '还没有场景，没法加标记', askMarks: '按标记处理', markBox: '框选', markBoxTip: '在画面上拖出一块区域，告诉 AI 是哪里', markBoxClear: '去掉框', markBoxing: '在画面上拖动，框出要改的地方（Esc 取消）', stillNoClip: '实拍画面没取到（没有 ffmpeg 或代理未就绪）',
    ovAdd: '叠加', ovAddTip: '往画面上叠字卡、图片或透明视频（放在播放头所在的场景）', ovAddUnit: '字卡（名牌 / 下三分之一）', ovFromLib: '片库素材', ovLibEmpty: '片库里还没有图片或视频', ovAlpha: '带透明', ovUnit: '字卡', ovMedia: '叠加素材', ovUnitPh: '名字', ovDur: '时长', ovAnchor: '锚在 {s} 的 {t}s', ovAbs: '时间线 {t}s', ovX: '水平', ovY: '垂直', ovScale: '大小', ovOpacity: '不透明', ovMoveHere: '挪到播放头', ovLock: '锁定', ovUnlock: '解锁', ovDelete: '删除', ovLockedNote: '已锁定：AI 改不了它，你解锁后才能改。', ovDragNote: '在预览画面上拖动可以挪位置；在时间轴上拖这一块改时间，拖两头改长短。锁定后 AI 不会改它。', tipOv: '{a} – {b} · {d} 秒', ovDragLocked: '这一块锁定了，先解锁再拖。', ovSyncWarn: '这一层跟着声音走，挪了时间就对不上了。', ovSyncGo: '仍然要挪', ovSyncNow: '好，现在可以拖了。', ovAddToOverlay: '放到叠加轨', ovNeedProject: '先打开一个视频项目，图片要叠在画面上用',
    capShow: '字幕', capTip: '按台词事件轴自动出字幕（{n} 条）', mixRendering: '渲染动效与字卡 {i}/{n}', mixTip: '合成导出：面板渲染动效与字卡，插件用 ffmpeg 拼上实拍与叠加层（改过的才重渲）', mixAlpha: '导出叠加层（透明）', mixAlphaTip: '只导出叠加层，背景透明（ProRes 4444 .mov），拿去别的剪辑软件里叠', mixNoDraft: '含实拍的项目没有草稿，直接导出成片（合成）', mixDraftNote: '草稿里的叠加视频是预览画质，成片会用原片', snapOn: '吸附：开', snapOff: '吸附：关',
    clipSplitShort: '在这里切开', focus: '聚焦', close: '收起', summary: '项目', exportOpt: '导出选项', none: '无', sumTotal: '总时长', sumCount: '数量', pickHint: '点一个片段开始编辑。',
    askH: '让 AI 帮你', askNote: '点一下就把这句话发到对话输入框，不用打字。', askTrim: '去掉停顿和口癖', askShort: '压缩到 30 秒', askCopy: '把文案改得更短', askLook: '换一个观感', askMusic: '给这条加配乐', askFix: '检查并修复问题', askSent: '已挂到输入框：{x}',
    musicPick: '项目里的音频', musicNone2: '项目里没找到音频文件（wav / mp3 / m4a / aac / ogg / flac）。把文件放进项目文件夹就会出现在这里。',
    errors: {
      'no-probe': '读不到这个素材有没有音轨（webm 之类登记时没探测），暂时不能导出成片；转成 mp4 再登记，或先导出剪辑清单',
      'not-pure': '含动效场景的项目只能导出剪辑清单', exporting: '正在导出成片，稍后再试', busy: '已经有一个导出在进行', 'no-ffmpeg': '没找到视频工具 ffmpeg，装好后再导出成片（剪辑清单不需要它）', 'no-encoder': '这台电脑的 ffmpeg 没有 H.264 编码器，没法导出成片',
      disk: '磁盘剩余空间不够导出这条片子', 'source-changed': '导出过程中素材被改动或换短了，请重新导出', stalled: '导出长时间没有进展，已中止', 'ffmpeg-failed': '导出失败：素材可能损坏或编码器不支持', timeout: '导出超时', 'no-clips': '这个项目没有实拍片段', exists: '同一秒内导出太多次，稍后再试',
      'footage-render': '含实拍片段的项目现在还不能导出成片', 'asset-in-use': '这个素材还被项目里的片段用着，先删掉那些片段', 'plugin-too-old': '这个项目需要更新的插件版本', 'no-history': '更早的版本已经清理，没法再撤销',
      'bad-op': '这个改动不合法：切点离两端至少 0.2 秒，入出点要在素材长度之内', invalid: '这个改动不合法：入出点要在素材长度之内，片段至少 0.2 秒', 'no-scene': '没有这个场景',
      unverified: '项目还没被确认，请从 AI 对话里打开', conflict: '项目刚被改过，已刷新', 'check-errors': '还有错误没修', gate: '先过完前面的闸门',
      'prev-gate': '先确认前一道闸门', 'no-brief': '简报为空', 'no-scenes': '还没有场景', 'empty-scene': '有场景没写意图或文字', 'no-candidates': '观感候选还没生成',
      'no-candidate': '这个观感不存在', 'no-job': '任务不存在', 'no-asset': '没找到这个视频文件', 'bad-asset': '只支持 mp4 / mov / m4v / webm', escape: '视频必须在项目文件夹里', 'too-big': '视频超过 4GB', 'bad-id': '片库编号不对', 'panel-lost': '渲染中断', encoder: '这台电脑不支持 H.264 编码', error: '出错了',
      'music-unanalyzed': '配乐还没分析完', 'no-music': '这个项目没有配乐', 'music-missing': '配乐文件不在项目里', 'music-format': '配乐格式不支持', 'too-big': '文件太大', stale: '配乐已经换了，正在重新分析', escape: '文件必须在项目目录内', decode: '这个音频解不开'
    }
  },
  en: {
    eyebrow: 'Video Director', pick: 'Switch project', play: 'Play', pause: 'Pause', safe: 'Safe area',
    gates: { G0: 'Brief', G1: 'Structure', G2: 'Look', G3: 'Draft', G4: 'Beat sync', G5: 'Final' },
    g0: 'Confirm the one-line message: “{msg}”', g0btn: 'Approve brief',
    g1: 'Confirm the structure: {n} scenes, about {s}s', g1btn: 'Approve structure',
    g2: 'Pick one of three looks (click a card)', g2load: 'Building three looks…',
    g3: 'Watch the draft; approve if pacing and layout work', g3btn: 'Approve draft',
    g4: 'Play it with the music: approve if cuts and title hits land on the beat', g4btn: 'Approve beat sync', g4wait: 'Analyzing the music…',
    music: 'Music', musicNone: 'No music. Ask the AI to set music.file (an audio file in the project) with video_patch', analyzing: 'Analyzing the music…', reanalyze: 'Re-analyze', startEarlier: 'Start −1 bar', startLater: 'Start +1 bar', alignStart: 'Align start', alignDone: 'Start aligned — scene 1 now lands on a downbeat', alignNone: 'No nearby start puts scene 1 on a downbeat',
    musicInfo: '{b} BPM · {n} sections · {l} LUFS', musicStart: 'starts at {s}s', musicFailed: 'Music analysis failed: {m}', mixing: 'Mixing music…',
    sections: { intro: 'Intro', build: 'Build', main: 'Main', peak: 'Peak', break: 'Break', outro: 'Outro' },
    g5: 'All gates passed — ready for the final export', stale: '“{g}” changed and needs approval again', auto: 'Skip gates: only stop before the final export',
    ask: 'The AI asks you to approve “{g}”', blocked: 'Fix {n} error(s) first (see Issues)',
    scene: 'This scene', title: 'Title', sub: 'Subtitle', kicker: 'Kicker', layout: 'Layout', nextLayout: 'Next',
    enter: 'Entrance', redo: 'Ask AI to redo this scene', redoText: '请重做视频 {id} 的场景 {sid}（当前文案：「{txt}」）。保持整片风格，只改这一场，用 video_patch。',
    look: 'Overall look', mood: 'Mood', intensity: 'Intensity', theme: 'Theme', aspect: 'Aspect',
    issues: 'Issues', noIssues: 'No issues', autoLabel: 'Skip gates', draft: 'Export draft', final: 'Export final',
    rendering: 'Rendering {p}% ({q})', writing: 'Writing file…', done: 'Exported: {f}', opened: 'Opened on the canvas', failed: 'Export failed: {m}',
    busyRender: 'Rendering a video export', busyStill: 'Rendering frames for the AI',
    waitingUser: 'Waiting for you to confirm the final export', queued: 'Queued…', draftQ: 'draft', finalQ: 'final',
    emptyTitle: 'Start from an AI chat', emptyBodyDock: 'Tell the chat on the left what video you want, or start from below.', emptyBody: 'Open an AI chat in this project with the Video Director connected, and tell it what video you want.', startChat: 'Start: AI chat with Video Director', chatFailed: 'Couldn’t open it: {m}',
    libBtn: 'Library', libTitle: 'Library', libBack: 'Back to project', libEmptyTitle: 'The library is empty', libEmptyBody: '', libEmptyHint: 'Put videos in the project folder, then click “Rescan”.', libEmptyDrop: 'Drop video files onto the panel and they’ll be registered here.', assetsH: 'Media · {n}',
    startNew: 'Make a new video', startImport: 'Import existing videos', startLook: 'Just looking',
    startNewText: '我要做一条新片：先问我简报三问（一句话信息、受众、发到哪），不需要任何样片。', // i18n-allow: 发给 AI 的原文
    importTitle: 'Import existing videos', importHint: 'Put the videos in the project folder, then click “Rescan”; or type a path inside the project to register it directly.', importPath: 'Path inside the project, e.g. out/final.mp4', importBtn: 'Register', rescan: 'Rescan',
    playLabel: 'Play', openCanvas: 'Open on canvas', playNeedFfmpeg: 'ffmpeg isn’t installed on this computer. Install it and you can play videos right here.', playNeedCanvas: 'Place the chat on the canvas first, then click “Open on canvas”.', askInstall: 'Ask AI to install it',
    installFfmpegText: '请帮我在这台电脑上安装 ffmpeg。先告诉我你打算用什么方式安装，等我同意再动手。', // i18n-allow: 发给 AI 的原文
    playerLabel: 'Video player', playQuality: 'Low-res playback · originals and exports are unaffected', playMaking: 'Preparing a small playback copy… {pct}%', playMakingNoPct: 'Preparing a small playback copy…', playQueued: 'Queued — {n} ahead', playLoading: 'Loading {a} / {b} MB', playReady: 'Click to play',
    playCancel: 'Cancel', playClose: 'Close', framePrev: 'Previous frame', frameNext: 'Next frame', playFallback: 'Open on canvas instead', cacheInfo: 'Playback cache {mb} MB', cacheClear: 'Clear',
    'why_no-ffmpeg': 'ffmpeg wasn’t found. Install it and try again — for now you can “Open on canvas”.', 'why_no-encoder': 'This computer’s ffmpeg has no H.264 encoder, so a playback copy can’t be made. You can “Open on canvas” instead.', 'why_too-long': 'This video is longer than 20 minutes and can’t be played in the panel. Use “Open on canvas”.', 'why_too-big': 'The playback copy came out too large for the panel. Use “Open on canvas”.', 'why_disk': 'Not enough disk space to make a playback copy.', 'why_stale': 'The source video just changed — click Play again.', 'why_failed': 'Making the playback copy failed (the video may be damaged or unusual).',
    found: '{n} videos found', register: 'Register', removeAsset: 'Remove', assetN: '{n} registered',
    assetMeta: '{s} s · {w}×{h}', assetNoProbe: 'No metadata read', srcUnknown: 'No source set',
    pinNote: 'Preview opens a video node on the canvas. It counts toward the content limit (5); pin the node (top-right) to keep it.',
    unverified: 'This project isn’t confirmed yet: use a video tool once from an AI chat with the Video Director connected.', openList: 'Existing projects', scenesN: '{n} scenes',
    qcIssues: 'QC: {e} error(s), {w} warning(s)', qcClean: 'QC passed', total: '{s}s', loading: 'Loading…',
    ai: 'AI progress', aiMore: 'Recent', aiLess: 'Hide', justNow: 'just now', secAgo: '{n}s ago', minAgo: '{n} min ago', hourAgo: '{n} h ago',
    aiState: { working: 'Working', waiting: 'Needs you', done: 'Done', error: 'Stuck' },
    aiAuto: { video_project_new: 'Created a video project', video_patch: 'Edited the storyboard ({n} change(s))', video_gate: 'Asks you to approve “{g}” in the panel', video_render: 'Started rendering the {q}', render_done: 'Exported the {q}: {f}', render_failed: 'Rendering failed', render_confirm: 'Final is ready — click “Export final” to render it', render_confirmed: 'Confirmed — rendering the final' },
    clip: 'Clip', clipN: 'Clip {i}/{n}', clipRange: '{a} – {b} ({d} s)', clipIn: 'Start here', clipOut: 'End here', clipSplit: 'Cut here (S)', clipMute: 'Mute', clipUnmute: 'Unmute', clipVol: 'Volume', clipVolReset: 'Reset to 100%', clipSpeed: 'Speed', clipSound: 'Sound & speed', clipSpeedReset: 'Reset to 1×', clipSpeedNote: 'Length on the timeline: {d} s', clipDelete: 'Delete',
    clipPrev: 'Move earlier', clipNext: 'Move later', clipExact: 'Exact values', clipInSec: 'In (s)', clipOutSec: 'Out (s)', clipNeedHead: 'Move the playhead into this clip first', clipDeleted: 'Deleted {id}',
    undo: 'Undo', redo: 'Redo', undone: 'Undone', redone: 'Redone', nothingUndo: 'Nothing to undo: it was changed elsewhere, or older versions were cleaned up', zoomFit: 'Fit', zoomIn: 'Zoom in',
    addToVideo: 'Add to video', addedToVideo: 'Added to the video', noDuration: 'This file has no readable length, so it can’t be added yet', cutDefaultTitle: 'Cut {name}', cutEmpty: 'No clips yet. Open the Library and click “Add to video” on a file.',
    edlBtn: 'Export cut list', edlTip: 'For Premiere / DaVinci Resolve / Final Cut: an EDL plus a JSON list (no ffmpeg needed)', edlDone: 'Cut list exported: {f}',
    cutRunning: 'Exporting the final video {p}%', cutFinal: 'Putting it together {p}%', cutCancel: 'Cancel export', cutCancelled: 'Export cancelled',
    clipMixedNoFinal: 'A project with motion scenes can only export a cut list for now; a final video needs footage-only projects.', clipNeedG1: 'Approve “Structure” first, then export',
    clipPreparing: 'Preparing preview {pct}%', clipPrepQueued: 'Queued for preview…', clipPrepWait: 'Preparing preview…',
    clipNoPreview: 'ffmpeg isn’t installed, so there’s no preview; editing still works', clipPrepFailed: 'Preview couldn’t be prepared; editing still works', clipSource: 'Source {n}',
    typePure: 'Footage only', typeMixed: 'Mixed', nextStep: 'Next: {x}', ctaConfirmFinal: 'Confirm final export', ctaPickLook: 'Pick a look (click a card above)', ctaExport: 'Export', menuMore: 'More',
    modeH: 'Approvals', modeGuided: 'Step by step', modeGuidedTip: 'Waits for you at every step', modeDraft: 'Review at draft', modeDraftTip: 'The AI works through to a draft; you approve everything at once after watching it', ctaApproveAll: 'Approve draft · {n} steps at once', askAll: 'The AI is done — watch the draft, then approve once', approveAllTip: 'Approves in order: {g}',
    viewScript: 'Script', viewCut: 'Cut', briefT: 'Brief', briefMsg: 'What this video should say', briefAud: 'Audience', briefPlat: 'Platform', briefDur: 'Target length', scriptSum: '{n} scenes · about {d}', scriptEmpty: 'No scenes yet. Use “Ask AI” to draft, or add footage to the video.',
    scOpen: 'Open in Cut', scRedo: 'Ask AI to rewrite', kindClip: 'Footage', kindMotion: 'Motion', atT: 'Reference', atMenuT: 'How should it be used?', chipSent: 'Added to the composer: {x}', trayT: 'Media', refsT: 'References', trayBack: 'Back to script',
    dropT: 'Drop files onto the panel', dropS: 'Videos go to Media; reference packs (.json) go to References', dropNone: 'This host version can’t take dropped files: put them in the project folder, then click “Rescan”.', dropDone: 'Added {n} file(s)', dropPart: '{ok} added, {bad} skipped (see the notice for why)', dropCancelled: 'Drop cancelled',
    trayAssetsEmpty: 'No media in this project yet.', foundN: '{n} unregistered video(s) found', refsEmpty: 'No references yet. Drop a reference pack (.json, format eas.video.ref/1), or use “Send to Director” in Opus Gallery.', refFrom: 'From', refThird: 'Third-party content, for inspiration only', refOrig: 'Original',
    refRemove: 'Remove', refRemoveSure: 'Confirm remove', refSkipped: '{n} file(s) skipped (invalid)', refRemoved: 'Removed reference “{x}”', scriptAskH: 'Ask AI to write', askScript: 'Draft / complete the script', askRefine: 'Cut to 30 seconds', askAudience: 'Rewrite for another audience',
    roleUse: 'Use this', rolePace: 'Reference pacing', roleStyle: 'Reference visual style', roleStruct: 'Reference cut structure', roleMusic: 'Reference music',
    keyH: 'Keyboard shortcuts', menuKeys: 'Shortcuts', keyNote: 'Ignored while typing in a field; Space on a button still clicks it.', kPlay: 'Play / pause', kSeek1: 'Back / forward 1 s', kFrame: 'Step one frame', kJump5: 'Jump 5 s', kEnds: 'Go to start / end', kSplit: 'Cut at the playhead', kTrimQ: 'Remove everything before the playhead', kTrimW: 'Remove everything after the playhead', kDel: 'Delete selected', kDup: 'Duplicate', kAll: 'Select all / clear selection', kMove: 'Move the selected clip earlier / later', kSnap: 'Snapping on / off', kZoom: 'Zoom the timeline in / out (also Ctrl/⌘ + wheel)', zoomOut: 'Zoom out', multiN: '{n} clips selected', multiLen: 'Footage total {d} s', multiClear: 'Clear selection', multiNote: 'Ctrl/⌘-click to add or remove, Shift-click for a range; batch actions are one step and one undo.', clipsDeleted: 'Deleted {n} clips', sortBy: 'Sort', sort_added: 'Recently added', sort_name: 'Name', sort_dur: 'Length (long → short)', sort_dur_asc: 'Length (short → long)', view_grid: 'Cards', view_list: 'List', timeJump: 'Jump to a time: seconds, m:ss, or m:ss:frames', timeBad: 'Could not read that time. Try 12.5, 1:30 or 0:03:10 (m:ss:frames).', handleIn: 'Drag to change the start', handleOut: 'Drag to change the end', tipTrim: 'In {a} · Out {b} · {d} s', kUndo: 'Undo / redo', kMark: 'Add a marker at the playhead', marksH: 'Markers', markHere: 'Add marker at playhead', markPh: 'What should happen here? e.g. cut the filler word', markAt: 'Marker in {s} at {t}s', markAdd: 'Add', markCancel: 'Cancel', refAttach: 'Reference', refPick: 'Which reference for this scene?', refGone: 'deleted', refDetach: 'Stop referencing it', shelfT: 'Media', shelfTip: 'Show / hide the media drawer: drag clips onto the timeline', shelfDrag: 'Drag onto the timeline; a click adds it after the selected clip', shelfEmpty: 'No media yet. Drop videos onto the panel, or open the library from the “⋯” menu.', markNone: 'No markers yet. Play to the spot and press M; the AI will act on the note.', markNote: 'Markers follow their clip: reordering, speed changes and splits keep them in place; trimmed-out markers are not exported.', markJump: 'Jump here', markDel: 'Delete marker', markTrimmed: 'Trimmed out', markNeedClip: 'There are no scenes yet, so a marker cannot be added', askMarks: 'Act on markers', markBox: 'Box', markBoxTip: 'Drag a box on the picture to show the AI exactly where', markBoxClear: 'Remove box', markBoxing: 'Drag on the picture to box the spot to change (Esc to cancel)', stillNoClip: 'Footage frame unavailable (no ffmpeg or proxy not ready)',
    ovAdd: 'Overlay', ovAddTip: 'Put a title card, image or transparent video on top of the picture (at the scene under the playhead)', ovAddUnit: 'Title card (name tag / lower third)', ovFromLib: 'From the library', ovLibEmpty: 'No images or videos in the library yet', ovAlpha: 'transparent', ovUnit: 'Title card', ovMedia: 'Overlay media', ovUnitPh: 'Name', ovDur: 'Length', ovAnchor: 'Anchored to {s} at {t}s', ovAbs: 'Timeline {t}s', ovX: 'Horizontal', ovY: 'Vertical', ovScale: 'Size', ovOpacity: 'Opacity', ovMoveHere: 'Move to playhead', ovLock: 'Lock', ovUnlock: 'Unlock', ovDelete: 'Delete', ovLockedNote: 'Locked: the AI can’t change it; unlock it to edit.', ovDragNote: 'Drag on the preview to move it. On the timeline, drag the block to change when it plays, or its ends to change how long. Lock it and the AI won’t touch it.', tipOv: '{a} – {b} · {d} s', ovDragLocked: 'This block is locked. Unlock it to drag.', ovSyncWarn: 'This layer follows the voice. Moving it in time puts it out of sync.', ovSyncGo: 'Move anyway', ovSyncNow: 'OK, you can drag it now.', ovAddToOverlay: 'Add as overlay', ovNeedProject: 'Open a video project first — images are laid over the picture',
    capShow: 'Captions', capTip: 'Captions generated from the dialogue timeline ({n} lines)', mixRendering: 'Rendering motion and title cards {i}/{n}', mixTip: 'Composite export: the panel renders motion and title cards, the plugin joins footage and overlays with ffmpeg (only changed parts re-render)', mixAlpha: 'Export overlays (transparent)', mixAlphaTip: 'Export only the overlay layers on a transparent background (ProRes 4444 .mov) to stack in another editor', mixNoDraft: 'Projects with footage have no draft; export the final (composite) directly', mixDraftNote: 'Overlay videos in a draft are preview quality; the final uses the originals', snapOn: 'Snapping: on', snapOff: 'Snapping: off',
    clipSplitShort: 'Cut here', focus: 'Focus', close: 'Close', summary: 'Project', exportOpt: 'Export options', none: 'None', sumTotal: 'Length', sumCount: 'Scenes', pickHint: 'Pick a clip to start editing.',
    askH: 'Ask the AI', askNote: 'One click puts this request into the chat input — no typing.', askTrim: 'Remove pauses and filler', askShort: 'Cut it to 30 seconds', askCopy: 'Make the copy shorter', askLook: 'Try another look', askMusic: 'Add music', askFix: 'Check and fix issues', askSent: 'Added to the input: {x}',
    musicPick: 'Audio in this project', musicNone2: 'No audio files found in the project (wav / mp3 / m4a / aac / ogg / flac). Put a file in the project folder and it will show up here.',
    errors: {
      'no-probe': 'Can’t tell whether this file has an audio track (e.g. webm isn’t probed), so a final video can’t be exported yet — convert it to mp4, or export the cut list instead',
      'not-pure': 'A project with motion scenes can only export a cut list', exporting: 'A final export is running — try again in a moment', busy: 'Another export is already running', 'no-ffmpeg': 'ffmpeg wasn’t found. Install it to export a final video (the cut list doesn’t need it)', 'no-encoder': 'This computer’s ffmpeg has no H.264 encoder, so a final video can’t be exported',
      disk: 'Not enough free disk space to export this video', 'source-changed': 'A source file was changed or shortened during the export — export again', stalled: 'The export made no progress for too long and was stopped', 'ffmpeg-failed': 'Export failed: a source may be damaged or the encoder isn’t supported', timeout: 'The export timed out', 'no-clips': 'This project has no footage clips', exists: 'Too many exports in the same second — try again shortly',
      'footage-render': 'Projects with footage can’t export a final video yet', 'asset-in-use': 'A clip in a project still uses this file — delete those clips first', 'plugin-too-old': 'This project needs a newer plugin version', 'no-history': 'Older versions were cleaned up, so this can’t be undone',
      'bad-op': 'That edit isn’t valid: keep cuts at least 0.2 s from the ends, and in/out inside the source length', invalid: 'That edit isn’t valid: in/out must be inside the source length and the clip at least 0.2 s', 'no-scene': 'That scene doesn’t exist',
      unverified: 'Project not confirmed yet — open it from an AI chat', conflict: 'The project just changed; refreshed', 'check-errors': 'Fix the errors first', gate: 'Pass the earlier gates first',
      'prev-gate': 'Approve the previous gate first', 'no-brief': 'The brief is empty', 'no-scenes': 'No scenes yet', 'empty-scene': 'A scene has no intent or text', 'no-candidates': 'Look options aren’t ready yet',
      'no-candidate': 'That look doesn’t exist', 'no-job': 'Job not found', 'no-asset': 'That video file wasn’t found', 'bad-asset': 'Only mp4 / mov / m4v / webm are supported', escape: 'The video must be inside the project folder', 'too-big': 'The video is over 4 GB', 'bad-id': 'Invalid library id', 'panel-lost': 'Rendering was interrupted', encoder: 'This computer can’t encode H.264', error: 'Something went wrong',
      'music-unanalyzed': 'The music isn’t analyzed yet', 'no-music': 'This project has no music', 'music-missing': 'The music file isn’t in the project', 'music-format': 'Unsupported music format', 'too-big': 'File too large', stale: 'The music changed; re-analyzing', escape: 'The file must be inside the project', decode: 'Couldn’t decode this audio'
    }
  }
}
// redoText 是插进对话框发给 AI 的原文，两种界面语言都保持中文（i18n-allow：发给 AI 的提示词）
let lang = 'zh'
function t(key, vars) {
  let s = key.split('.').reduce((o, k) => o?.[k], T[lang]) ?? key.split('.').reduce((o, k) => o?.[k], T.zh) ?? key
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.replaceAll(`{${k}}`, String(v))
  return s
}
const nm = (entry) => entry?.name?.[lang] ?? entry?.name?.zh ?? ''
const errText = (e) => t('errors.' + (e?.code ?? 'error')) !== 'errors.' + (e?.code ?? 'error') ? t('errors.' + e.code) : (e?.message ?? t('errors.error'))

// ── 与宿主通信 ───────────────────────────────────────────────
const $ = (s) => document.querySelector(s)
let seq = 0
const pending = new Map()
function rpc(method, params, timeout = 60000) {
  return new Promise((resolve, reject) => {
    const id = ++seq, tm = setTimeout(() => { pending.delete(id); reject(Object.assign(Error('timeout'), { code: 'error' })) }, timeout)
    pending.set(id, { resolve, reject, tm })
    parent.postMessage({ jsonrpc: '2.0', id, method, params }, '*')
  })
}
async function act(method, action, args = {}, timeout) {
  const r = await rpc(method, { action, cwd: ctx.cwd, ...args }, timeout)
  if (!r?.ok) throw Object.assign(Error(r?.message ?? 'error'), { code: r?.code ?? 'error', rev: r?.rev })
  return r.data
}
const state = (a, x, to) => act('panel/state', a, x, to)
const grant = (a, x) => act('panel/grant', a, x)

const ctx = { cwd: null, theme: 'dark', dock: false }   // dock：宿主把本面板停靠在对话旁（握手 context.params.dock）
function applyContext(c) {
  if (c?.theme) { ctx.theme = c.theme; document.documentElement.dataset.theme = c.theme }
  const loc = c?.locale ?? c?._meta?.eas?.locale
  if (loc) { const next = String(loc).toLowerCase().startsWith('en') ? 'en' : 'zh'; if (next !== lang) { statusMsg = ''; statusErr = false } lang = next }   // 状态栏是按旧语言生成的，换语言就清掉
  document.documentElement.lang = lang === 'en' ? 'en' : 'zh-CN'
  const cwd = c?._meta?.eas?.context?.cwd
  if (cwd) ctx.cwd = cwd
  // 只在带完整 context 的通知里更新：只带 theme / locale 的通知没有它，不能把 dock 冲成 false
  if (c?._meta?.eas?.context) ctx.dock = c._meta.eas.context.params?.dock === true
}

// ── 引擎环境 ───────────────────────────────────────────────
const mctx = new OffscreenCanvas(8, 8).getContext('2d')
// letterSpacing 会在最后一个字后面也加一份字距：测宽时扣掉，和引擎里 (n-1)×字距 的约定一致
const measureAt = (size, weight, family, tr) => { const font = `${weight} ${size}px ${family}`, px = (tr || 0) * size, ls = `${px}px`; return (s) => { mctx.font = font; mctx.letterSpacing = ls; const w = mctx.measureText(s).width; return s ? w - px : w } }
const drawEnv = VS.createDrawEnv((w, h) => new OffscreenCanvas(w, h))
const assets = {}
let prepCache = { key: null, prep: null }
function getPrep(project) {
  const key = project.id + ':' + project.rev + ':' + (assets.logoKey ?? '')
  if (prepCache.key !== key) prepCache = { key, prep: VS.prepare(project, { measureAt, assets }) }
  return prepCache.prep
}
async function loadLogo(project) {
  const p = project.brand?.logo
  if (!p) { delete assets.logo; delete drawEnv.images.logo; assets.logoKey = ''; return }
  if (assets.logoKey === p) return
  try {
    const a = await state('asset', { path: p })
    const bin = atob(a.data), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i)
    const bmp = await createImageBitmap(new Blob([u], { type: a.mime }))
    drawEnv.images.logo = bmp; assets.logo = { w: bmp.width, h: bmp.height }; assets.logoKey = p
  } catch { delete assets.logo; assets.logoKey = p }
}

// ── 配乐：读取 → 解码 → 分析 → 写回；预览出声；导出混音 ─────────────────
const audioCache = { key: null, buf: null }
let analyzing = false
async function loadAudio(p) {
  const key = p.id + '|' + p.music.file
  if (audioCache.key === key && audioCache.buf) return audioCache.buf
  const parts = []; let off = 0, total = Infinity
  while (off < total) {
    const c = await state('audio', { id: p.id, offset: off, length: 4 * 1024 * 1024 }, 120000)
    const bin = atob(c.data), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i)
    parts.push(u); off += u.length; total = c.total
    if (!u.length) break
  }
  const all = new Uint8Array(off); let o = 0; for (const u of parts) { all.set(u, o); o += u.length }
  let buf
  try { buf = await new OfflineAudioContext(2, 1, 48000).decodeAudioData(all.buffer) } catch { throw Object.assign(Error('decode'), { code: 'decode' }) }
  audioCache.key = key; audioCache.buf = buf
  return buf
}
const channelsOf = (buf) => [buf.getChannelData(0), buf.numberOfChannels > 1 ? buf.getChannelData(1) : buf.getChannelData(0)]
async function analyzeMusic(force = false) {
  if (!view?.project.music?.file || analyzing) return
  analyzing = true
  const p = view.project
  try {
    setStatus(t('analyzing')); await new Promise((r) => setTimeout(r, 30))
    if (force) audioCache.key = null
    const buf = await loadAudio(p)
    const r = VS.analyzeMusic(channelsOf(buf), buf.sampleRate)
    view = await state('music', { id: p.id, file: p.music.file, analysis: r })
    setStatus(''); renderAll()
  } catch (e) { setStatus(t('musicFailed', { m: errText(e) }), true) }
  finally { analyzing = false }
}

// 拍点条：段落色带（能量越高越亮）、拍点（强拍更长）、每场落定（实心 = 强拍、空心 = 普通拍）、播放头
const beatsCv = $('#beats')
function drawBeats() {
  const p = view?.project, tl = p ? getPrep(p).tl : null
  beatsCv.hidden = !tl?.grid
  if (!tl?.grid) return
  const dpr = Math.min(2, devicePixelRatio || 1), w = beatsCv.clientWidth, h = beatsCv.clientHeight
  if (beatsCv.width !== Math.round(w * dpr)) { beatsCv.width = Math.round(w * dpr); beatsCv.height = Math.round(h * dpr) }
  const g = beatsCv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h)
  const X = (t) => (t / tl.total) * w, css = getComputedStyle(document.documentElement)
  const ink = css.getPropertyValue('--t1').trim(), dim = css.getPropertyValue('--t3').trim(), acc = css.getPropertyValue('--accent').trim()
  const grid = VS.timelineGrid(p), start = p.music?.start ?? 0
  for (const sec of p.music?.sections ?? []) {
    const a = X(Math.max(0, sec.start - start)), b = X(Math.min(tl.total, sec.end - start))
    if (b <= a) continue
    g.globalAlpha = 0.08 + 0.22 * sec.energy; g.fillStyle = acc; g.fillRect(a, 0, b - a, h)
  }
  g.globalAlpha = 1
  for (let k = 0; grid.beatAt(k) <= tl.total; k++) {
    const x = Math.round(X(grid.beatAt(k))) + 0.5, strong = grid.isDownbeat(k)
    g.strokeStyle = strong ? ink : dim; g.globalAlpha = strong ? 0.8 : 0.45; g.lineWidth = 1
    g.beginPath(); g.moveTo(x, strong ? 3 : h - 8); g.lineTo(x, h - 2); g.stroke()
  }
  g.globalAlpha = 1
  for (const sc of tl.scenes) {
    if (sc.kind === 'footage') continue
    const x = X(sc.landing); g.beginPath(); g.arc(x, 7, 3.2, 0, Math.PI * 2)
    if (sc.onBeat === 'strong') { g.fillStyle = acc; g.fill() } else { g.strokeStyle = acc; g.lineWidth = 1.2; g.stroke() }
  }
  g.fillStyle = ink; g.fillRect(Math.round(X(playT)) - 1, 0, 2, h)
}
beatsCv.addEventListener('click', (e) => { if (!view) return; const r = beatsCv.getBoundingClientRect(); stopAudio(); playing = false; playT = ((e.clientX - r.left) / r.width) * getPrep(view.project).tl.total; followPlayhead(); renderStage() })

// 预览出声：用解码好的配乐，时间以音频时钟为准
let actx = null, src = null, clock = null
function stopAudio() { try { src?.stop() } catch {} src = null; clock = null }
async function startAudio() {
  const p = view?.project
  if (!p?.music?.file || !p.music.bpm || audioCache.key !== p.id + '|' + p.music.file) return
  actx = actx ?? new AudioContext({ sampleRate: 48000 })
  await actx.resume().catch(() => {})
  stopAudio()
  src = actx.createBufferSource(); src.buffer = audioCache.buf; src.connect(actx.destination)
  const at = (p.music.start ?? 0) + playT
  if (at >= audioCache.buf.duration) return
  src.start(0, at); clock = { ctxT: actx.currentTime, playT }
}

// 导出混音：截取片长、结尾淡出、响度对齐 −14 LUFS；前瞻限幅器把峰值压在 −1.5 dBFS（给 AAC 编码冒头留余量）
function limit(L, R, sr, ceilDb = -1.5) {
  const ceil = Math.pow(10, ceilDb / 20), n = L.length, la = Math.max(1, Math.round(0.005 * sr)), rel = 1 - Math.exp(-1 / (0.08 * sr))
  const req = new Float32Array(n)
  for (let i = 0; i < n; i++) { const a = Math.max(Math.abs(L[i]), Math.abs(R[i])); req[i] = a > ceil ? ceil / a : 1 }
  // 未来 la 个采样内的最小增益（单调队列），让增益在峰值到来之前就降下去
  const q = new Int32Array(n), gmin = new Float32Array(n); let h = 0, tl = 0
  for (let i = n - 1; i >= 0; i--) { while (tl > h && req[q[tl - 1]] >= req[i]) tl--; q[tl++] = i; while (q[h] > i + la) h++; gmin[i] = req[q[h]] }
  let g = 1
  for (let i = 0; i < n; i++) { g = gmin[i] < g ? gmin[i] : g + (1 - g) * rel; if (g > gmin[i]) g = gmin[i]; L[i] *= g; R[i] *= g }
}
// AAC 编码器会在开头多出一段预热采样（mac 系统编码器实测 2112 个），封装里没有编辑表时播放器照放，声音整体变晚。
// 各平台长度不同，不写死：用同一编码器编一段带脉冲的测试音再解码，量出实际延迟
let aacDelay = null
async function measureAacDelay(sr) {
  if (aacDelay?.sr === sr) return aacDelay.n
  const n = sr, at = Math.round(sr * 0.25), x = new Float32Array(n * 2); x[at] = 0.9; x[n + at] = 0.9
  const chunks = []; let cfg = null, err = null
  const enc = new AudioEncoder({ output: (c, m) => { chunks.push(c); if (m?.decoderConfig) cfg = m.decoderConfig }, error: (e) => { err = e } })
  enc.configure({ codec: 'mp4a.40.2', sampleRate: sr, numberOfChannels: 2, bitrate: 192000 })
  for (let i = 0; i < n; i += 1024) { const k = Math.min(1024, n - i), pl = new Float32Array(k * 2); pl.set(x.subarray(i, i + k), 0); pl.set(x.subarray(n + i, n + i + k), k); const ad = new AudioData({ format: 'f32-planar', sampleRate: sr, numberOfFrames: k, numberOfChannels: 2, timestamp: Math.round(i * 1e6 / sr), data: pl }); enc.encode(ad); ad.close() }
  await enc.flush(); enc.close()
  if (err || !cfg) return 0
  const outs = []
  const dec = new AudioDecoder({ output: (ad) => { const b = new Float32Array(ad.numberOfFrames); ad.copyTo(b, { planeIndex: 0, format: 'f32-planar' }); outs.push(b); ad.close() }, error: () => {} })
  dec.configure(cfg); for (const c of chunks) dec.decode(c); await dec.flush(); dec.close()
  let pos = 0, best = 0, i0 = 0
  for (const b of outs) { for (let i = 0; i < b.length; i++) if (Math.abs(b[i]) > best) { best = Math.abs(b[i]); pos = i0 + i } i0 += b.length }
  const delay = Math.max(0, Math.min(sr * 0.2, pos - at))
  aacDelay = { sr, n: delay }
  return delay
}
function mixMusic(buf, music, seconds, delay = 0) {
  // delay：编码器预热采样数。编码器会在最前面插入这么长的静音把内容往后推，所以从配乐里先跳过同样长度，
  // 预热之后声音正好落在时间轴上（2026-10-05 实测：方向反了会从 44ms 变成 88ms）
  const sr = buf.sampleRate, n = Math.round(seconds * sr), from = Math.round((music.start ?? 0) * sr) + delay
  const [a, b] = channelsOf(buf), L = new Float32Array(n), R = new Float32Array(n)
  const dst = Math.max(0, -from), src0 = Math.max(0, from)
  const avail = Math.max(0, Math.min(n - dst, a.length - src0))
  L.set(a.subarray(src0, src0 + avail), dst); R.set(b.subarray(src0, src0 + avail), dst)
  const fade = Math.round(Math.min(1.2, seconds * 0.15, avail / sr) * sr), endAt = dst + avail
  for (let i = 0; i < fade; i++) { const g = Math.cos((i / fade) * Math.PI / 2) ** 2, j = endAt - fade + i; if (j >= 0) { L[j] *= g; R[j] *= g } }
  const target = music.gain != null ? null : -14
  let total = 0
  for (let pass = 0; pass < 3; pass++) {
    const now = VS.loudness([L, R], sr)
    const gain = pass === 0 && music.gain != null ? music.gain : target == null || !Number.isFinite(now.integrated) ? 0 : target - now.integrated
    if (Math.abs(gain) < 0.05 && pass > 0) break
    const k = Math.pow(10, gain / 20); for (let i = 0; i < n; i++) { L[i] *= k; R[i] *= k }
    total += gain
    limit(L, R, sr)
    if (target == null) break
  }
  return { L, R, sr, loudness: VS.loudness([L, R], sr), gain: +total.toFixed(2) }
}

// ── 面板状态 ───────────────────────────────────────────────
let view = null          // panel/state load 的结果
let projects = []
let sel = 0              // 选中场景下标
let multi = new Set()    // 多选（C5）：按场景 id；空或只有 1 个 = 普通单选
let playing = false, playT = 0, lastRaf = 0, showSafe = false
let busy = false, statusMsg = '', statusErr = false, jobView = null
let cutZoom = 'fit', undoStack = [], redoStack = [], painted = false   // 实拍剪辑（3b-2）：场景条缩放档、撤销 / 重做栈、画布上是否已有内容（false 没有 / 'card' 只有占位卡：照画占位卡；true 有画面：保持上一帧）
const isClip = (s) => s?.kind === 'footage'
const hasClips = (p) => !!p?.scenes?.some(isClip)
let progressItems = [], aiOpen = false   // AI 进度（插件进程内存里的最近 30 条，hello 带回来）

let msgTimer = 0
function setStatus(msg, err = false) {
  statusMsg = msg; statusErr = err
  const m = $('#msg'); clearTimeout(msgTimer)
  if (!msg) { m.hidden = true; return }
  m.textContent = msg; m.title = msg; m.classList.toggle('err', !!err); m.hidden = false
  msgTimer = setTimeout(() => { if (statusMsg === msg) m.hidden = true }, err ? 9000 : 4500)
}

async function refresh(id) {
  const target = id ?? view?.project?.id
  if (!ctx.cwd) return
  try {
    let hello = await state('hello')
    // 面板经 tools/call 调本插件工具时，宿主会附上校验过的项目目录 —— 先调一次 video_open 让插件认下这个项目
    if (!hello.verified) { await rpc('tools/call', { name: 'video_open', arguments: {} }).catch(() => null); hello = await state('hello') }
    projects = hello.projects ?? []
    progressItems = hello.progress ?? []; renderAi()
    if (!hello.verified) { view = null; return renderEmpty('unverified') }
    const pick = target ?? hello.focus ?? projects[0]?.id
    if (!pick) { view = null; await loadLib(); return renderEmpty('none') }
    const first = view?.project?.id !== pick
    if (first) { undoStack = []; redoStack = []; selOn = false; topic = null; audioFiles = null }   // 撤销栈、选中、专题都属于当前项目
    view = await state('load', { id: pick })
    if (first) { const sc0 = getPrep(view.project).tl.scenes[0]; playT = sc0 ? Math.min(sc0.holdEnd, sc0.enterEnd + 0.3) : 0; playing = false }
    await loadLogo(view.project)
    if (hasClips(view.project)) { await loadLib(); prewarmClips() }
    if (view.cut && !cutJob) { cutJob = view.cut; cutPoll() }   // 面板重开 / 切回来：把进行中的导出接回来（进度、取消）
    if (sel >= view.project.scenes.length) sel = 0
    if (view.currentGate === 'G2' && !view.project.candidates?.length) { try { await state('candidates', { id: pick }); view = await state('load', { id: pick }) } catch {} }
    renderAll()
    if (view.project.music?.file && !view.project.music.bpm && !analyzing) analyzeMusic()
  } catch (e) { setStatus(errText(e), true) }
}

// ── 渲染界面 ───────────────────────────────────────────────
function el(tag, attrs = {}, kids = []) {
  const n = document.createElement(tag)
  for (const [k, v] of Object.entries(attrs)) { if (k === 'on') for (const [ev, fn] of Object.entries(v)) n.addEventListener(ev, fn); else if (k === 'text') n.textContent = v; else if (v !== undefined && v !== null && v !== false) n.setAttribute(k, v === true ? '' : v) }
  for (const c of [].concat(kids)) if (c != null) n.append(c)
  return n
}

// ── AI 进度条（2026-10-06）：AI 调 video_progress 说的话 + 它改东西时自动记的一条；面板顶部常驻 ─────────
function ago(at) {
  const sec = Math.max(0, Math.round((Date.now() - at) / 1000))
  return sec < 5 ? t('justNow') : sec < 60 ? t('secAgo', { n: sec }) : sec < 3600 ? t('minAgo', { n: Math.floor(sec / 60) }) : t('hourAgo', { n: Math.floor(sec / 3600) })
}
function aiText(it) {
  if (it.source === 'ai') return it.step
  const gate = it.gate ? t('gates.' + it.gate) : ''
  const q = it.quality ? t(it.quality === 'final' ? 'finalQ' : 'draftQ') : ''
  // 「开始渲染 草稿」中间带空格；「草稿已导出」开头不带
  return t('aiAuto.' + it.tool, { n: it.ops ?? 0, g: gate, q: it.tool === 'video_render' && q ? ' ' + q : q, f: it.file ?? '' })
}
// 头条：优先 AI 自己说的那句（自动条目紧跟着就来，按时间取最新会把它顶掉，真机实测 AI 的话一闪就没）；
// 之后若有「完成 / 等你 / 失败」这类要紧的自动条目才盖过它。其余自动条目做第二行小字。
function aiHeadline(items) {
  let head = -1
  for (let i = items.length - 1; i >= 0; i--) if (items[i].source === 'ai') { head = i; break }
  for (let i = items.length - 1; i > head; i--) if ((items[i].state && items[i].state !== 'working') || items[i].headline) { head = i; break }
  if (head < 0) head = items.length - 1
  const after = items.slice(head + 1).reverse().find((x) => x.source === 'auto')
  return { last: items[head], sub: after }
}
function renderAi() {
  const box = $('#ai')
  if (!progressItems.length) { box.hidden = true; return }
  const { last, sub } = aiHeadline(progressItems)
  box.hidden = false; box.replaceChildren()
  const row = el('div', { class: 'ai-row' }, [
    el('span', { class: 'ai-dot ' + (last.state ?? 'working'), 'aria-hidden': true }),
    el('span', { class: 'eyebrow', text: t('ai') }),
    el('span', { class: 'ai-step', text: aiText(last), title: last.detail ? aiText(last) + ' — ' + last.detail : aiText(last) }),
    el('span', { class: 'ai-state ' + (last.state ?? 'working'), text: t('aiState.' + (last.state ?? 'working')) }),
    el('span', { class: 'dim ai-ago', text: ago(last.at) }),
    progressItems.length > 1 ? el('button', { class: 'ghost', 'aria-expanded': aiOpen ? 'true' : 'false', on: { click: () => { aiOpen = !aiOpen; renderAi() } }, text: aiOpen ? t('aiLess') : t('aiMore') }) : null
  ])
  // 成片等你确认：按钮直接放在进度条上（真实点击走 panel/grant confirm，AI 批不了）
  const known = view?.project?.id === last.projectId ? view.jobs?.find((j) => j.jobId === last.jobId) : undefined
  const waitingFinal = last.tool === 'render_confirm' && last.jobId && (!known || known.status === 'awaiting-user')
  if (waitingFinal) row.append(el('button', { class: 'primary', on: { click: () => confirmJob(last.jobId) }, text: t('final') }))
  box.append(row)
  if (last.detail) box.append(el('div', { class: 'ai-detail dim', text: last.detail }))
  if (sub) box.append(el('div', { class: 'ai-detail dim', text: aiText(sub) + ' · ' + ago(sub.at) }))
  if (typeof last.percent === 'number') { const bar = el('div', { class: 'ai-bar', role: 'progressbar', 'aria-valuenow': last.percent, 'aria-valuemin': 0, 'aria-valuemax': 100 }, [el('i')]); bar.firstChild.style.width = last.percent + '%'; box.append(bar) }
  if (aiOpen) box.append(el('ol', { class: 'ai-list' }, progressItems.slice(-9, -1).reverse().map((it) => el('li', {}, [el('span', { class: 'ai-dot ' + (it.state ?? 'working'), 'aria-hidden': true }), el('span', { class: 'ai-step', text: aiText(it) + (it.detail ? ' — ' + it.detail : '') }), el('span', { class: 'dim ai-ago', text: ago(it.at) })]))))
}

// ── 片库（第 1 期「看」）：登记任何手段做的片子、在画布上预览；项目外的文件先放进项目再登记 ─────────────────
let lib = { assets: [], discovered: [] }, libOpen = false, libMsg = '', importOpen = false
async function loadLib() {
  try { lib = await state('assets'); libMsg = '' } catch (e) { lib = { assets: [], discovered: [] }; libMsg = errText(e) }
  if (host.media && lib.assets.length) {   // 播放能力：面板打开时问一次 ffmpeg（避免点了才失败）；缓存占用顺手读
    if (!proxyInfo) { try { proxyInfo = await state('proxy_probe') } catch { /* 还没被宿主确认：下次再问 */ } }
    try { lib.cache = await state('proxy_cache') } catch { lib.cache = null }
  }
}
const baseName = (f) => String(f).split('/').pop()
function assetMeta(a) { const p = a.probe; return p && p.duration != null ? t('assetMeta', { s: p.duration, w: p.width ?? '?', h: p.height ?? '?' }) : t('assetNoProbe') }
// 片库排序与视图（C4）：排序和网格 / 列表记在 localStorage（iframe 里不可用就只记在内存里）
const lsGet = (k) => { try { return localStorage.getItem(k) } catch { return null } }
const lsSet = (k, val) => { try { localStorage.setItem(k, val) } catch { /* 沙箱里没有存储：只在本次有效 */ } }
const SORTS = ['added', 'name', 'dur', 'dur-asc']
let assetSort = SORTS.includes(lsGet('vs.sort')) ? lsGet('vs.sort') : 'added'
function sortedAssets() {
  const a = [...lib.assets], d = (x) => x.probe?.duration ?? -1
  if (assetSort === 'name') a.sort((x, y) => baseName(x.file).localeCompare(baseName(y.file), undefined, { numeric: true }))
  else if (assetSort === 'dur') a.sort((x, y) => d(y) - d(x))
  else if (assetSort === 'dur-asc') a.sort((x, y) => d(x) - d(y))
  else a.sort((x, y) => String(y.addedAt ?? '').localeCompare(String(x.addedAt ?? '')))   // 最近登记在前（同一时刻保持原顺序）
  return a
}
function assetSortSelect(redraw) {
  const s = el('select', { 'aria-label': t('sortBy'), title: t('sortBy') }, SORTS.map((k) => el('option', { value: k, selected: k === assetSort ? true : undefined, text: t('sort_' + k.replace('-', '_')) })))
  s.onchange = () => { assetSort = s.value; lsSet('vs.sort', assetSort); redraw() }
  return s
}
async function libAct(fn) { try { await fn(); libMsg = '' } catch (e) { libMsg = errText(e) } await loadLib(); redrawLib() }
async function openOnCanvas(a) { try { await rpc('eas/canvas.call', { tool: 'canvas_open_file', args: { path: a.abs } }); libMsg = t('pinNote') } catch (e) { libMsg = errText(e) } redrawLib() }
// ── 播放（第 3a 期）：插件用 ffmpeg 出 480p 代理 → 面板经现有 RPC 一次一块（≤1MB）取 base64 → 增量拼 Blob → <video> 播 blob URL。
//    宿主只给声明了 permissions.media 的本地面板一条 `media-src blob:`（握手能力位 experimental.eas.media）；没有这个能力位就不显示「播放」。
const host = { media: false, canvas: false, drop: false, panelBusy: false }   // 握手能力位
let proxyInfo = null                            // { ffmpeg, encoder } | null（还没问到）
const MAX_PROXY_MB = 100
function applyCaps(r) {
  const e = r?.hostCapabilities?.experimental?.eas ?? {}
  host.media = !!e.media
  host.drop = !!(e.drop && Array.isArray(e.drop.rules) && e.drop.rules.length)
  host.canvas = Array.isArray(e.canvasCall) ? e.canvasCall.includes('canvas_open_file') : !!e.canvasCall
  host.panelBusy = !!e.panelBusy
}
// 「我在忙」（2026-10-19，宿主的 eas/panel.busy，握手能力位 experimental.eas.panelBusy；旧宿主不声明就不发）：
// 渲染 / 合成 / 给 AI 出画面都在这个面板里跑，关面板、移到画布、从对话移除会卸载面板、白跑一趟——告诉宿主，它会先让用户确认
// 按任务记（合成 startMix 与 AI 派的出画面 / 导出 runJob 可能同时在跑）：一个结束不能把另一个也报成不忙；label 取最近开始的那个
let hostBusy = ''
const busyWhys = []
function setBusy(on, why = 'busyRender') {
  if (on) busyWhys.push(why)
  else { const i = busyWhys.lastIndexOf(why); if (i >= 0) busyWhys.splice(i, 1) }
  busy = busyWhys.length > 0
  ovTrim()   // 看片 / 导出时备齐的预览帧，做完收回来
  const want = busyWhys.at(-1) ?? ''
  if (!host.panelBusy || hostBusy === want) return
  hostBusy = want
  parent.postMessage({ jsonrpc: '2.0', method: 'eas/panel.busy', params: want ? { busy: true, label: t(want) } : { busy: false } }, '*')
}
function whyKey(reason) {
  return ['no-ffmpeg', 'no-encoder', 'too-long', 'too-big', 'disk', 'stale', 'failed'].includes(reason) ? 'why_' + reason : 'why_failed'
}
/** 逐帧：落在「当前帧的下一帧 / 上一帧」的中点，不会因浮点误差停在同一帧或跳两帧；步长按**代理**的帧率（60fps 源在代理里是 30） */
function frameTime(cur, dir, fps, dur) {
  const f = fps > 0 && Number.isFinite(fps) ? fps : 25
  const i = Math.max(0, Math.floor(cur * f + 1e-6) + dir)
  const tt = (i + 0.5) / f
  return dur > 0 ? Math.min(tt, Math.max(0, dur - 0.5 / f)) : tt
}
function fmtTime(sec, fps) {
  const f = fps > 0 ? fps : 25, v = Number.isFinite(sec) && sec > 0 ? sec : 0, p = (n) => String(n).padStart(2, '0')
  return `${p(Math.floor(v / 60))}:${p(Math.floor(v % 60))}:${p(Math.floor((v % 1) * f + 1e-6))}`
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const stats = (window.__vsPlay = { created: 0, revoked: 0, open: 0 })   // 验收用：blob 创建 / 回收计数

function playNotes() {
  const notes = []
  const noFfmpeg = proxyInfo && proxyInfo.ffmpeg === false
  if (noFfmpeg || !host.canvas) {
    const kids = []
    if (noFfmpeg) kids.push(el('span', { text: t('playNeedFfmpeg') }))
    if (!host.canvas) kids.push(el('span', { text: t('playNeedCanvas') }))
    if (noFfmpeg) kids.push(el('button', { class: 'ghost', on: { click: async () => { try { await rpc('ui/message', { role: 'user', content: [{ type: 'text', text: t('installFfmpegText') }] }) } catch (e) { libMsg = errText(e); redrawLib() } } }, text: t('askInstall') }))
    notes.push(el('div', { class: 'dim pnote', role: 'status' }, kids))
  }
  const c = lib.cache
  if (c && c.count > 0) notes.push(el('div', { class: 'dim pnote' }, [el('span', { text: t('cacheInfo', { mb: Math.max(1, Math.round(c.bytes / 1048576)) }) }), el('button', { class: 'ghost', on: { click: () => libAct(() => state('proxy_clear')) }, text: t('cacheClear') })]))
  return notes
}

let player = null
function closePlayer() {
  const p = player; if (!p) return
  player = null
  p.cancelled = true
  try { p.video.pause(); p.video.removeAttribute('src'); p.video.load() } catch { /* 已经拆了 */ }
  if (p.url) { URL.revokeObjectURL(p.url); stats.revoked++; p.url = null }
  p.ro?.disconnect(); clearInterval(p.guard)
  document.removeEventListener('visibilitychange', p.onVis)
  if (p.making) { state('proxy_cancel', { id: p.a.id }).catch(() => {}); p.making = false }   // 生成中途关掉 = 取消，不留没人要的 ffmpeg
  state('proxy_close', { id: p.a.id, reader: p.reader }).catch(() => {})
  p.overlay.remove(); stats.open = 0
  if (host.media) loadLib().then(redrawLib).catch(() => {})   // 缓存占用变了（刚生成 / 刚取消）：刷新片库页的「播放缓存」行
}
async function openPlayer(a) {
  if (player) closePlayer()
  const reader = [...crypto.getRandomValues(new Uint8Array(12))].map((b) => b.toString(16).padStart(2, '0')).join('')
  const video = el('video', { class: 'pvid', controls: '', playsinline: '', preload: 'auto', hidden: '' })
  const stat = el('div', { class: 'pstat', role: 'status' })
  const big = el('button', { class: 'pbig', hidden: '', 'aria-label': t('playReady'), text: '▶' })
  const cancelBtn = el('button', { class: 'ghost', text: t('playCancel') })
  const prev = el('button', { 'aria-label': t('framePrev'), title: t('framePrev'), text: '◀' }), next = el('button', { 'aria-label': t('frameNext'), title: t('frameNext'), text: '▶' })
  const tc = el('span', { class: 'ptc', text: '00:00:00' })
  const close = el('button', { class: 'ghost', text: t('playClose') })
  const head = el('div', { class: 'phead' }, [el('b', { title: a.file, text: baseName(a.file) }), el('span', { class: 'dim', text: [assetMeta(a), t('playQuality')].join(' · ') }), close])
  const bar = el('div', { class: 'pbar' }, [prev, next, tc, cancelBtn])
  const overlay = el('div', { class: 'player', role: 'dialog', 'aria-modal': 'true', 'aria-label': t('playerLabel'), tabindex: '-1' }, [head, el('div', { class: 'pstage' }, [video, big, stat]), bar])
  const p = { a, reader, overlay, video, url: null, cancelled: false, making: false, fps: 25, ro: null, guard: 0, onVis: null }
  player = p; stats.open = 1
  document.body.append(overlay); overlay.focus()
  const say = (msg, fail) => { stat.textContent = msg; stat.classList.toggle('perr', !!fail); stat.hidden = !msg }
  const fail = (reason) => { say(t(whyKey(reason)), true); cancelBtn.hidden = true; if (host.canvas) stat.append(' ', el('button', { class: 'ghost', on: { click: () => { closePlayer(); openOnCanvas(a) } }, text: t('playFallback') })) }
  // 关闭 / 取消 / 键盘 / 隐藏自动暂停
  close.addEventListener('click', closePlayer)
  cancelBtn.addEventListener('click', closePlayer)
  const step = (dir) => { if (!p.url) return; video.pause(); video.currentTime = frameTime(video.currentTime, dir, p.fps, video.duration) }
  prev.addEventListener('click', () => step(-1)); next.addEventListener('click', () => step(1))
  // 方向键只在浮层有焦点时接管，并拦住原生 controls 的 ±5 秒跳转（捕获阶段）
  overlay.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); e.stopPropagation(); step(e.key === 'ArrowLeft' ? -1 : 1) }
    else if (e.key === 'Escape') { e.stopPropagation(); closePlayer() }
  }, true)
  big.addEventListener('click', async () => { big.hidden = true; try { await video.play() } catch { big.hidden = false } })
  video.addEventListener('timeupdate', () => { tc.textContent = fmtTime(video.currentTime, p.fps) })
  video.addEventListener('click', () => overlay.focus())
  // 面板被宿主隐藏（窄标签形态切到「聊」，iframe display:none，尺寸变 0）时视频会继续出声：自动暂停
  // **ResizeObserver 在 display:none 的 iframe 里根本不触发**（不跑渲染步骤，真机 M8 抓到：切到「聊」后视频继续播了 2.8 秒），
  // 所以主要靠定时检查：定时器在隐藏的 iframe 里照常跑，而隐藏时文档宽度是 0；ResizeObserver 留作辅助（可见但被压到 0 的情况）
  p.guard = setInterval(() => { if (!video.paused && (document.documentElement.clientWidth === 0 || overlay.offsetWidth === 0)) video.pause() }, 400)
  p.ro = new ResizeObserver(([en]) => { if (en.contentRect.width === 0 || en.contentRect.height === 0) video.pause() }); p.ro.observe(overlay)
  p.onVis = () => { if (document.hidden) video.pause() }; document.addEventListener('visibilitychange', p.onVis)
  try {
    // ① 生成代理（轮询状态：确定进度 / 排队 / 失败原因）
    p.making = true
    let s = await state('proxy_make', { id: a.id })
    while (!p.cancelled && (s.state === 'queued' || s.state === 'making')) {
      say(s.state === 'queued' ? t('playQueued', { n: s.queue ?? 1 }) : s.pct != null ? t('playMaking', { pct: s.pct }) : t('playMakingNoPct'))
      await sleep(500); if (p.cancelled) return
      s = await state('proxy_status', { id: a.id })
    }
    if (p.cancelled) return
    p.making = false
    if (s.state !== 'ready') return fail(s.reason)
    p.fps = s.fps || 25
    // ② 一次一块取回，增量并进 Blob（不攒大数组）
    let blob = new Blob([]), off = 0
    for (;;) {
      if (p.cancelled) return
      say(t('playLoading', { a: (off / 1048576).toFixed(1), b: (s.size / 1048576).toFixed(1) }))
      if (s.size > MAX_PROXY_MB * 1048576) return fail('too-big')
      const r = await state('proxy_chunk', { id: a.id, reader, offset: off, n: 1048576 })
      const bin = atob(r.b64), u8 = new Uint8Array(bin.length)
      for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i)
      blob = new Blob([blob, u8]); off += u8.length
      if (r.eof) break
    }
    if (p.cancelled) return
    p.url = URL.createObjectURL(blob.slice(0, blob.size, 'video/mp4')); stats.created++
    video.src = p.url; video.hidden = false; cancelBtn.hidden = true
    // 等元数据加载完再给大播放键（真机间歇抓到：刚设 src 就显示按钮，此时 readyState=0、时长未知）；解码不了就给人话，不留一个点了没反应的按钮
    const meta = await new Promise((res) => { const done = (ok) => res(ok); video.addEventListener('loadedmetadata', () => done(true), { once: true }); video.addEventListener('error', () => done(false), { once: true }); setTimeout(() => done(video.readyState >= 1), 15000) })
    if (p.cancelled) return
    if (!meta) return fail('failed')
    say(''); big.hidden = false          // 不自动起播：漫长等待后点击许可早已过期，静音自动起播会被当成坏了
  } catch (e) {
    p.making = false
    if (!p.cancelled) { if (e?.code === 'stale') return fail('stale'); say(errText(e), true) }
  }
}
function redrawLib() { if (libOpen) renderLibraryView(); else if (!view) renderEmpty('none') }
// ── 默认面板（首页）：一个主按钮 + 最近项目 + 素材行；次要操作收进 ⋯。内容放在居中的单列里（最宽 860），四周留 20px，不贴边 ──
const sech = (title, right) => el('div', { class: 'sech' }, [el('div', { class: 'eyebrow', text: title }), right ?? null])
// ── 素材封面：开场代表帧（后端 asset_cover，ffmpeg 小 JPEG，缓存在 video/.cover/）。只在卡片进入视野时才去取，最多同时 2 个；
//    取不到（没有 ffmpeg / 文件坏了）就一直是占位图，不报错。缓存键带大小 + 修改时间，素材被换过自然失效。 ──
const covers = new Map()
const coverKey = (a) => `${a.id}-${a.size ?? 0}-${Math.round(a.mtimeMs ?? 0)}`
let coverQ = [], coverBusy = 0, coverIO = null
function paintBox(box, a) {
  const c = covers.get(coverKey(a))
  if (typeof c === 'string' && !box.querySelector('img')) { box.prepend(el('img', { src: c, alt: '', draggable: 'false' })); box.classList.add('has') }
}
function paintCovers(a) { for (const box of document.querySelectorAll(`[data-cover="${a.id}"]`)) paintBox(box, a) }
async function pumpCovers() {
  while (coverBusy < 2 && coverQ.length) {
    const a = coverQ.shift(), key = coverKey(a)
    if (covers.has(key)) { paintCovers(a); continue }
    coverBusy++
    state('asset_cover', { id: a.id }).then((r) => {
      if (r?.b64) { covers.set(key, `data:image/jpeg;base64,${r.b64}`); if (covers.size > 120) covers.delete(covers.keys().next().value); paintCovers(a) } else covers.set(key, null)
    }).catch((e) => { if (e?.code === 'exporting') setTimeout(() => { coverQ.push(a); pumpCovers() }, 4000); else covers.set(key, null) })
      .finally(() => { coverBusy--; pumpCovers() })
  }
}
function wantCover(box, a) {
  box.dataset.cover = a.id
  if (typeof covers.get(coverKey(a)) === 'string') return paintBox(box, a)   // 缓存里有：直接画进这一张（它此刻还没挂进页面）
  if (covers.has(coverKey(a))) return   // 已知取不到
  if (!coverIO) coverIO = new IntersectionObserver((es) => { for (const e of es) if (e.isIntersecting) { coverIO.unobserve(e.target); const x = e.target.__asset; if (x && !coverQ.some((q) => q.id === x.id)) { coverQ.push(x); pumpCovers() } } }, { rootMargin: '240px' })
  box.__asset = a; coverIO.observe(box)
}
const dur = (a) => (a.probe?.duration > 0 ? fmtLen(a.probe.duration) : '')
function coverBtn(a, onClick, label) {
  const box = el(onClick ? 'button' : 'span', { class: 'cover', ...(onClick ? { 'aria-label': label, title: label, on: { click: onClick } } : {}) }, [icon('film'), dur(a) ? el('span', { class: 'dur', text: dur(a) }) : null, onClick ? el('span', { class: 'play' }, [icon('play')]) : null])
  wantCover(box, a); return box
}
let assetView = lsGet('vs.view') === 'list' ? 'list' : 'grid'   // 默认卡片；列表是可选的
function viewSeg(redraw) {
  return el('span', { class: 'segc iconseg' }, [['grid', 'view_grid'], ['list', 'view_list']].map(([k, key]) => el('button', { class: assetView === k ? 'on' : '', 'aria-pressed': String(assetView === k), 'aria-label': t(key), title: t(key), on: { click: () => { assetView = k; lsSet('vs.view', k); redraw() } } }, [icon(k)])))
}
function homeAsset(a, mode = assetView) {
  const nodur = !(a.probe?.duration > 0), noFfmpeg = proxyInfo && proxyInfo.ffmpeg === false
  const open = host.media ? () => !noFfmpeg && openPlayer(a) : host.canvas ? () => openOnCanvas(a) : null
  const openLabel = host.media ? t('playLabel') : t('openCanvas')
  const menu = [...(host.media && host.canvas ? [{ label: t('openCanvas'), onClick: () => openOnCanvas(a) }] : []), { label: t('removeAsset'), onClick: () => libAct(() => state('asset_remove', { id: a.id })) }]
  const more = el('button', { class: 'ghost icon', 'data-pop': '1', 'aria-label': t('menuMore'), title: t('menuMore'), on: { click: (ev) => openPop(ev.currentTarget, menu) } }, [icon('more')])
  const info = el('div', { class: 'ainfo' }, [el('b', { title: a.file, text: baseName(a.file) }), el('span', { class: 'dim', text: [a.probe?.width ? `${a.probe.width}×${a.probe.height}` : t('assetNoProbe'), a.source || null].filter(Boolean).join(' · ') })])   // 时长在封面角标上，「来源未填」不占一级信息
  const isImg = /\.(png|jpe?g|webp)$/i.test(a.file)   // 图片只能放叠加轨：按钮换成「放到叠加轨」，没有项目时禁用
  const add = isImg
    ? el('button', { class: 'primary', disabled: !view ? true : undefined, title: !view ? t('ovNeedProject') : '', on: { click: () => addToVideo(a) }, text: t('ovAddToOverlay') })
    : el('button', { class: 'primary', disabled: nodur ? true : undefined, title: nodur ? t('noDuration') : '', on: { click: () => addToVideo(a) }, text: t('addToVideo') })
  const cov = coverBtn(a, open && !(noFfmpeg && host.media) ? open : null, openLabel)
  return mode === 'list' ? el('div', { class: 'acard lrow' }, [cov, info, el('div', { class: 'row' }, [add, more])])
    : el('div', { class: 'acard card' }, [cov, info, el('div', { class: 'row' }, [add, more])])
}
function homeView(kind, { back = false } = {}) {
  for (const id of ['head', 'main', 'script']) $('#' + id).hidden = true
  const box = $('#empty'); box.hidden = false; box.replaceChildren()
  const home = el('div', { class: 'home' }); box.append(home)
  if (back) home.append(el('button', { class: 'ghost backlink', on: { click: () => { libOpen = false; renderAll() } } }, [icon('left'), t('libBack')]))
  // ① 开始：一个主按钮（开一个接好导演台的 AI 对话）+ 一个次要入口（导入）
  const msg = el('p', { class: 'dim', role: 'status' })
  const acts = []
  // 停靠时旁边就是对话：主按钮 = 往它的输入框放一枚「我要做一条新片」chip；独立面板 = 开一个接好导演台的对话
  if (kind !== 'unverified') acts.push(ctx.dock
    ? el('button', { class: 'primary lg', on: { click: async () => { msg.textContent = ''; try { await rpc('ui/message', { role: 'user', content: [{ type: 'text', text: t('startNewText') }] }) } catch (e) { msg.textContent = errText(e) } } }, text: t('startNew') })
    : el('button', { class: 'primary lg', on: { click: async () => { msg.textContent = ''; try { await rpc('panel/chat.open', {}) } catch (e) { msg.textContent = t('chatFailed', { m: e?.message || String(e) }) } } }, text: t('startChat') }))
  if (kind === 'none') acts.push(el('button', { class: 'ghost lg', 'aria-pressed': String(importOpen), on: { click: () => { importOpen = !importOpen; redrawLib() } }, text: t('startImport') }))
  home.append(el('section', { class: 'hero' }, [el('div', { class: 'hero-t' }, [el('b', { text: kind === 'unverified' ? t('unverified') : back ? t('libTitle') : t('emptyTitle') }),
    kind === 'unverified' || back ? null : el('p', { text: ctx.dock ? t('emptyBodyDock') : t('emptyBody') })]), acts.length ? el('div', { class: 'hero-a' }, acts) : null, msg]))
  if (kind === 'unverified') return
  // 导入（展开才显示）
  if (importOpen) {
    const inp = el('input', { type: 'text', placeholder: t('importPath'), 'aria-label': t('importPath') })
    home.append(el('section', { class: 'importcard' }, [el('span', { class: 'hint', text: t('importHint') }), el('div', { class: 'row' }, [inp,
      el('button', { class: 'primary', on: { click: () => inp.value.trim() && libAct(() => state('asset_add', { path: inp.value.trim() })) }, text: t('importBtn') }),
      el('button', { on: { click: () => libAct(async () => {}) }, text: t('rescan') })])]))
  }
  // ② 最近项目
  if (!back && projects.length) home.append(el('section', { class: 'sec' }, [sech(`${t('openList')} · ${projects.length}`), el('div', { class: 'plist' }, projects.slice(0, 6).map((p) => el('button', { class: 'prow', on: { click: () => refresh(p.id) } }, [el('b', { text: p.message || p.id }), el('span', { class: 'dim', text: t('scenesN', { n: p.scenes ?? 0 }) })])))]))
  // ③ 素材
  if (kind === 'none' || back) {
    const found = (lib.discovered ?? []).filter((x) => !x.registered)
    if (lib.assets.length) home.append(el('section', { class: 'sec' }, [sech(t('assetsH', { n: lib.assets.length }), el('span', { class: 'tools' }, [assetSortSelect(redrawLib), viewSeg(redrawLib)])), el('div', { class: assetView === 'list' ? 'alist' : 'agrid' }, sortedAssets().map((x) => homeAsset(x)))]))
    else home.append(el('section', { class: 'emptycard' }, [icon('film'), el('b', { text: t('libEmptyTitle') }), el('span', { class: 'dim', text: host.drop ? t('libEmptyDrop') : t('libEmptyHint') }), host.drop ? null : el('button', { on: { click: () => libAct(async () => {}) }, text: t('rescan') })]))
    if (found.length) home.append(el('section', { class: 'sec' }, [sech(t('found', { n: found.length })), el('div', { class: 'alist' }, found.slice(0, 20).map((f) => el('div', { class: 'acard frow' }, [el('span', { class: 'athumb' }, [icon('film')]),
      el('div', { class: 'ainfo' }, [el('b', { class: 'fn', title: f.path, text: baseName(f.path) }), el('span', { class: 'dim', text: f.probe ? assetMeta(f) : f.path })]), el('div', { class: 'row' }, [el('button', { on: { click: () => libAct(() => state('asset_add', { path: f.path })) }, text: t('register') })])])))]))
    if (lib.assets.length && host.media) home.append(...playNotes())
  }
  if (libMsg) home.append(el('p', { class: 'dim', role: 'status', text: libMsg }))
}
function renderLibraryView() { homeView('none', { back: true }) }
function renderEmpty(kind) { homeView(kind) }

// ── 图标（与宿主一致的线性图标，1.7 描边）与弹出菜单 ──────────────────────────
const IC = {
  play: '<path d="M8 5.5v13l11-6.5z" fill="currentColor" stroke="none"/>', pause: '<rect x="6.5" y="5" width="4" height="14" rx="1" fill="currentColor" stroke="none"/><rect x="13.5" y="5" width="4" height="14" rx="1" fill="currentColor" stroke="none"/>',
  more: '<circle cx="5" cy="12" r="1.4" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none"/><circle cx="19" cy="12" r="1.4" fill="currentColor" stroke="none"/>',
  frame: '<path d="M4 8V5.5A1.5 1.5 0 0 1 5.5 4H8M16 4h2.5A1.5 1.5 0 0 1 20 5.5V8M20 16v2.5a1.5 1.5 0 0 1-1.5 1.5H16M8 20H5.5A1.5 1.5 0 0 1 4 18.5V16"/>',
  down: '<path d="m6 9 6 6 6-6"/>', cut: '<circle cx="6" cy="6" r="2.6"/><circle cx="6" cy="18" r="2.6"/><path d="M20 4 8 15.5M14.5 14.5 20 20M8 8.5l4 3.5"/>',
  mute: '<path d="M11 5 6.5 9H3v6h3.5L11 19z"/><path d="m16 9 5 6M21 9l-5 6"/>', trash: '<path d="M4 7h16M9 7V4.5h6V7M6.5 7l.9 12.5h9.2L17.5 7"/>',
  left: '<path d="M19 12H5m5.5-6L5 12l5.5 6"/>', right: '<path d="M5 12h14m-5.5-6L19 12l-5.5 6"/>', spark: '<path d="M12 3.5l1.7 4.9 4.9 1.7-4.9 1.7L12 16.7l-1.7-4.9L5.4 10l4.9-1.7z"/>',
  at: '<circle cx="12" cy="12" r="3.5"/><path d="M15.5 8.5v5a2.5 2.5 0 0 0 5 0V12a8.5 8.5 0 1 0-3.3 6.7"/>', upload: '<path d="M12 16V5m-4.5 4.5L12 5l4.5 4.5M5 19h14"/>', plus: '<path d="M12 5v14M5 12h14"/>',
  grid: '<rect x="4" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5"/>', list: '<path d="M9 6.5h11M9 12h11M9 17.5h11M4.5 6.5h.01M4.5 12h.01M4.5 17.5h.01"/>', film: '<rect x="4" y="5" width="16" height="14" rx="2.5"/><path d="M4 9.5h16M4 14.5h16M9 5v14M15 5v14"/>', minus: '<path d="M5 12h14"/>', magnet: '<path d="M6 3v8a6 6 0 0 0 12 0V3h-4v8a2 2 0 0 1-4 0V3z"/><path d="M6 7h4M14 7h4"/>', x: '<path d="M6 6l12 12M18 6 6 18"/>', flag: '<path d="M6 21V4M6 5h11l-2.5 4 2.5 4H6"/>', check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>', music: '<path d="M9 18V6l10-2v12"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="16.5" cy="16" r="2.5"/>'
}
function icon(n) { const tp = document.createElement('template'); tp.innerHTML = `<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${IC[n]}</svg>`; return tp.content.firstChild }
let pop = null
function closePop() { if (pop) { pop.remove(); pop = null } document.removeEventListener('pointerdown', popOutside, true) }
function popOutside(e) { if (pop && !pop.contains(e.target) && !e.target.closest?.('[data-pop]')) closePop() }
// items：{sub} 小标题 · {note} 说明 · {hr} 分隔 · {label, icon?, check?, disabled?, title?, onClick}
function openPop(anchor, items) {
  closePop()
  pop = el('div', { class: 'pop', role: 'menu' }, items.map((it) => it.hr ? el('hr') : it.sub ? el('div', { class: 'sub', text: it.sub }) : it.note ? el('div', { class: 'note', text: it.note }) :
    el('button', { role: 'menuitem', disabled: it.disabled ? true : undefined, title: it.title ?? '', on: { click: () => { closePop(); it.onClick?.() } } }, [it.icon ? icon(it.icon) : null, el('span', { style: 'flex:1;text-align:left', text: it.label }), it.check ? icon('check') : null])))
  document.body.append(pop)
  const r = anchor.getBoundingClientRect(), pw = pop.offsetWidth, ph = pop.offsetHeight
  pop.style.top = `${Math.max(8, Math.min(anchor.point ? r.top : r.bottom + 6, innerHeight - ph - 8))}px`; pop.style.left = `${Math.max(8, Math.min(anchor.point ? r.left : r.right - pw, innerWidth - pw - 8))}px`
  document.addEventListener('pointerdown', popOutside, true)
}
window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && pop) { e.stopPropagation(); closePop() } }, true)

let topic = null, selOn = false, renderProg = null   // 检查器专题（look / music / issues / ask）、用户是否点选过某一块、渲染进度条
const nonInfo = () => view.issues.filter((x) => x.level !== 'info')
function renderAll() {
  renderAi()
  if (!view) return
  $('#empty').hidden = true
  $('#head').hidden = false; $('#main').hidden = viewMode === 'script'; $('#script').hidden = viewMode !== 'script'
  renderHeader(); pruneMulti()
  if (viewMode === 'script') { renderScript(); return }
  renderStrip(); renderInspector(); renderStage(); renderPills()
}

function renderHeader() {
  const p = view.project, clips = hasClips(p), pure = clips && p.scenes.every(isClip)
  $('#title').textContent = p.brief.message; $('#title').title = p.brief.message
  $('#meta').textContent = `${p.format.aspect} · ${pure ? t('typePure') : clips ? t('typeMixed') : nm(VS.TYPES[p.type])}`
  // 进度点：每道闸门一个点 + 最后的导出；当前步写出名字（窄宽只剩点）
  const gl = [...Object.keys(view.gates), 'G5'], cg = view.currentGate
  const steps = $('#steps'); steps.replaceChildren(...gl.map((g) => {
    const st = g === 'G5' ? '' : view.gates[g]
    return el('li', { class: [st === 'approved' ? 'done' : '', st === 'stale' ? 'stale' : '', cg === g ? 'now' : ''].filter(Boolean).join(' '), title: t('gates.' + g) })
  }))
  steps.title = `${Math.max(1, gl.indexOf(cg) + 1)}/${gl.length} ${t('gates.' + cg)}`
  $('#vsw').replaceChildren(...[['script', 'viewScript'], ['cut', 'viewCut']].map(([m, k]) => el('button', { class: viewMode === m ? 'on' : '', 'aria-pressed': String(viewMode === m), on: { click: () => setViewMode(m) }, text: t(k) })))
  renderActs()
}

// 主按钮 = 下一步（闸门确认）；走完变「导出」。吃掉了闸门芯片、闸门提示行和底栏的导出按钮
function ctaState() {
  const p = view.project, errs = view.issues.filter((x) => x.level === 'error').length, cg = view.currentGate
  const awaiting = view.jobs?.find((j) => j.status === 'awaiting-user')
  const next = (k, fn) => ({ label: t('nextStep', { x: t(k) }), onClick: fn })
  let c
  const open = Object.keys(view.gates).filter((g) => view.gates[g] !== 'approved')
  if (awaiting) c = { label: t('ctaConfirmFinal'), onClick: () => confirmJob(awaiting.jobId) }
  else if (p.mode === 'draft' && open.length > 1) {   // 只剩一道时就是普通的「下一步：确认 X」，不说「一次通过 1 道」
    // 「做到草稿再确认」：一个按钮批完全部未过的闸门；对拍要等配乐分析完，错误要先修
    c = { label: t('ctaApproveAll', { n: open.length }), title: t('approveAllTip', { g: open.map((g) => t('gates.' + g)).join(' → ') }), onClick: approveAllGates }
    if (open.includes('G4') && !p.music?.bpm) c = { ...c, disabled: true, title: t('g4wait'), onClick: null }
    else if (errs) c = { ...c, disabled: true, title: t('blocked', { n: errs }), onClick: null }
    else if (view.pendingGate?.gate === 'ALL') c.title = t('askAll') + (view.pendingGate.note ? ' · ' + view.pendingGate.note : '')
    return c
  }
  else if (cg === 'G0') c = next('g0btn', () => approveGate('G0'))
  else if (cg === 'G1') c = next('g1btn', () => approveGate('G1'))
  else if (cg === 'G2') c = { label: t('ctaPickLook'), disabled: true, title: p.candidates?.length ? t('g2') : t('g2load') }
  else if (cg === 'G3') c = next('g3btn', () => approveGate('G3'))
  else if (cg === 'G4') c = p.music?.bpm ? next('g4btn', () => approveGate('G4')) : { label: t('nextStep', { x: t('g4btn') }), disabled: true, title: t('g4wait') }
  else c = { label: t('ctaExport'), onClick: (ev) => openExportMenu(ev.currentTarget.parentElement.querySelector('.caret')) }
  if (!awaiting && errs && cg !== 'G0' && cg !== 'G2' && cg !== 'G5') c = { ...c, disabled: true, title: t('blocked', { n: errs }), onClick: null }
  const stale = ['G0', 'G1', 'G2', 'G3', 'G4'].find((g) => view.gates[g] === 'stale')
  if (stale && stale === cg && !c.disabled) c.title = t('stale', { g: t('gates.' + stale) })
  if (view.pendingGate && view.pendingGate.gate === cg && !c.disabled) c.title = t('ask', { g: t('gates.' + cg) }) + (view.pendingGate.note ? ' · ' + view.pendingGate.note : '')
  return c
}
function exportItems() {
  const p = view.project, errs = view.issues.filter((x) => x.level === 'error').length, clips = hasClips(p), pure = clips && p.scenes.every(isClip), running = cutJob?.state === 'running' && cutJob.projectId === p.id
  const off = busy || running
  // v3 S1d：有实拍或叠加了片库素材 → 合成导出（插件 ffmpeg 拼）；纯实拍且没有叠加 → 原来的剪辑导出；纯动效只叠字卡 → 面板直接渲染（字卡画进每一帧）
  const hasOv = (p.tracks ?? []).some((tr) => !tr.hidden && tr.clips.length), hasMedia = (p.tracks ?? []).some((tr) => !tr.hidden && tr.clips.some((c) => c.kind === 'media'))
  const mix = clips ? !(pure && !hasOv) : hasMedia
  const gateTip = !view.finalAllowed ? (pure ? t('clipNeedG1') : t('stale', { g: t('gates.' + view.currentGate) })) : errs ? t('blocked', { n: errs }) : ''
  const draft = { label: t('draft'), disabled: off || !!errs || clips, title: clips ? t('mixNoDraft') : errs ? t('blocked', { n: errs }) : hasMedia ? t('mixDraftNote') : '', onClick: () => exportClick('draft') }
  const fin = { label: t('final'), disabled: off || !!errs || !view.finalAllowed, title: gateTip || (mix ? t('mixTip') : ''), onClick: mix ? () => startMix(false) : pure ? startCut : () => exportClick('final') }
  const alpha = { label: t('mixAlpha'), disabled: off || !!errs || !view.finalAllowed, title: gateTip || t('mixAlphaTip'), onClick: () => startMix(true) }
  const edl = { label: t('edlBtn'), disabled: off || !!errs, title: t('edlTip'), onClick: exportEdl }
  const hasCap = !!p.events?.length && p.captions?.show !== false
  if (!clips) return [draft, fin, ...(hasOv || hasCap ? [alpha] : [])]
  return [fin, edl, ...(hasOv || hasCap ? [alpha] : [])]
}
function openExportMenu(anchor) { openPop(anchor, [{ sub: t('exportOpt') }, ...exportItems()]) }
function openMoreMenu(anchor) {
  const p = view.project, clips = hasClips(p), pure = clips && p.scenes.every(isClip)
  openPop(anchor, [
    ...(projects.length > 1 ? [{ sub: t('pick') }, ...projects.slice(0, 8).map((x) => ({ label: (x.message || x.id).slice(0, 28), check: x.id === p.id, onClick: () => { sel = 0; selOn = false; topic = null; refresh(x.id) } })), { hr: true }] : []),
    { label: t('libBtn'), onClick: async () => { libOpen = true; await loadLib(); renderLibraryView() } },
    ...(pure ? [] : [{ label: t('look'), onClick: () => openTopic('look') }]),
    { label: t('music'), onClick: () => openTopic('music') },
    { label: t('marksH'), onClick: () => openTopic('marks') },
    { label: t('menuKeys'), onClick: () => openTopic('keys') },
    { hr: true },
    { label: t('safe'), check: showSafe, onClick: () => { showSafe = !showSafe; sizePreview() } },
    ...(p.events?.length ? [{ label: t('capShow'), check: p.captions?.show !== false, title: t('capTip', { n: p.events.length }), onClick: () => patch([{ op: 'set', path: 'captions.show', value: p.captions?.show === false }]) }] : []),
    { hr: true }, { sub: t('modeH') },
    ...[['guided', 'modeGuided', 'modeGuidedTip'], ['draft', 'modeDraft', 'modeDraftTip'], ['auto', 'autoLabel', 'auto']].map(([m, k, tip]) => ({ label: t(k), check: (p.mode ?? 'guided') === m, title: t(tip), onClick: async () => { if (p.mode === m) return; try { view = await grant('mode', { id: p.id, mode: m }); renderAll() } catch (e) { setStatus(errText(e), true) } } }))
  ])
}
function renderActs() {
  if (!view) return
  const acts = $('#acts'); acts.replaceChildren()
  const running = cutJob?.state === 'running' && cutJob.projectId === view.project.id
  if (busy && renderProg) { acts.append(el('span', { class: 'prog' }, [el('span', { text: renderProg.text }), el('span', { class: 'bar' }, [el('i', { style: `width:${renderProg.pct}%` })])])); return }
  if (running) { acts.append(el('span', { class: 'prog' }, [el('span', { text: t(cutJob.step === 'final' ? 'cutFinal' : 'cutRunning', { p: cutJob.pct ?? 0 }) }), el('span', { class: 'bar' }, [el('i', { style: `width:${cutJob.pct ?? 0}%` })]), el('button', { class: 'ghost', style: 'height:24px', on: { click: () => { state('cut_cancel', { jobId: cutJob.jobId }).catch((e) => setStatus(errText(e), true)) } }, text: t('cutCancel') })])); return }
  const iss = nonInfo(), hasErr = iss.some((x) => x.level === 'error')
  if (iss.length) acts.append(el('button', { class: 'badge ' + (hasErr ? 'err' : 'warn'), title: t('issues'), 'aria-label': t('issues'), on: { click: () => openTopic('issues') } }, [el('span', { class: 'n', text: String(iss.length) })]))
  acts.append(el('button', { class: 'ghost icon d', 'data-pop': '1', 'aria-label': t('menuMore'), title: t('menuMore'), on: { click: (ev) => openMoreMenu(ev.currentTarget) } }, [icon('more')]))
  const c = ctaState()
  const cta = el('button', { class: 'primary lg cta', disabled: c.disabled ? true : undefined, title: c.title ?? '', on: { click: (ev) => c.onClick?.(ev) }, text: c.label })
  const caret = el('button', { class: 'primary lg caret', 'data-pop': '1', 'aria-label': t('exportOpt'), title: t('exportOpt'), on: { click: (ev) => openExportMenu(ev.currentTarget) } }, [icon('down')])
  acts.append(el('span', { class: 'split' }, [cta, caret]))
}
function openTopic(k) { topic = k; selOn = false; renderInspector(); renderPills() }
function closeIns() { topic = null; markDraft = null; markSel = null; selOn = false; renderInspector(); renderStrip(); renderPills() }

function selectScene(i) {
  const p = view.project, sc = getPrep(p).tl.scenes[i]
  multi.clear(); sel = i; selOn = true; topic = null; playT = isClip(p.scenes[i]) ? sc.start : sc.enterEnd + 0.2; playing = false; stopAudio()
  renderStrip(); renderInspector(); renderStage(); renderPills()
}
// 总览条（全部片段）+ 聚焦条（选中附近 6 块，带名字）。含实拍：块宽按时长取对数压缩、最小 44px，放不下横向滚动（适配 / 放大）；纯动效按时长比例铺满
function renderStrip() {
  const p = view.project, prep = getPrep(p), strip = $('#strip'); strip.replaceChildren()
  const byScene = (id) => view.issues.filter((x) => x.scene === id)
  const clips = hasClips(p)
  const durs = prep.tl.scenes.map((sc, i) => sc.end - sc.start - (i < prep.tl.scenes.length - 1 ? sc.transOut : 0))
  const wgt = durs.map((d) => Math.log2(1 + Math.max(0.2, d))), sumW = wgt.reduce((a, b) => a + b, 0) || 1
  const unit = Math.max(8, ((strip.clientWidth || 360) - 2 * wgt.length) / sumW), lin = cutZoom === 'zoom'   // 适配档：时长取对数压缩；放大档：线性（块宽 = 时长 × pps，最小 44px）
  const labelOf = (s) => isClip(s) ? assetName(s.asset) : (s.text?.title ?? s.text?.number ?? (s.text?.body ?? [])[0] ?? s.intent ?? '')
  const block = (i, long) => {
    const s = p.scenes[i], iss = byScene(s.id), dur = durs[i], clip = isClip(s), lvl = iss.some((x) => x.level === 'error') ? 'err' : iss.some((x) => x.level === 'warn') ? 'warn' : ''
    return { s, dur, clip, lvl, main: labelOf(s), long, i }
  }
  const mk = (b, style) => el('div', { class: 'blk' + (b.clip ? ' clip' : '') + (selOn && (b.i === sel || multi.has(b.s.id)) ? ' on' : '') + (multi.size > 1 && multi.has(b.s.id) ? ' multi' : ''), tabindex: '0', 'data-i': String(b.i), ...thumbAttrs(b), style, title: `${b.s.id} · ${b.dur.toFixed(1)}s · ${b.main}`, on: { click: (ev) => (ev.shiftKey || ev.metaKey || ev.ctrlKey ? multiSelect(b.i, ev) : selectScene(b.i)), keydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); selectScene(b.i) } } } }, [
    el('span', { class: 'n', text: `${b.i + 1} · ${b.dur.toFixed(1)}s${b.clip && b.s.mute ? ' · ' + t('clipMute') : b.clip && b.s.volume != null && b.s.volume !== 1 ? ' · ' + Math.round(b.s.volume * 100) + '%' : ''}${b.clip && b.s.speed != null && b.s.speed !== 1 ? ' · ' + b.s.speed + '×' : ''}` }), b.long ? el('span', { class: 'tx', text: String(b.main) }) : null, b.lvl ? el('i', { class: 'dot ' + b.lvl }) : null, ...(b.clip && !b.long && cutZoom === 'zoom' ? [el('i', { class: 'th l', 'data-handle': 'in', title: t('handleIn') }), el('i', { class: 'th r', 'data-handle': 'out', title: t('handleOut') })] : [])])
  stripGeom = []
  let left = 0
  prep.tl.scenes.forEach((sc, i) => {
    const b = block(i, false), w = Math.max(44, Math.round(lin ? durs[i] * pps : wgt[i] * unit))
    stripGeom.push({ left, w }); left += w + 3
    strip.append(mk(b, clips ? `flex:none;width:${w}px` : `flex:${Math.max(0.6, b.dur).toFixed(2)} 1 0`))
  })
  // 纯动效项目的块按 flex 铺满，算出来的宽度对不上：按真实排版量一遍，图钉才落得准
  if (!clips) stripGeom = [...strip.querySelectorAll('.blk')].map((b) => ({ left: b.offsetLeft, w: b.offsetWidth }))
  if (clips) { strip.append(el('i', { class: 'sphead', id: 'sphead' })); drawPins(prep); stripPlayhead(); const g = stripGeom[sel]; if (g && selOn) strip.scrollLeft = Math.max(0, Math.min(strip.scrollLeft, g.left - 8), g.left + g.w + 8 - strip.clientWidth) }
  else drawPins(prep)
  renderOvLane(prep)
  // 聚焦条：选中那块的前后各几块（没选中就从头）
  const focus = $('#focus'); focus.replaceChildren()
  const lo = Math.max(0, Math.min(sel - 2, p.scenes.length - 6))
  for (let i = lo; i < Math.min(p.scenes.length, lo + 6); i++) { const b = block(i, true); focus.append(mk(b, `flex:${Math.max(0.3, Math.log2(1 + b.dur)).toFixed(2)} 1 0`)) }
  $('#focusLab').textContent = t('focus')
  const zs = $('#zoomSeg'); zs.replaceChildren(); zs.hidden = !clips
  if (clips) zs.append(el('button', { class: cutZoom === 'fit' ? 'on' : '', on: { click: () => zoomTo(0) }, text: t('zoomFit') }), el('button', { 'aria-label': t('zoomOut'), title: t('zoomOut'), on: { click: () => zoomBy(1 / 1.7) } }, [icon('minus')]), el('button', { class: cutZoom === 'zoom' ? 'on' : '', on: { click: () => zoomBy(1.7) }, text: t('zoomIn') }), el('button', { class: snapOn ? 'on' : '', 'aria-pressed': String(snapOn), title: t('kSnap') + ' (N)', 'aria-label': t('kSnap'), on: { click: toggleSnap } }, [icon('magnet')]))
  drawRuler(); drawWave(); loadWaves(); applyThumbs(); runThumbs()
  drawBeats(); renderShelf()
}
// ── 素材抽屉（D5）：剪辑视图里的一排素材卡（封面 + 名字），按住拖到时间线 / 聚焦条上，落点线同重排；点一下 = 加到当前选中那段后面。
//    拖动用指针事件（不用 HTML5 拖放：它在 iframe 里要被宿主的 drop 抢，也没法被真实鼠标验收）；松手才发一条 insert（= 一条撤销）。
let shelfOpen = lsGet('vs.shelf') === '1', sdrag = null
function renderShelf() {
  const btn = $('#shelfBtn'), box = $('#shelf'); if (!btn || !box) return
  const ob = $('#ovBtn')
  if (ob) { ob.replaceChildren(icon('plus'), t('ovAdd')); ob.title = t('ovAddTip'); ob.onclick = (ev) => openAddOverlay(ev.currentTarget) }
  const n = lib.assets.length
  btn.textContent = `${t('shelfT')} · ${n}`; btn.className = 'ghost' + (shelfOpen ? ' on' : ''); btn.setAttribute('aria-pressed', String(shelfOpen)); btn.title = t('shelfTip')
  btn.onclick = () => { shelfOpen = !shelfOpen; lsSet('vs.shelf', shelfOpen ? '1' : '0'); renderShelf() }
  box.hidden = !shelfOpen; box.replaceChildren()
  if (!shelfOpen) return
  if (!n) { box.append(el('span', { class: 'sempty', text: t('shelfEmpty') })); return }
  for (const a of lib.assets) {
    const nodur = !(a.probe?.duration > 0), cv = coverBtn(a, null)
    const it = el('div', { class: 'sitem' + (nodur ? ' nodur' : ''), 'data-a': a.id, title: nodur ? t('noDuration') : t('shelfDrag') }, [cv, el('span', { class: 'nm', text: baseName(a.file) })])
    if (!nodur) it.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || !view) return
      sdrag = { a, it, x0: e.clientX, y0: e.clientY, on: false, pid: e.pointerId, ghost: null, box: null, idx: 0, others: [] }
    })
    box.append(it)
  }
}
const sdropBox = (x, y) => { const hit = document.elementFromPoint(x, y); return hit?.closest?.('#focus') ? $('#focus') : hit?.closest?.('#strips') ? $('#strip') : null }
function endShelfDrag(commit) {
  const d = sdrag; if (!d) return
  sdrag = null; d.ghost?.remove(); d.it.classList.remove('drag')
  for (const b of [$('#strip'), $('#focus')]) b.querySelector('.dropline')?.remove()
  if (!d.on) { if (commit && view) addToVideo(d.a); return }   // 没拖动 = 点一下：加到选中那段后面
  if (!commit || !view || !d.box) return
  const p = view.project, { idx, others } = d, known = new Set(p.scenes.map((x) => x.id))
  let after
  if (idx > 0) after = p.scenes[+others[idx - 1].dataset.i]?.id ?? null
  else { const f = others.length ? +others[0].dataset.i : 0; after = f - 1 >= 0 ? (p.scenes[f - 1]?.id ?? null) : null }
  patch([{ op: 'insert', after, scene: { kind: 'footage', asset: d.a.id } }]).then((ok) => {
    if (!ok) return
    const i = view.project.scenes.findIndex((x) => !known.has(x.id)); if (i < 0) return
    sel = i; selOn = true; topic = null; const sc = getPrep(view.project).tl.scenes[i]; if (sc) playT = sc.start
    renderAll(); setStatus(t('addedToVideo'))
  })
}
window.addEventListener('pointermove', (e) => {
  const d = sdrag; if (!d || e.pointerId !== d.pid) return
  if (!d.on) {
    if (Math.hypot(e.clientX - d.x0, e.clientY - d.y0) < 6) return
    d.on = true; playing = false; stopAudio(); d.it.classList.add('drag')
    d.ghost = el('div', { class: 'shelfghost', text: baseName(d.a.file) }); document.body.append(d.ghost)
  }
  e.preventDefault()
  d.ghost.style.left = `${e.clientX + 12}px`; d.ghost.style.top = `${e.clientY + 12}px`
  const box = sdropBox(e.clientX, e.clientY)
  for (const b of [$('#strip'), $('#focus')]) if (b !== box) b.querySelector('.dropline')?.remove()
  d.box = box
  if (box) {
    const r = box.getBoundingClientRect(); if (box.id === 'strip') box.scrollLeft += e.clientX < r.left + 28 ? -14 : e.clientX > r.right - 28 ? 14 : 0
    showDrop(d, e.clientX)
  }
})
window.addEventListener('pointerup', (e) => { if (sdrag && e.pointerId === sdrag.pid) endShelfDrag(true) })
window.addEventListener('pointercancel', () => endShelfDrag(false))
window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && sdrag?.on) { e.stopPropagation(); endShelfDrag(false) } }, true)
let stripGeom = []
// ── 时间线标记（D3）：用户或 AI 留在某场景某处的一句话。图钉画在条带顶边，跟着场景走（重排 / 变速 / 切开后位置自己跟）；
//    点图钉 = 跳到那里并在检查器里改备注 / 删除；M 键在播放头加一条。数据在 project.markers，AI 读得到（video_get 摘要）。
let markSel = null, markDraft = null
function drawPins(prep) {
  const strip = $('#strip'); strip.querySelectorAll('.pin').forEach((x) => x.remove())
  for (const m of VS.markerTimes(view.project, prep.tl)) {
    if (m.t == null) continue
    strip.append(el('i', { class: 'pin' + (markSel === m.id ? ' on' : ''), 'data-m': m.id, title: m.note, tabindex: '0', style: `left:${xOfTime(m.t)}px`, on: { click: (ev) => { ev.stopPropagation(); openMark(m) }, keydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openMark(m) } } } }))
  }
}
function openMark(m) { markSel = m.id; markDraft = null; boxing = null; seekTo(m.t); topic = 'marks'; selOn = false; renderInspector(); renderStrip(); renderPills(); placeMarkBox() }
// 实拍场景记素材里的秒数，动效场景记场景内的秒数（引擎 markerTimes 两种都认）
function addMarkHere() {
  if (!view) return
  const p = view.project, tl = getPrep(p).tl, sc = sceneAtT(tl, playT), s = sc && p.scenes[tl.scenes.indexOf(sc)]
  if (!s) return setStatus(t('markNeedClip'), true)
  const at = isClip(s) ? clipHere(s) : Math.round(Math.max(0, playT - sc.start) * 1000) / 1000
  if (at == null) return setStatus(t('clipNeedHead'), true)
  if (playing) togglePlay()   // 框选要停在这一帧上
  setStatus(''); markDraft = { scene: s.id, at }; markSel = null; boxing = null; topic = 'marks'; selOn = false; renderInspector(); renderStrip(); renderPills(); placeMarkBox()
  $('#inspector input.markin')?.focus()
}
// ── 框选：在预览画面上拖出一块区域挂到标记上（box = 成片画幅上的比例 [x,y,宽,高]），AI 由此知道「是哪里」
let boxing = null   // null | { target: 'draft' | 标记 id, x0, y0, cur }
const markBoxEl = el('div', { class: 'markbox', hidden: '' }); $('#screen').append(markBoxEl)
function pvRectIn() { const r = pv.getBoundingClientRect(), b = $('#screen').getBoundingClientRect(); return { x: r.left - b.left, y: r.top - b.top, w: r.width, h: r.height, r } }
function shownBox() {
  if (boxing?.cur) return boxing.cur
  if (markDraft) return markDraft.box ?? null
  const m = markSel && view?.project.markers?.find((x) => x.id === markSel)
  return m?.box ?? null
}
function placeMarkBox() {
  const bx = view && !$('#screen').hidden ? shownBox() : null
  markBoxEl.hidden = !bx; $('#screen').classList.toggle('boxing', !!boxing)
  if (!bx) return
  const r = pvRectIn()
  Object.assign(markBoxEl.style, { left: `${r.x + bx[0] * r.w}px`, top: `${r.y + bx[1] * r.h}px`, width: `${bx[2] * r.w}px`, height: `${bx[3] * r.h}px` })
}
function startBoxing(target) { boxing = { target }; setStatus(t('markBoxing')); placeMarkBox() }
function boxAt(e) { const { r } = pvRectIn(); return [Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)), Math.max(0, Math.min(1, (e.clientY - r.top) / r.height))] }
$('#screen').addEventListener('pointerdown', (e) => {
  if (!boxing || e.button !== 0) return
  e.preventDefault(); const [x, y] = boxAt(e); boxing = { ...boxing, x0: x, y0: y, cur: null, pid: e.pointerId }
  $('#screen').setPointerCapture?.(e.pointerId)
})
$('#screen').addEventListener('pointermove', (e) => {
  if (boxing?.pid !== e.pointerId) return
  const [x, y] = boxAt(e), r3 = (v) => Math.round(v * 1000) / 1000
  boxing.cur = [r3(Math.min(x, boxing.x0)), r3(Math.min(y, boxing.y0)), r3(Math.abs(x - boxing.x0)), r3(Math.abs(y - boxing.y0))]
  placeMarkBox()
})
$('#screen').addEventListener('pointerup', (e) => {
  if (boxing?.pid !== e.pointerId) return
  const bx = boxing.cur, target = boxing.target; boxing = null; setStatus('')
  if (!bx || bx[2] < 0.01 || bx[3] < 0.01) { placeMarkBox(); return }   // 误点不算
  if (target === 'draft') { if (markDraft) markDraft.box = bx; renderInspector(); placeMarkBox(); $('#inspector input.markin')?.focus(); return }
  const m = view.project.markers?.find((x) => x.id === target); placeMarkBox()
  if (m) markPatch({ op: 'mark', id: m.id, scene: m.scene, at: m.at, note: m.note, box: bx })
})
window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && boxing) { e.stopPropagation(); boxing = null; setStatus(''); placeMarkBox() } }, true)
const markPatch = (op) => patch([op])
function marksGroup(p, head) {
  const tl = getPrep(p).tl, ms = VS.markerTimes(p, tl).sort((a, b) => (a.t ?? 1e9) - (b.t ?? 1e9)), fmt = (x) => `${Math.floor(x / 60)}:${(x % 60).toFixed(1).padStart(4, '0')}`
  const kids = [head(`${t('marksH')}${ms.length ? ' · ' + ms.length : ''}`)]
  if (markDraft) {
    const d = markDraft, inp = el('input', { class: 'markin', type: 'text', maxlength: '120', placeholder: t('markPh'), 'aria-label': t('markPh') })
    const ok = async () => { const note = inp.value.trim(); if (!note) return inp.focus(); markDraft = null; boxing = null; placeMarkBox(); await markPatch({ op: 'mark', scene: d.scene, at: d.at, note, ...(d.box ? { box: d.box } : {}) }) }
    const cancel = () => { markDraft = null; boxing = null; placeMarkBox(); renderInspector() }
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); ok() } else if (e.key === 'Escape' && !e.isComposing) { e.stopPropagation(); cancel() } })   // 组字中的回车 / Esc 归输入法
    const boxBtn = d.box
      ? el('button', { class: 'ghost', title: t('markBoxTip'), on: { click: () => { d.box = null; renderInspector(); placeMarkBox() } }, text: t('markBoxClear') })
      : el('button', { class: 'ghost', title: t('markBoxTip'), on: { click: () => startBoxing('draft') } }, [icon('frame'), t('markBox')])
    kids.push(el('div', { class: 'markrow draft' }, [el('span', { class: 'hint', text: t('markAt', { s: d.scene, t: d.at.toFixed(1) }) }), inp, el('div', { class: 'row2' }, [el('button', { class: 'primary', on: { click: ok }, text: t('markAdd') }), boxBtn, el('button', { class: 'ghost', on: { click: cancel }, text: t('markCancel') })])]))
  } else kids.push(el('button', { class: 'ghost wide', on: { click: addMarkHere } }, [icon('flag'), t('markHere') + ' (M)']))
  if (!ms.length && !markDraft) kids.push(el('span', { class: 'hint', text: t('markNone') }))
  for (const m of ms) {
    const inp = el('input', { class: 'markin', type: 'text', maxlength: '120', value: m.note, 'aria-label': t('markPh') })
    inp.addEventListener('change', () => { const note = inp.value.trim(); if (!note) { inp.value = m.note; return } if (note !== m.note) markPatch({ op: 'mark', id: m.id, scene: m.scene, at: m.at, note }) })
    inp.addEventListener('focus', () => { if (m.t != null && markSel !== m.id) { markSel = m.id; seekTo(m.t); renderStrip() } })
    kids.push(el('div', { class: 'markrow' + (markSel === m.id ? ' on' : '') + (m.t == null ? ' gone' : '') }, [
      el('div', { class: 'row2' }, [el('button', { class: 'ghost tm', disabled: m.t == null ? true : undefined, title: t('markJump'), on: { click: () => openMark(m) }, text: m.t == null ? t('markTrimmed') : fmt(m.t) }), el('span', { class: 'hint', text: `${m.scene} · ${m.at.toFixed(1)}s` }),
        m.box
          ? el('button', { class: 'ghost icon', 'aria-label': t('markBoxClear'), title: t('markBoxClear'), on: { click: () => markPatch({ op: 'mark', id: m.id, scene: m.scene, at: m.at, note: m.note, box: null }) } }, [icon('frame')])
          : el('button', { class: 'ghost icon', disabled: m.t == null ? true : undefined, 'aria-label': t('markBox'), title: t('markBoxTip'), on: { click: () => { openMark(m); startBoxing(m.id) } } }, [icon('frame')]),
        el('button', { class: 'ghost icon', 'aria-label': t('markDel'), title: t('markDel'), on: { click: () => { if (markSel === m.id) markSel = null; markPatch({ op: 'unmark', id: m.id }) } } }, [icon('x')])]),
      inp]))
  }
  kids.push(el('span', { class: 'hint', text: t('markNote') }))
  return kids
}
// 播放头竖线：落在它所在的那一块里；播放时把它保持在可见范围内
function stripPlayhead() {
  const h = $('#sphead'), tl = view ? getPrep(view.project).tl : null
  if (!h || !tl) return
  const i = tl.scenes.indexOf(sceneAtT(tl, playT)), sc = tl.scenes[i], g = stripGeom[i]
  if (!sc || !g) { h.hidden = true; return }
  h.hidden = false
  const x = g.left + g.w * Math.max(0, Math.min(1, (playT - sc.start) / Math.max(0.05, sc.end - sc.start)))
  h.style.left = `${x}px`
  const st = $('#strip')
  if (playing && (x < st.scrollLeft + 8 || x > st.scrollLeft + st.clientWidth - 8)) st.scrollLeft = Math.max(0, x - st.clientWidth * 0.3)
}
// 窄宽药丸：观感 / 配乐 / 问题 / 让 AI 帮你（宽屏由 CSS 隐藏——它们在「⋯」和检查器摘要里）
function renderPills() {
  if (!view) return
  const p = view.project, clips = hasClips(p), pure = clips && p.scenes.every(isClip), iss = nonInfo()
  const pills = $('#pills'); pills.replaceChildren()
  const mkp = (k, label, ic) => el('button', { class: topic === k ? 'on' : '', on: { click: () => openTopic(k) } }, [ic ? icon(ic) : null, label])
  if (!pure) pills.append(mkp('look', t('look')))
  pills.append(mkp('music', t('music')), mkp('issues', t('issues') + (iss.length ? ' · ' + iss.length : '')), mkp('ask', t('askH'), 'spark'))
}


// ── 实拍片段的检查器与操作（3b-2）──────────────────────────────
// 画面上当前这一帧在素材里的时间（点按钮的那一刻现算，不用渲染时的旧值——检查器不会随播放头重画）：
// <video> 已经定位好就取它的 currentTime，否则按播放头换算；播放头不在这个片段里返回 null。说话处切开不能差半个字
function clipHere(s) {
  const p = view.project, sc = getPrep(p).tl.scenes[p.scenes.findIndex((x) => x.id === s.id)]
  if (!sc || playT < sc.start - 1e-6 || playT > sc.end + 1e-6) return null
  const want = s.in + (playT - sc.start) * (s.speed ?? 1), pl = players.find((x) => x.sceneId === s.id)   // 变速：时间线上走 1 秒，素材里走 speed 秒
  const v = pl && pl.el.readyState >= 2 && !pl.el.seeking && Math.abs(pl.el.currentTime - want) < 0.3 ? pl.el.currentTime : want
  return Math.round(Math.max(s.in, Math.min(s.out, v)) * 1000) / 1000
}
// 音量（0–200%，100% = 原音量）：拖动时只改读数，松手才发一条 volume；预览里用 WebAudio 增益、导出用 ffmpeg volume（>100% 自动限幅）
function volumeRow(s, apply) {
  const cur = Math.round((s.volume ?? 1) * 100), lab = el('span', { class: 'mono', text: cur + '%' })
  const r = el('input', { type: 'range', min: 0, max: 200, step: 5, value: cur, 'aria-label': t('clipVol'), style: 'width:100%;accent-color:var(--accent)' })
  const send = apply ?? ((val) => patch([{ op: 'volume', id: s.id, value: val }]))
  r.oninput = () => { lab.textContent = r.value + '%' }
  r.onchange = () => send(+r.value / 100)
  const reset = el('button', { class: 'ghost icon', title: t('clipVolReset'), 'aria-label': t('clipVolReset'), disabled: cur === 100 ? true : undefined, on: { click: () => send(1) } }, [icon('x')])
  return el('div', { class: 'field' }, [el('div', { class: 'frow2' }, [el('label', { text: t('clipVol') }), el('span', { class: 'fval' }, [lab, reset])]), r])
}
// 速度（0.25–4×，1× = 原速）：常用档一键切 + 自定义数字；变速后片段在时间线上变短 / 变长，后面的片段自动顺延；导出里音高保持
const SPEEDS = [0.5, 0.75, 1, 1.5, 2]
function speedRow(s, apply) {
  const cur = s.speed ?? 1, send = apply ?? ((val) => patch([{ op: 'speed', id: s.id, value: val }]))
  const seg = el('span', { class: 'segc' }, SPEEDS.map((x) => el('button', { class: cur === x ? 'on' : '', 'aria-pressed': String(cur === x), on: { click: () => cur !== x && send(x) }, text: x + '×' })))
  const num = el('input', { type: 'number', min: '0.25', max: '4', step: '0.05', 'aria-label': t('clipSpeed'), style: 'width:7ch', value: String(cur) })
  num.onchange = () => { const x = parseFloat(num.value); if (Number.isFinite(x) && x >= 0.25 && x <= 4) send(Math.round(x * 1000) / 1000); else num.value = String(cur) }
  return el('div', { class: 'field' }, [el('div', { class: 'frow2' }, [el('label', { text: t('clipSpeed') }), el('span', { class: 'fval' }, [cur !== 1 ? el('span', { class: 'dim', text: t('clipSpeedNote', { d: ((s.out - s.in) / cur).toFixed(1) }) }) : null, num])]), seg])
}
// 折叠区的一行摘要：不展开也知道现在的音量 / 速度
const soundSummary = (s) => [s.mute ? t('clipMute') : Math.round((s.volume ?? 1) * 100) + '%', (s.speed ?? 1) + '×'].join(' · ')
function clipInspector(p, s) {
  const idx = p.scenes.indexOf(s), n = p.scenes.length
  const act_ = (key, field, cls) => el('button', { class: cls, on: { click: () => { const at = clipHere(s); if (at == null) return setStatus(t('clipNeedHead'), true); setStatus(''); patch(field === 'split' ? [{ op: 'split', id: s.id, at }] : [{ op: 'trim', id: s.id, [field]: at }]) } } }, typeof key === 'string' ? [t(key)] : key)
  const mute = el('input', { type: 'checkbox', 'aria-label': t('clipMute') }); mute.checked = s.mute === true
  mute.onchange = () => patch([{ op: 'mute', id: s.id, value: mute.checked }])
  const num = (key, field) => { const i = el('input', { type: 'number', step: '0.1', min: '0', 'aria-label': t(key) }); i.value = String(s[field]); i.onchange = () => { const v = parseFloat(i.value); if (Number.isFinite(v)) patch([{ op: 'trim', id: s.id, [field]: Math.round(v * 1000) / 1000 }]); else i.value = String(s[field]) }; return el('div', { class: 'row' }, [el('span', { class: 'lab', text: t(key) }), i]) }
  return [
    el('div', { class: 'group' }, [
      el('div', { class: 'hd' }, [el('div', { class: 'eyebrow', text: t('clipN', { i: idx + 1, n }) }), el('button', { class: 'ghost icon close', 'aria-label': t('close'), on: { click: closeIns } }, [icon('x')])]),
      el('h4', { title: assetName(s.asset), text: assetName(s.asset) }),
      el('span', { class: 'hint', text: t('clipRange', { a: fmtT(s.in), b: fmtT(s.out), d: ((s.out - s.in) / (s.speed ?? 1)).toFixed(1) }) })]),
    el('div', { class: 'group' }, [
      el('div', { class: 'group2' }, [act_('clipIn', 'in'), act_('clipOut', 'out')]),
      act_([icon('cut'), t('clipSplitShort'), el('kbd', { text: 'S' })], 'split', 'primary lg'),
      el('details', { class: 'more' }, [el('summary', {}, [el('span', { text: t('clipSound') }), el('span', { class: 'fsum', text: soundSummary(s) })]),
        el('div', { class: 'moreb' }, [el('label', { class: 'sw' }, [el('span', { style: 'display:flex;gap:8px;align-items:center' }, [icon('mute'), t('clipMute')]), mute]), volumeRow(s), speedRow(s)])]),
      el('div', { class: 'row' }, [
        el('span', { class: 'segc', style: 'flex:none' }, [el('button', { disabled: idx === 0 ? true : undefined, 'aria-label': t('clipPrev'), title: t('clipPrev'), on: { click: () => moveScene(idx, -1) } }, [icon('left')]), el('button', { disabled: idx >= n - 1 ? true : undefined, 'aria-label': t('clipNext'), title: t('clipNext'), on: { click: () => moveScene(idx, 1) } }, [icon('right')])]),
        el('span', { style: 'flex:1' }), el('button', { class: 'ghost', style: 'flex:none', on: { click: () => deleteScene(s) } }, [icon('trash'), t('clipDelete')])])]),
    el('details', { class: 'exact' }, [el('summary', { text: t('clipExact') }), num('clipInSec', 'in'), num('clipOutSec', 'out')])
  ]
}
async function splitHere() {
  if (!view) return
  const s = view.project.scenes[sel]
  if (!isClip(s)) return
  const at = clipHere(s)
  if (at == null) return setStatus(t('clipNeedHead'), true)
  setStatus(''); await patch([{ op: 'split', id: s.id, at }])
}
async function moveScene(idx, dir) {
  const p = view.project, s = p.scenes[idx], after = dir < 0 ? (idx >= 2 ? p.scenes[idx - 2].id : null) : p.scenes[idx + 1]?.id
  if (dir > 0 && after === undefined) return
  if (await patch([{ op: 'move', id: s.id, after }])) { sel = view.project.scenes.findIndex((x) => x.id === s.id); renderStrip(); renderInspector() }
}
async function deleteScene(s) {
  const prevRev = view.project.rev
  if (await patch([{ op: 'remove', id: s.id }])) showToast(t('clipDeleted', { id: s.id }), t('undo'), undoEdit)
  void prevRev
}

// ── 撤销 / 重做：每次面板改动记一条 {to: 回到的 rev, from: 改完后的 rev}；只在「现在的 rev 正好是 from」时生效，AI 或别处改过就作废 ──
//    key：同一块的同一个数字连着微调（一格一格点时长、推滑杆）合成一步，不然点了二十几下就要撤二十几次；拖动不传 key，各算一步
const UNDO_MERGE_MS = 1500
function pushUndo(from, to, key = null) {
  if (to === from) return
  const last = undoStack[undoStack.length - 1], now = performance.now()
  if (key && last?.key === key && last.from === from && now - last.at < UNDO_MERGE_MS) { last.from = to; last.at = now } else undoStack.push({ pid: view.project.id, to: from, from: to, key, at: now })
  if (undoStack.length > 50) undoStack.shift()
  redoStack = []
}
async function restoreTo(e, onDone) {
  if (!view) return false
  // 栈项只认它自己的项目：切过项目、或现在的 rev 不是当时改完的那个（AI 或别处改过）就作废，不盲目回滚
  if (e.pid !== view.project.id || view.project.rev !== e.from) { undoStack = []; redoStack = []; setStatus(t('nothingUndo'), true); return false }
  try { const before = view.project.rev; view = await state('restore', { id: view.project.id, fromRev: before, toRev: e.to }); onDone(before, view.project.rev)
    // 还原会生成新 rev：栈里「改完后是 e.to」的那些项，现在的内容对应新 rev——改过去，连续撤销 / 重做才接得上
    for (const arr of [undoStack, redoStack]) for (const x of arr) if (x.pid === e.pid && x.from === e.to) x.from = view.project.rev
    sel = Math.min(sel, Math.max(0, view.project.scenes.length - 1)); renderAll(); return true }
  catch (err) { undoStack = []; redoStack = []; setStatus(errText(err), true); if (err.code === 'conflict') refresh(); return false }
}
async function undoEdit() { const e = undoStack.pop(); if (!e) return setStatus(t('nothingUndo'), true); if (await restoreTo(e, (before, now) => redoStack.push({ pid: view.project.id, to: before, from: now }))) { hideToast(); setStatus(t('undone')) } }
async function redoEdit() { const e = redoStack.pop(); if (!e) return; if (await restoreTo(e, (before, now) => undoStack.push({ pid: view.project.id, to: before, from: now }))) setStatus(t('redone')) }
let toastEl = null, toastTimer = 0
function hideToast() { if (toastEl) toastEl.hidden = true }
function showToast(msg, label, fn) {
  if (!toastEl) { toastEl = el('div', { class: 'toast', role: 'status' }); document.body.append(toastEl) }
  clearTimeout(toastTimer)
  toastEl.replaceChildren(el('span', { text: msg }), el('button', { on: { click: () => { hideToast(); fn() } }, text: label }))
  toastEl.hidden = false; toastTimer = setTimeout(hideToast, 7000)
}
// ── 键盘（B1）：键位写成一张表（动作与按键分开）。只在剪辑视图、没开播放器、焦点不在输入框里时生效 ──
let snapOn = true   // 吸附开关（N）：B4 的手柄 / 拖动用
const KEYHELP = [['Space / K', 'kPlay'], ['J / L', 'kSeek1'], ['← / →', 'kFrame'], ['Shift + ← / →', 'kJump5'], ['Home / End', 'kEnds'], ['S', 'kSplit'], ['Q', 'kTrimQ'], ['W', 'kTrimW'], ['Delete', 'kDel'], ['Ctrl/⌘ + D', 'kDup'], ['Ctrl/⌘ + A · Esc', 'kAll'], ['Alt + ← / →', 'kMove'], ['N', 'kSnap'], ['M', 'kMark'], ['= / −', 'kZoom'], ['Ctrl/⌘ + Z · Shift + Z · Y', 'kUndo']]
const inTextField = (tg) => !!tg && (tg.isContentEditable || (/^(INPUT|TEXTAREA|SELECT)$/.test(tg.tagName) && !['range', 'checkbox'].includes(tg.type)))
function togglePlay() { if (!view) return; vctx?.resume?.().catch(() => {}); const total = getPrep(view.project).tl.total; if (playT >= total - 0.01) playT = 0; playing = !playing; if (playing) startAudio(); else stopAudio(); renderStage() }
// 跳到某个时间：播放中也行（配乐重新对表）；选中跟着播放头所在的那一块
function seekTo(tt) {
  if (!view) return
  const total = getPrep(view.project).tl.total, was = playing
  if (was) stopAudio()
  playT = Math.max(0, Math.min(total, tt)); followPlayhead(); renderStage()
  if (was) startAudio()
}
async function trimHere(field) {
  if (!view || !selOn) return
  const s = view.project.scenes[sel]; if (!isClip(s)) return
  const at = clipHere(s); if (at == null) return setStatus(t('clipNeedHead'), true)
  setStatus(''); await patch([{ op: 'trim', id: s.id, [field]: at }])
}
async function dupScene() {
  if (!view || !selOn) return
  const p = view.project, s = p.scenes[sel]; if (!s) return
  const { id, ...rest } = structuredClone(s), known = new Set(p.scenes.map((x) => x.id))
  if (await patch([{ op: 'insert', after: id, scene: rest }])) { const i = view.project.scenes.findIndex((x) => !known.has(x.id)); if (i >= 0) { sel = i; selOn = true; renderAll() } }
}
// ── 多选与批量操作（C5）：Ctrl/⌘ 点击切换、Shift 点击连选、Ctrl/⌘+A 全选、Esc 取消；批量操作 = 一次 patch = 一条撤销 ──
function pruneMulti() { if (!view) { multi.clear(); return } const ids = new Set(view.project.scenes.map((s) => s.id)); for (const id of [...multi]) if (!ids.has(id)) multi.delete(id) }
function multiSelect(i, ev) {
  const ps = view.project.scenes, id = ps[i].id
  if (ev.shiftKey && selOn && ps[sel]) { const a = Math.min(sel, i), b = Math.max(sel, i); multi = new Set(ps.slice(a, b + 1).map((s) => s.id)) }
  else { if (!multi.size && selOn && ps[sel]) multi.add(ps[sel].id); if (multi.has(id)) multi.delete(id); else multi.add(id) }
  if (multi.size === 1) { const only = ps.findIndex((s) => s.id === [...multi][0]); multi.clear(); sel = only; selOn = true }
  else if (multi.size === 0) selOn = false
  else { sel = i; selOn = true }
  topic = null; renderStrip(); renderInspector(); renderPills()
}
const multiScenes = () => view.project.scenes.filter((s) => multi.has(s.id))
function selectAll() { if (!view || !view.project.scenes.length) return; multi = new Set(view.project.scenes.map((s) => s.id)); selOn = true; topic = null; renderStrip(); renderInspector(); renderPills() }
function clearMulti() { if (!multi.size) return false; multi.clear(); renderStrip(); renderInspector(); renderPills(); return true }
async function multiMute(value) {
  const ids = multiScenes().filter(isClip).map((s) => s.id); if (!ids.length) return
  await patch(ids.map((id) => ({ op: 'mute', id, value })))
}
async function multiDup() {
  const list = multiScenes(), p = view.project; if (list.length < 2) return
  const last = list[list.length - 1].id, known = new Set(p.scenes.map((x) => x.id))
  const ops = [...list].reverse().map((s) => { const { id, ...rest } = structuredClone(s); return { op: 'insert', after: last, scene: rest } })   // 反着插，每个都插在最后一个后面：结果顺序和原来一致
  if (await patch(ops)) { multi = new Set(view.project.scenes.filter((x) => !known.has(x.id)).map((x) => x.id)); const i = view.project.scenes.findIndex((x) => multi.has(x.id)); if (i >= 0) sel = i; selOn = true; renderAll() }
}
async function multiDelete() {
  const ids = multiScenes().map((s) => s.id); if (ids.length < 2) return
  if (await patch(ids.map((id) => ({ op: 'remove', id })))) { multi.clear(); selOn = false; renderAll(); showToast(t('clipsDeleted', { n: ids.length }), t('undo'), undoEdit) }
}
function multiInspector(p) {
  const list = multiScenes(), clips = list.filter(isClip), allMuted = clips.length > 0 && clips.every((s) => s.mute), tot = clips.reduce((a, s) => a + (s.out - s.in) / (s.speed ?? 1), 0)
  return [el('div', { class: 'group' }, [el('div', { class: 'hd' }, [el('div', { class: 'eyebrow', text: t('multiN', { n: list.length }) }), el('button', { class: 'ghost icon close', 'aria-label': t('close'), on: { click: () => { clearMulti() } } }, [icon('x')])]),
      el('span', { class: 'hint', text: tot ? t('multiLen', { d: tot.toFixed(1) }) : '' })]),
    el('div', { class: 'group' }, [
      ...(clips.length ? [el('button', { on: { click: () => multiMute(!allMuted) } }, [icon('mute'), allMuted ? t('clipUnmute') : t('clipMute')])] : []),
      ...(clips.length ? [volumeRow(clips[0], async (val) => { await patch(clips.map((c) => ({ op: 'volume', id: c.id, value: val }))) }), speedRow(clips[0], async (val) => { await patch(clips.map((c) => ({ op: 'speed', id: c.id, value: val }))) })] : []),
      el('button', { on: { click: multiDup } }, [t('kDup')]),
      el('button', { on: { click: multiDelete } }, [icon('trash'), t('clipDelete')]),
      el('button', { class: 'ghost', on: { click: () => { clearMulti() } } }, [t('multiClear')])]),
    el('span', { class: 'hint', text: t('multiNote') })]
}
function toggleSnap() { snapOn = !snapOn; setStatus(t(snapOn ? 'snapOn' : 'snapOff')); if (view) renderStrip() }
window.addEventListener('keydown', (e) => {
  if (player || !view || viewMode !== 'cut' || e.defaultPrevented) return
  const tg = e.target
  if (inTextField(tg)) return   // 在输入框里打字不触发
  const mod = e.metaKey || e.ctrlKey, k = e.key, lk = k.toLowerCase(), plain = !mod && !e.altKey, fps = view.project.format?.fps || 30
  const onBtn = !!tg && (/^(BUTTON|A|SUMMARY)$/.test(tg.tagName) || tg.getAttribute?.('role') === 'menuitem')
  const go = (fn) => { e.preventDefault(); fn() }
  if (mod && !e.altKey && lk === 'z') go(() => (e.shiftKey ? redoEdit() : undoEdit()))
  else if (mod && !e.altKey && !e.shiftKey && lk === 'y') go(redoEdit)
  else if (mod && !e.altKey && !e.shiftKey && lk === 'd') go(multi.size > 1 ? multiDup : dupScene)
  else if (mod && !e.altKey && !e.shiftKey && lk === 'a') go(selectAll)
  else if (e.altKey && !mod && !e.shiftKey && (k === 'ArrowLeft' || k === 'ArrowRight')) { if (selOn) go(() => moveScene(sel, k === 'ArrowLeft' ? -1 : 1)) }
  else if (!plain) return
  else if (k === ' ') { if (!onBtn) go(togglePlay) }   // 焦点在按钮上时空格留给按钮自己（点击），不重复触发
  else if (!e.shiftKey && lk === 'k') go(togglePlay)
  else if (!e.shiftKey && lk === 'j') go(() => seekTo(playT - 1))
  else if (!e.shiftKey && lk === 'l') go(() => seekTo(playT + 1))
  else if (k === 'ArrowLeft' || k === 'ArrowRight') {
    if (tg?.tagName === 'SELECT' || (tg?.type === 'range' && tg.id !== 'scrub')) return
    go(() => { playing = false; stopAudio(); seekTo(playT + (k === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 5 : 1 / fps)) })
  } else if (k === 'Home') go(() => seekTo(0))
  else if (k === 'End') go(() => seekTo(getPrep(view.project).tl.total))
  else if (k === '=' || k === '+') go(() => zoomBy(1.7))
  else if (k === '-') go(() => zoomBy(1 / 1.7))
  else if (e.shiftKey) return
  else if (lk === 's' && isClip(view.project.scenes[sel])) go(splitHere)
  else if (lk === 'q') go(() => trimHere('in'))
  else if (lk === 'w') go(() => trimHere('out'))
  else if (lk === 'n') go(toggleSnap)
  else if (lk === 'm' && view.project.scenes.length) go(addMarkHere)
  else if ((k === 'Delete' || k === 'Backspace') && selOn) go(() => (multi.size > 1 ? multiDelete() : deleteScene(view.project.scenes[sel])))
  else if (k === 'Escape' && multi.size) go(clearMulti)
})
// 片库「加入视频」：没有项目就先建一个空的剪辑项目；插在选中场景之后
async function addToVideo(a) {
  if (/\.(png|jpe?g|webp)$/i.test(a.file)) { if (!view) return setStatus(t('ovNeedProject'), true); libOpen = false; renderAll(); return addOverlay('media', a) }
  try {
    const fresh = !view
    if (fresh) { view = await state('cut_new', { message: t('cutDefaultTitle', { name: baseName(a.file).replace(/\.[^.]+$/, '') }) }); sel = 0 }
    const p = view.project, after = fresh ? null : (p.scenes[sel]?.id ?? null), prevRev = p.rev, known = new Set(p.scenes.map((x) => x.id))
    view = await state('patch', { id: p.id, baseRev: p.rev, ops: [{ op: 'insert', after, scene: { kind: 'footage', asset: a.id } }] })
    if (!fresh) pushUndo(prevRev, view.project.rev)
    const i = view.project.scenes.findIndex((x) => !known.has(x.id)); if (i >= 0) { sel = i; selOn = true }
    libOpen = false; libMsg = ''; projects = (await state('hello')).projects ?? projects
    const sc = getPrep(view.project).tl.scenes[sel]; if (sc) playT = sc.start; playing = false
    renderAll(); setStatus(t('addedToVideo'))
  } catch (e) { libMsg = errText(e); redrawLib() }
}

function sceneField(s, key, label) {
  const ta = el('textarea', { rows: key === 'title' ? 2 : 1, 'aria-label': label })
  ta.value = s.text?.[key] ?? ''
  ta.addEventListener('change', () => patch([{ op: 'set', path: `scenes.${s.id}.text.${key}`, value: ta.value.trim() || null }]))
  return el('div', { class: 'group' }, [el('span', { class: 'eyebrow', text: label }), ta])
}

function select(label, table, value, onChange, opts = {}) {
  const sel_ = el('select', { 'aria-label': label })
  for (const [id, e] of Object.entries(table)) if (!opts.filter || opts.filter(id, e)) sel_.append(el('option', { value: id, text: nm(e) || (e[lang] ?? e.zh ?? id), selected: id === value }))
  sel_.onchange = () => onChange(sel_.value)
  return el('div', { class: 'row' }, [el('label', { text: label }), sel_])
}

// ── 让 AI 帮你：一键指令，不用打字。点一下往对话输入框插一枚 chip（原文保持中文：它是发给 AI 的提示词）──
const ASKS = [
  { k: 'askTrim', clip: true, text: '请帮我处理视频 {id}：去掉素材里的停顿和口癖，用 video_patch 的 split / trim 剪，剪完用 video_check 检查。' }, // i18n-allow: 发给 AI 的原文
  { k: 'askMarks', marks: true, text: '请帮我处理视频 {id}：先 video_get 看摘要里的「标记」，逐条按备注处理（用 video_patch 剪 / 调），处理完用 unmark 删掉对应标记，最后 video_check。' }, // i18n-allow: 发给 AI 的原文
  { k: 'askShort', clip: true, text: '请帮我处理视频 {id}：把总长压缩到 30 秒左右，保留最关键的内容，用 video_patch 改。' }, // i18n-allow: 发给 AI 的原文
  { k: 'askCopy', clip: false, text: '请帮我处理视频 {id}：把每场文案改得更短更有力，用 video_patch 改，保持整片风格。' }, // i18n-allow: 发给 AI 的原文
  { k: 'askLook', clip: false, text: '请帮我处理视频 {id}：换一个更合适的观感（情绪 / 主题 / 入场），用 video_patch 改，改完说明理由。' }, // i18n-allow: 发给 AI 的原文
  { k: 'askMusic', text: '请帮我给视频 {id} 配乐：先看项目里有没有合适的音频文件，用 video_patch 设 music.file，再按拍点调整节奏。' }, // i18n-allow: 发给 AI 的原文
  { k: 'askFix', text: '请检查视频 {id}：用 video_check 看有什么问题，能自动修的直接修，改不了的告诉我原因。' } // i18n-allow: 发给 AI 的原文
]
async function askAi(a) {
  const p = view.project, text = a.text.replace('{id}', p.id)
  try { await rpc('ui/message', { role: 'user', content: [{ type: 'text', text }], _meta: { eas: { label: t(a.k) } } }); setStatus(t('askSent', { x: t(a.k) })) }
  catch (e) { setStatus(e.message || errText(e), true) }
}
function askGroup(project) {
  const clips = hasClips(project), pure = clips && project.scenes.every(isClip)
  const list = ASKS.filter((a) => a.marks ? !!project.markers?.length : a.clip == null || a.clip === (clips && pure) || (a.clip === false && !pure))
  return el('div', { class: 'group' }, [el('div', { class: 'eyebrow', text: t('askH') }), el('div', { class: 'askc' }, list.map((a) => el('button', { on: { click: () => askAi(a) } }, [icon('spark'), t(a.k)]))), el('span', { class: 'hint', text: t('askNote') })])
}

// 配乐：当前文件 + 节拍信息 + 项目里的音频文件列表（点一下就设为配乐，不用告诉 AI 是哪个）
let audioFiles = null
async function loadAudio() { try { audioFiles = (await state('audio_list', { id: view.project.id })).files } catch { audioFiles = [] } if (topic === 'music') renderInspector() }
function musicGroup(p) {
  const m = p.music, kids = [el('div', { class: 'hd' }, [el('div', { class: 'eyebrow', text: t('music') }), el('button', { class: 'ghost icon close', 'aria-label': t('close'), on: { click: closeIns } }, [icon('x')])])]
  if (m?.file) {
    kids.push(el('b', { style: 'font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap', title: m.file, text: m.file.split('/').pop() }))
    if (m.bpm) {
      kids.push(el('span', { class: 'hint', text: t('musicInfo', { b: Math.round(m.bpm * 10) / 10, n: m.sections?.length ?? 0, l: m.loudness?.integrated ?? '?' }) + ((m.start ?? 0) > 0 ? ' · ' + t('musicStart', { s: (m.start).toFixed(2) }) : '') }))
      const bar = 4 * 60 / m.bpm, setStart = (v) => patch([{ op: 'set', path: 'music.start', value: Math.max(0, +v.toFixed(3)) }])
      kids.push(el('div', { class: 'music-row' }, [
        el('button', { on: { click: () => setStart((m.start ?? 0) - bar) }, disabled: (m.start ?? 0) < bar - 1e-6 ? true : undefined, text: t('startEarlier') }),
        el('button', { on: { click: () => setStart((m.start ?? 0) + bar) }, text: t('startLater') }),
        el('button', { on: { click: alignStart }, text: t('alignStart') }),
        el('button', { on: { click: () => analyzeMusic(true) }, text: t('reanalyze') })]))
    } else kids.push(el('span', { class: 'hint', text: analyzing ? t('analyzing') : '' }), el('button', { on: { click: () => analyzeMusic(true) }, text: t('reanalyze') }))
  }
  const files = audioFiles
  kids.push(el('div', { class: 'eyebrow', style: 'margin-top:4px', text: t('musicPick') }))
  if (files == null) { kids.push(el('span', { class: 'hint', text: t('loading') })); loadAudio() }
  else if (!files.length) kids.push(el('span', { class: 'hint', text: t('musicNone2') }))
  else kids.push(el('div', { class: 'alist' }, files.map((f) => el('button', { class: f.path === m?.file ? 'on' : '', title: f.path, on: { click: () => patch([{ op: 'set', path: 'music.file', value: f.path }]) } }, [icon('music'), el('span', { style: 'flex:1;text-align:left;overflow:hidden;text-overflow:ellipsis', text: f.name }), el('span', { class: 'dim', text: (f.size / 1048576).toFixed(1) + ' MB' })]))))
  kids.push(askGroup(p))
  return kids
}

// ── 叠加轨（v3 S1c）：压在主画面上的字卡 / 图片 / 透明视频。预览里画、泳道里选、检查器里改，拖预览画面挪位置 ──
//    图片经 panel/state asset 读成 data URL；透明视频由插件抽成 10fps PNG（ov_frames / ov_frame，播放代理没有透明）；
//    字卡用引擎 transparent 模式在离屏画布上出帧。数据都在 project.tracks，改动走 patch（clip / unclip / track）。
let ovSel = null, ovDrag = null, ovLibAsked = ''
const ovImg = new Map(), ovVid = new Map(), ovUnit = new Map()
const ovCanvas = document.createElement('canvas')
const OV_AGAIN_MS = 5000   // 同一段两次补备帧之间至少隔这么久
const OV_AHEAD = 30   // 播放头往后备 3 秒（预览帧是 10fps）
const OV_MEM_MAX = 600e6   // 预览帧在内存里一共最多占这么多
let ovMem = 0
// 叠加片段用到、但手里这份片库里没有的素材：AI 刚登记完就换上的那些。只看「片库空不空」认不出它们
function ovLibMissing(p) {
  const have = new Set((lib?.assets ?? []).map((a) => a.id))
  return [...new Set((p.tracks ?? []).flatMap((tr) => tr.clips).filter((c) => c.kind === 'media' && !have.has(c.asset)).map((c) => c.asset))]
}
function ovFind(p, id) { for (const tr of p.tracks ?? []) { const c = tr.clips.find((x) => x.id === id); if (c) return { tr, c } } return null }
function ovImage(id) {
  let e = ovImg.get(id)
  if (!e) {
    const a = (lib?.assets ?? []).find((x) => x.id === id)
    if (!a) return { state: 'failed' }   // 片库还没读到：不记失败，读到后再来
    e = { state: 'loading', img: null }; ovImg.set(id, e)
    state('asset', { path: a.file }).then((r) => { const img = new Image(); img.onload = () => { e.img = img; e.state = 'ready'; if (!playing) drawPreview() }; img.onerror = () => { e.state = 'failed' }; img.src = `data:${r.mime};base64,${r.data}` }).catch(() => { e.state = 'failed' })
  }
  return e
}
function ovVideo(c) {
  const srcIn = c.srcIn ?? 0, k = `${c.asset}|${srcIn}|${c.dur}`
  let e = ovVid.get(k)
  if (!e) {
    // 备过的某一段盖得住这一段（拖短了、改短了）：直接用它，不再抽一遍帧
    for (const o of ovVid.values()) if (o.state === 'ready' && o.src.id === c.asset && o.src.srcIn <= srcIn + 1e-6 && o.src.srcIn + o.src.dur >= srcIn + c.dur - 1e-6) return o
    e = { state: 'loading', key: null, fps: 10, count: 0, frames: new Map(), asked: new Set(), src: { id: c.asset, srcIn, dur: c.dur }, prep: false, none: false, lost: false, again: 0, cur: 0, used: 0 }; ovVid.set(k, e)
    ovPrepare(e)
  } else if (e.state === 'failed' && !e.none) ovPrepare(e)   // 出错（比如正在导出）过几秒再试；插件明说没有（没装 ffmpeg / 文件不在）就不再试
  return e
}
// 片段走到第 local 秒该用哪份帧、第几帧。备着的那份未必从片段的起点开始，所以按素材里的时间换算；
// 刚拖长、新的一段还在抽帧时，先拿旧的那份顶着，画面不闪空
function ovPick(c, local) {
  const s = (c.srcIn ?? 0) + local
  let e = ovVideo(c)
  if (e.state === 'loading') e = [...ovVid.values()].find((o) => o.state === 'ready' && o.src.id === c.asset && s >= o.src.srcIn - 1e-6 && s < o.src.srcIn + o.src.dur) ?? e
  return [e, Math.floor((s - e.src.srcIn) * e.fps + 1e-6)]
}
// 让插件把这一段抽成帧。插件的缓存有总量上限，备过的也可能被清掉（取帧报 no-frames → lost），那就再备一次：
// 手里已有的帧不动，state 也不退回 loading，重备期间画面不闪空
function ovPrepare(e) {
  if (e.prep || performance.now() < e.again) return
  if (e.state !== 'loading') e.again = performance.now() + OV_AGAIN_MS
  e.prep = true
  state('ov_frames', e.src, 90000).then((r) => {
    e.prep = false
    if (r.none) { e.state = 'failed'; e.none = true; return }
    Object.assign(e, { key: r.key, fps: r.fps, count: r.count, state: 'ready', lost: false }); if (!playing) drawPreview()
  }).catch(() => { e.prep = false; e.again = performance.now() + OV_AGAIN_MS; if (e.state !== 'ready') e.state = 'failed' })
}
function ovVideoFrame(e, i) {
  i = Math.max(0, Math.min(e.count - 1, i))
  e.cur = i; e.used = performance.now()
  if (e.lost) ovPrepare(e)
  else if (!e.prep) for (let j = i; j < e.count && j <= i + OV_AHEAD; j++) if (!e.frames.has(j) && !e.asked.has(j)) ovAsk(e, j)   // 往后备几秒，播放时不卡；别整段都要——新进场的层会排在长长的队后面
  for (let j = i; j >= 0 && j >= i - 10; j--) { const g = e.frames.get(j); if (g) return g }   // 没到就先用最近的前一帧
  return null
}
function ovAsk(e, i) {
  e.asked.add(i)   // 只记正在要的：到手看 frames，没要到或被 ovTrim 丢了都能再要
  state('ov_frame', { key: e.key, i }).then(async (r) => {
    const bin = atob(r.b64), u8 = new Uint8Array(bin.length); for (let j = 0; j < bin.length; j++) u8[j] = bin.charCodeAt(j)
    const b = await createImageBitmap(new Blob([u8], { type: r.mime }))
    e.frames.set(i, b); e.asked.delete(i); ovMem += b.width * b.height * 4; ovTrim()
    if (!playing && i <= e.cur) drawPreview()
  }).catch((err) => { e.asked.delete(i); if (err?.code === 'no-frames') { e.lost = true; ovPrepare(e) } })
}
// 内存里的预览帧有总量上限（十几层、一分多钟的口播全留着要一两个 GB）。先丢久没画的层，再丢正在画的层里播放头走过的；要用时再取，帧都在磁盘缓存里。
// 看片 / 导出（busy）要同步画、得先备齐，这期间不丢，做完 setBusy 会来收
function ovTrim() {
  if (busy || ovMem <= OV_MEM_MAX) return
  const now = performance.now(), drop = []
  for (const e of ovVid.values()) { const idle = now - e.used > 2000; for (const i of e.frames.keys()) if (idle || i < e.cur - 10 || i > e.cur + OV_AHEAD) drop.push([idle ? e.used : now + i, e, i]) }
  drop.sort((a, b) => a[0] - b[0])
  for (const [, e, i] of drop) { if (ovMem <= OV_MEM_MAX * 0.75) return; const b = e.frames.get(i); ovMem -= b.width * b.height * 4; e.frames.delete(i); b.close() }
}
function ovUnitPrep(p, c) {
  const k = JSON.stringify([p.look, p.format, c.text, c.component, c.motion, c.layout, c.dur])
  let prep = ovUnit.get(k)
  if (!prep) { if (ovUnit.size > 40) ovUnit.clear(); prep = VS.prepare(VS.unitProject(p, c), { measureAt, assets }); ovUnit.set(k, prep) }
  return prep
}
// 画一帧的叠加层到 ctx（坐标按成片像素 × scale）。预览、看片联系表共用；sel 时给选中片段画虚线框
function drawOverlaysAt(ctx, p, tl, t, scale, { sel = null } = {}) {
  if (!p.tracks?.length && !p.events?.length) return
  const W = p.format.w, H = p.format.h
  drawOverlayLayers(ctx, p, tl, t, scale, sel, W, H)
  const cf = VS.captionFrame(p, t, measureAt)   // 台词字幕在所有叠加层最上面
  if (cf) VS.drawFrame(ctx, W, H, cf, drawEnv, scale)
}
function drawOverlayLayers(ctx, p, tl, t, scale, sel, W, H) {
  if (!p.tracks?.length) return
  for (const o of VS.overlaysAt(p, tl, t)) {
    const hit = ovFind(p, o.id); if (!hit) continue
    const { tr, c } = hit, local = t - o.start, alpha = VS.overlayAlpha(tr, c, local)
    if (alpha <= 0.001) continue
    let src = null, sw = W, sh = H, content = null
    if (c.kind === 'unit') {
      ovCanvas.width = Math.max(1, Math.round(W * scale)); ovCanvas.height = Math.max(1, Math.round(H * scale))
      const g = ovCanvas.getContext('2d'); g.clearRect(0, 0, ovCanvas.width, ovCanvas.height)
      const fr = VS.frameOps(ovUnitPrep(p, c), local, { transparent: true })
      VS.drawFrame(g, W, H, fr, drawEnv, scale); src = ovCanvas
      // 选中框只框字卡真正画出来的那块（文字盒子 + 组件底板），不框整张透明画面
      const boxes = [...fr.texts.map((x) => x.box), ...fr.ops.filter((o) => o.k === 'rect').map((o) => ({ x: o.x, y: o.y, w: o.w, h: o.h }))]
      if (boxes.length) { const x0 = Math.min(...boxes.map((b) => b.x)), y0 = Math.min(...boxes.map((b) => b.y)); content = { x: x0, y: y0, w: Math.max(...boxes.map((b) => b.x + b.w)) - x0, h: Math.max(...boxes.map((b) => b.y + b.h)) - y0 } }
    } else {
      const a = (lib?.assets ?? []).find((x) => x.id === c.asset)
      if (a && /\.(png|jpe?g|webp)$/i.test(a.file)) { const e = ovImage(c.asset); if (e.state === 'ready') { src = e.img; sw = e.img.naturalWidth; sh = e.img.naturalHeight } }
      else { const [e, i] = ovPick(c, local); if (e.state === 'ready') { const f = ovVideoFrame(e, i); if (f) { src = f; sw = f.width; sh = f.height } } }
    }
    const r = VS.overlayRect(p.format, c, sw, sh)
    ctx.save(); ctx.setTransform(scale, 0, 0, scale, 0, 0); ctx.globalAlpha = alpha
    if (src) ctx.drawImage(src, 0, 0, src.width || src.naturalWidth, src.height || src.naturalHeight, r.x, r.y, r.w, r.h)
    ctx.globalAlpha = 1
    if (sel === c.id) {
      const k = r.w / sw, b = content ? { x: r.x + content.x * k - 8, y: r.y + content.y * k - 8, w: content.w * k + 16, h: content.h * k + 16 } : r
      ctx.setLineDash([8 / scale, 6 / scale]); ctx.lineWidth = 2 / scale; ctx.strokeStyle = '#ffffff'; ctx.strokeRect(b.x, b.y, b.w, b.h); ctx.setLineDash([])
    }
    ctx.restore()
  }
}
// 看片 / 导出前把用到的图片和透明视频帧都备好（同步画的时候不能等）
async function preloadOverlays(p) {
  if (ovLibMissing(p).length) await loadLib()   // AI 登记完素材紧接着就要看片时，面板还没来得及刷新
  for (const tr of p.tracks ?? []) for (const c of tr.clips) {   // 逐个等（请求本来就串行进插件，并发也快不了）
    if (c.kind !== 'media') continue
    const a = (lib?.assets ?? []).find((x) => x.id === c.asset); if (!a) continue
    if (/\.(png|jpe?g|webp)$/i.test(a.file)) { const e = ovImage(c.asset); await until2(() => e.state !== 'loading', 15000); continue }
    const e = ovVideo(c); await until2(() => !e.prep, 90000)
    if (e.state !== 'ready') continue
    await until2(() => { for (let i = 0; i < e.count; i++) if (!e.frames.has(i)) ovVideoFrame(e, i); return e.frames.size >= e.count }, 30000)   // 每轮都补要一遍：中途被清掉、重备之后还能要齐
  }
}
async function until2(fn, ms) { const t0 = performance.now(); while (!fn() && performance.now() - t0 < ms) await sleep(100) }
function paintOverlays(p, prep) { drawOverlaysAt(pctx, p, (prep ?? getPrep(p)).tl, playT, pvScale, { sel: ovSel }) }

// 泳道：主场景条下面一行，块按时间摆（同标记的坐标换算），点一下选中、在检查器里改；也能直接拖（见 startOvb）
function renderOvLane(prep) {
  const lane = $('#ovlane'), p = view.project; if (!lane) return
  lane.replaceChildren()
  const miss = ovLibMissing(p).join()
  if (miss && miss !== ovLibAsked) { ovLibAsked = miss; loadLib().then(() => { if (view) { renderOvLane(getPrep(view.project)); drawPreview() } }) }   // 标签与图片都要片库
  const rows = VS.overlayTimes(p, prep.tl).filter((o) => o.start != null)
  lane.hidden = !p.tracks?.length && !p.events?.length
  if (lane.hidden) return
  const inner = el('div', { class: 'ovin', style: `width:${$('#strip').scrollWidth}px` })
  // 台词事件轴（S1e）单独占第一行：点一下跳到那句
  const evRow = p.events?.length ? 1 : 0
  for (const e of p.events ?? []) {
    const x0 = xOfTime(Math.min(e.t, prep.tl.total - 0.001)), x1 = xOfTime(Math.min(e.end, prep.tl.total - 0.001))
    inner.append(el('button', { class: 'ovb evb' + (p.captions?.show === false ? ' hid' : ''), style: `left:${x0}px;top:3px;width:${Math.max(6, x1 - x0)}px`, title: `${e.id} · ${e.who ? e.who + ' · ' : ''}${e.text}`, on: { click: () => { seekTo(e.t + 0.05); drawPreview() } } }, [el('span', { text: e.who ? `${e.who}${p.brief?.lang === 'en' ? ': ' : '：'}${e.text}` : e.text })]))
  }
  // 时间上重叠的块分行摆（每行 18px），不然标签叠在一起看不清、也点不中；最多 8 行，再多就压在第 8 行
  const ends = []
  for (const o of [...rows].sort((a, b) => a.start - b.start)) {
    const { c, tr } = ovFind(p, o.id), x0 = xOfTime(o.start), x1 = xOfTime(Math.min(o.end, prep.tl.total - 0.001))
    let row = ends.findIndex((e) => e <= x0 + 1); if (row < 0) row = Math.min(7, ends.length); ends[row] = Math.max(ends[row] ?? 0, x0 + Math.max(8, x1 - x0))
    const label = c.kind === 'unit' ? (c.text?.title ?? c.text?.number ?? t('ovUnit')) : baseName((lib?.assets ?? []).find((x) => x.id === c.asset)?.file ?? c.asset)
    const locked = c.locked || tr.locked, grip = (side) => (locked || x1 - x0 < 24 ? null : el('i', { class: 'ovh ' + side, 'data-side': side }))   // 太窄的块不放两头的手柄，不然没地方拖中间
    inner.append(el('button', { class: 'ovb' + (ovSel === c.id ? ' on' : '') + (locked ? ' locked' : '') + (tr.hidden ? ' hid' : ''), 'data-ov': c.id, style: `left:${x0}px;top:${3 + (row + evRow) * 18}px;width:${Math.max(8, x1 - x0)}px`, title: `${c.id} · ${label} · ${c.dur}s`, on: { click: () => openOverlay(c.id) } }, [el('span', { text: label }), grip('in'), grip('out')]))
  }
  lane.style.height = `${6 + Math.max(1, ends.length + evRow) * 18}px`
  lane.append(inner); lane.scrollLeft = $('#strip').scrollLeft
}
function openOverlay(id) {
  ovSel = id; topic = 'overlay'; selOn = false; markSel = null
  const o = VS.overlayTimes(view.project, getPrep(view.project).tl).find((x) => x.id === id)
  if (o?.start != null && (playT < o.start || playT >= o.end)) seekTo(o.start + Math.min(0.5, (o.end - o.start) / 2))
  renderInspector(); renderStrip(); renderPills(); drawPreview()
}
const ovPatch = async (fields, undoKey) => { if (ovSel) await patch([{ op: 'clip', id: ovSel, ...fields }], undoKey) }
function ovInspector(p, head) {
  const hit = ovSel && ovFind(p, ovSel)
  if (!hit) { ovSel = null; topic = null; return [] }
  const { c, tr } = hit, locked = !!(c.locked || tr.locked), kids = [head(`${c.kind === 'unit' ? t('ovUnit') : t('ovMedia')} · ${c.id}`)]
  if (c.kind === 'unit') for (const [k, lab] of [['title', t('title')], ['sub', t('sub')]]) {
    const inp = el('input', { type: 'text', value: c.text?.[k] ?? '', maxlength: k === 'title' ? '80' : '160', 'aria-label': lab, disabled: locked ? true : undefined })
    inp.addEventListener('change', () => ovPatch({ text: { ...(c.text ?? {}), [k]: inp.value.trim() || null } }))
    kids.push(el('div', { class: 'field' }, [el('label', { text: lab }), inp]))
  }
  const num = (k, lab, min, max, step, val) => {
    const inp = el('input', { type: 'range', min, max, step, value: val, 'aria-label': lab, disabled: locked ? true : undefined, style: 'flex:1;accent-color:var(--accent)' }), out = el('span', { class: 'hint', text: String(val) })
    inp.addEventListener('input', () => { out.textContent = inp.value; c[k] = +inp.value; drawPreview() })
    inp.addEventListener('change', () => ovPatch({ [k]: +inp.value }, `${c.id}:${k}`))
    return el('div', { class: 'row' }, [el('label', { text: lab }), inp, out])
  }
  const dur = el('input', { type: 'number', min: '0.2', max: '600', step: '0.1', value: String(c.dur), 'aria-label': t('ovDur'), disabled: locked ? true : undefined, style: 'width:80px' })
  dur.addEventListener('change', () => { const v = Math.max(0.2, Math.min(600, +dur.value || c.dur)); ovPatch({ dur: v }, `${c.id}:dur`) })
  kids.push(el('div', { class: 'row' }, [el('label', { text: t('ovDur') }), dur, el('span', { class: 'hint', text: 's' }), el('span', { class: 'hint', text: c.scene !== undefined ? t('ovAnchor', { s: c.scene, t: c.at }) : t('ovAbs', { t: c.t }) })]))
  kids.push(num('x', t('ovX'), 0, 1, 0.01, c.x ?? 0.5), num('y', t('ovY'), 0, 1, 0.01, c.y ?? 0.5), num('scale', t('ovScale'), 0.05, 2, 0.01, c.scale ?? 1), num('opacity', t('ovOpacity'), 0, 1, 0.05, c.opacity ?? 1))
  kids.push(el('div', { class: 'row2' }, [
    el('button', { class: 'ghost', title: t('ovMoveHere'), disabled: locked ? true : undefined, on: { click: () => (ovSynced(c) && !ovSyncOk.has(c.id) ? ovSyncAsk(c.id, () => ovMoveHere(c.id)) : ovMoveHere(c.id)) }, text: t('ovMoveHere') }),
    el('button', { class: 'ghost', on: { click: () => patch([{ op: 'clip', id: c.id, locked: c.locked ? null : true }]) }, text: c.locked ? t('ovUnlock') : t('ovLock') }),
    el('button', { class: 'ghost', disabled: locked ? true : undefined, on: { click: () => { const id = c.id; ovSel = null; topic = null; patch([{ op: 'unclip', id }]) } }, text: t('ovDelete') })
  ]))
  kids.push(el('span', { class: 'hint', text: locked ? t('ovLockedNote') : t('ovDragNote') }))
  return [el('div', { class: 'group' }, kids)]
}
function ovMoveHere(id) {
  const p = view.project, tl = getPrep(p).tl, sc = sceneAtT(tl, playT), s = sc && p.scenes[tl.scenes.indexOf(sc)]
  if (s && ovFind(p, id)) patch([{ op: 'clip', id, scene: s.id, at: isClip(s) ? clipHere(s) ?? s.in : Math.round(Math.max(0, playT - sc.start) * 1000) / 1000 }])
}
// 跟着声音走的层（AI 在备注里写了 [跟声音]，如嘴型、字幕）：挪时间前先问一次，说过「仍然要挪」的这次打开期间不再问。改长短不问——两头往里收，对口不会错
const ovSyncOk = new Set()
function ovSynced(c) {
  return /\[跟声音\]/.test(c.note ?? '')
}
function ovSyncAsk(id, then) {
  showToast(t('ovSyncWarn'), t('ovSyncGo'), () => { ovSyncOk.add(id); then() })
}
// 新建：字卡放在播放头所在场景、片库素材同理；图片默认 3 秒，视频取素材时长（≤5 秒）
async function addOverlay(kind, a) {
  const p = view.project, tl = getPrep(p).tl, sc = sceneAtT(tl, playT), s = sc && p.scenes[tl.scenes.indexOf(sc)]
  if (!s) return setStatus(t('markNeedClip'), true)
  const anchor = isClip(s) ? { scene: s.id, at: clipHere(s) ?? s.in } : { scene: s.id, at: Math.round(Math.max(0, playT - sc.start) * 1000) / 1000 }
  const before = new Set(VS.overlayTimes(p, tl).map((o) => o.id))
  const fields = kind === 'unit' ? { kind: 'unit', component: 'lower-third', text: { title: t('ovUnitPh'), sub: null }, dur: 2.5, ...anchor } : { kind: 'media', asset: a.id, dur: a.probe?.duration > 0 ? Math.min(5, a.probe.duration) : 3, ...(/\.(png|jpe?g|webp)$/i.test(a.file) ? { scale: 0.5 } : {}), ...anchor }
  await patch([{ op: 'clip', ...fields }])
  const id = VS.overlayTimes(view.project, getPrep(view.project).tl).map((o) => o.id).find((x) => !before.has(x))
  if (id) openOverlay(id)
}
async function openAddOverlay(anchor) {
  await loadLib()
  const items = (lib?.assets ?? []).filter((a) => /\.(png|jpe?g|webp)$/i.test(a.file) || a.probe?.duration > 0)
  openPop(anchor, [{ label: t('ovAddUnit'), onClick: () => addOverlay('unit') }, ...(items.length ? [{ hr: true }, { sub: t('ovFromLib') }, ...items.slice(0, 12).map((a) => ({ label: baseName(a.file) + (a.probe?.alpha ? ' · ' + t('ovAlpha') : ''), onClick: () => addOverlay('media', a) }))] : [{ note: t('ovLibEmpty') }])])
}

function renderInspector() {
  const p = view.project, box = $('#inspector'); box.replaceChildren()
  box.classList.toggle('open', !!(selOn || topic))
  const s = selOn ? p.scenes[sel] : null, iss = nonInfo()
  const head = (label) => el('div', { class: 'hd' }, [el('div', { class: 'eyebrow', text: label }), el('button', { class: 'ghost icon close', 'aria-label': t('close'), on: { click: closeIns } }, [icon('x')])])
  if (topic === 'issues') {
    const list = el('ul', { class: 'issues' }, iss.length ? iss.slice(0, 30).map((x) => el('li', { class: x.level, on: { click: () => { const i = p.scenes.findIndex((s2) => s2.id === x.scene); if (i >= 0) selectScene(i) } } }, [el('b', { text: x.level === 'error' ? 'ERR' : 'WARN' }), el('span', { text: lang === 'en' && x.en ? x.en.msg : x.msg }), x.source ? el('span', { class: 'src', text: lang === 'en' && x.en ? x.en.source : x.source }) : null])) : [el('li', { class: 'dim', text: t('noIssues') })])
    box.append(el('div', { class: 'group' }, [head(`${t('issues')} · ${iss.length}`), list]))
    if (iss.length) box.append(askGroup(p))
  } else if (topic === 'look') {
    const look = p.look, intensity = el('input', { type: 'range', min: 0, max: 100, value: Math.round(look.intensity * 100), 'aria-label': t('intensity'), style: 'flex:1;accent-color:var(--accent)' })
    intensity.onchange = () => patch([{ op: 'set', path: 'look.intensity', value: +intensity.value / 100 }])
    box.append(el('div', { class: 'group' }, [head(t('look')),
      select(t('mood'), VS.MOODS, look.preset, (v) => patch([{ op: 'set', path: 'look.preset', value: v }])),
      el('div', { class: 'row' }, [el('label', { text: t('intensity') }), intensity]),
      select(t('theme'), VS.THEMES, look.theme, (v) => patch([{ op: 'set', path: 'look.theme', value: v }])),
      select(t('aspect'), Object.fromEntries(Object.keys(VS.ASPECTS).map((k) => [k, { name: { zh: k, en: k } }])), p.format.aspect, (v) => patch([{ op: 'set', path: 'format.aspect', value: v }]))]))
  } else if (topic === 'music') box.append(el('div', { class: 'group' }, musicGroup(p)))
  else if (topic === 'marks') box.append(el('div', { class: 'group' }, marksGroup(p, head)), askGroup(p))
  else if (topic === 'overlay') box.append(...ovInspector(p, head))
  else if (topic === 'ask') box.append(el('div', { class: 'group' }, [head(t('askH'))]), askGroup(p))
  else if (topic === 'keys') box.append(el('div', { class: 'group' }, [head(t('keyH')), el('div', { class: 'kv keys' }, KEYHELP.flatMap(([k, l]) => [el('kbd', { text: k }), el('span', { text: t(l) })])), el('span', { class: 'hint', text: t('keyNote') })]))
  else if (multi.size > 1) box.append(...multiInspector(p))
  else if (s && isClip(s)) box.append(...clipInspector(p, s))
  else if (s) {
    const fields = [['kicker', t('kicker')], ['title', t('title')], ['sub', t('sub')]].filter(([k]) => k === 'title' || s.text?.[k] != null)
    const comps = Object.keys(VS.COMPOSITIONS)
    box.append(el('div', { class: 'group' }, [el('div', { class: 'hd' }, [el('div', { class: 'eyebrow', text: `${t('scene')} · ${sel + 1}/${p.scenes.length}` }), el('button', { class: 'ghost icon close', 'aria-label': t('close'), on: { click: closeIns } }, [icon('x')])]), ...fields.map(([k, l]) => sceneField(s, k, l))]),
      el('div', { class: 'group' }, [
        el('div', { class: 'row' }, [el('label', { text: t('layout') }), el('span', { class: 'dim', style: 'flex:1', text: nm(VS.COMPOSITIONS[s.layout.composition]) }), el('button', { on: { click: () => patch([{ op: 'set', path: `scenes.${s.id}.layout.composition`, value: comps[(comps.indexOf(s.layout.composition) + 1) % comps.length] }]) }, text: t('nextLayout') })]),
        select(t('enter'), VS.ENTERS, s.motion.enter, (v) => patch([{ op: 'set', path: `scenes.${s.id}.motion.enter`, value: v }])),
        el('button', { on: { click: () => redo(s) } }, [icon('spark'), t('redo')])]))
  } else {
    // 没选中：项目摘要 + 让 AI 帮你
    const m = p.music
    box.append(el('div', { class: 'group' }, [head(t('summary')),
      el('div', { class: 'kv' }, [el('span', { text: t('sumTotal') }), el('span', { text: fmtT(view.total) }), el('span', { text: t('sumCount') }), el('span', { text: String(p.scenes.length) }), el('span', { text: t('music') }), el('span', { text: m?.file ? m.file.split('/').pop() + (m.bpm ? ` · ${Math.round(m.bpm)} BPM` : '') : t('none') }),
        el('span', { text: t('issues') }), el('span', {}, [iss.length ? el('a', { text: String(iss.length), on: { click: () => openTopic('issues') } }) : '0'])]),
      el('span', { class: 'hint', text: p.scenes.length ? t('pickHint') : '' })]), askGroup(p))
  }
}

// ── 实拍场景（3b-2）：预览用的代理池与双 video ─────────────────────────────────
// 每个素材一份 3a 代理（blob URL）。预览时画布上画 <video> 当前帧；两个 <video> 轮流：当前这段一个、下一段提前定位到入点预载。
// 帧没就绪（正在 seek / 还在拉代理）时**不碰画布**，保持上一帧——交界处不闪黑；一次都没画过才画占位卡。
const clipPool = new Map(), CLIP_KEEP = 4, players = []
const fmtT = (sec) => { const v = Math.max(0, sec || 0), m = Math.floor(v / 60); return `${String(m).padStart(2, '0')}:${(v - m * 60).toFixed(1).padStart(4, '0')}` }
const assetName = (id) => { const a = lib.assets.find((x) => x.id === id); return a ? baseName(a.file) : t('clipSource', { n: String(id).slice(2, 8) }) }
function clipEntry(id) { let c = clipPool.get(id); if (!c) { c = { id, state: 'idle', pct: null, reason: null, url: null, fps: 25, used: 0 }; clipPool.set(id, c) } return c }
function evictClips(keep) {
  const loaded = [...clipPool.values()].filter((c) => c.url)
  for (const c of loaded.sort((a, b) => a.used - b.used)) {
    if (loaded.filter((x) => x.url).length <= CLIP_KEEP) break
    if (keep.has(c.id) || c.thumbBusy) continue   // 正在取缩略图的那份不收（取完就放）
    for (const pl of players) if (pl.url === c.url) { try { pl.el.pause(); pl.el.removeAttribute('src'); pl.el.load() } catch { /* 拆了 */ } pl.url = null; pl.sceneId = null }
    URL.revokeObjectURL(c.url); stats.revoked++; c.url = null; c.state = 'idle'
  }
}
// 备预览的进度变了 / 备好了 / 失败了，都要补画一次：暂停时没有别人会重画，画布会一直停在「正在准备预览…」，用户得自己拖一下进度条才出画面
function clipRedraw() { if (!playing && view && !$('#screen').hidden) drawPreview() }
async function ensureClip(id) {
  const c = clipEntry(id)
  if (c.state !== 'idle' || performance.now() < (c.retryAt ?? 0)) return
  c.state = 'queued'; c.reason = null
  if (!host.media) { c.state = 'failed'; c.reason = 'no-media'; return }
  const reader = [...crypto.getRandomValues(new Uint8Array(12))].map((b) => b.toString(16).padStart(2, '0')).join('')
  try {
    let st = await state('proxy_make', { id })
    while (st.state === 'queued' || st.state === 'making') { c.state = st.state; c.pct = st.pct ?? null; clipRedraw(); await sleep(500); st = await state('proxy_status', { id }) }
    if (st.state !== 'ready') { c.state = 'failed'; c.reason = st.reason || 'failed'; return }
    c.state = 'loading'
    let blob = new Blob([]), off = 0
    for (;;) {
      if (st.size > MAX_PROXY_MB * 1048576) { c.state = 'failed'; c.reason = 'too-big'; return }
      const r = await state('proxy_chunk', { id, reader, offset: off, n: 1048576 })
      const bin = atob(r.b64), u8 = new Uint8Array(bin.length)
      for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i)
      blob = new Blob([blob, u8]); off += u8.length
      if (r.eof) break
    }
    c.url = URL.createObjectURL(blob.slice(0, blob.size, 'video/mp4')); stats.created++
    c.fps = st.fps || 25; c.state = 'ready'; c.used = performance.now()
    const keep = new Set([id]); const sc = view && hasClips(view.project) ? view.project.scenes[sel] : null; if (isClip(sc)) keep.add(sc.asset)
    evictClips(keep); runThumbs()
  } catch (e) {
    if (e?.code === 'exporting') { c.state = 'idle'; c.retryAt = performance.now() + 4000 }   // 导出成片期间插件不接代理任务：过几秒再试，不记成失败
    else { c.state = 'failed'; c.reason = e?.code === 'stale' ? 'stale' : 'failed' }
  }
  finally { state('proxy_close', { id, reader }).catch(() => {}); clipRedraw() }
}
// 打开项目时按时间线顺序预热前 3 个素材：代理队列是栈序（最新点的先跑），所以倒着发，第一个素材最先出来
function prewarmClips() {
  const ids = [...new Set(view.project.scenes.filter(isClip).map((s) => s.asset))].slice(0, 3)
  for (const id of ids.reverse()) ensureClip(id)
}
function getPlayers() {
  if (!players.length) for (let i = 0; i < 2; i++) {
    const v = el('video', { playsinline: '', preload: 'auto', 'aria-hidden': 'true', tabindex: '-1', style: 'position:fixed;left:-9999px;top:0;width:2px;height:2px;opacity:0;pointer-events:none' })
    v.muted = true; document.body.append(v); players.push({ el: v, url: null, sceneId: null })
    // 暂停时拖播放头：<video> 是异步 seek 的，帧到了要补画一次，否则画布停在旧帧（真机抓到：拖到新位置画面不变）
    for (const ev_ of ['seeked', 'loadeddata']) v.addEventListener(ev_, () => { if (!playing && view && !$('#screen').hidden) drawPreview() })
  }
  return players
}
function bindPlayer(sceneId, url, at, activeId, preload = false) {
  const ps = getPlayers()
  let pl = ps.find((x) => x.sceneId === sceneId && x.url === url)
  if (pl && preload && pl.el.paused && Math.abs(pl.el.currentTime - at) > 0.05) { try { pl.el.currentTime = at } catch { /* 元数据还没到 */ } }   // 预载的那个之前停在别处：拉回入点，进场时才不用 seek
  if (!pl) {
    pl = ps.find((x) => x.sceneId !== activeId) ?? ps[0]
    if (pl.url !== url) { pl.el.src = url; pl.url = url }
    pl.sceneId = sceneId; pl.el.pause(); try { pl.el.currentTime = at } catch { /* 元数据还没到：下一帧再设 */ }
  }
  return pl
}
function stopPlayers() { for (const pl of players) if (!pl.el.paused) pl.el.pause() }
const sceneAtT = (tl, tt) => tl.scenes.find((x) => tt >= x.start && tt < x.end) ?? tl.scenes[tl.scenes.length - 1]
function bgOf(p) { return VS.THEMES[p.look.theme]?.color?.bg ?? '#000' }
function paintVideo(p, v) {
  const W = p.format.w, H = p.format.h, vw = v.videoWidth || W, vh = v.videoHeight || H, k = Math.min(W / vw, H / vh), dw = vw * k, dh = vh * k
  pctx.save(); pctx.setTransform(pvScale, 0, 0, pvScale, 0, 0); pctx.fillStyle = bgOf(p); pctx.fillRect(0, 0, W, H); pctx.drawImage(v, (W - dw) / 2, (H - dh) / 2, dw, dh); pctx.restore(); painted = true
  paintOverlays(p)   // 叠加层压在实拍画面上（异步 seek 完成补画时也要跟着画）
}
function drawClipCard(p, sc, c) {
  const W = p.format.w, H = p.format.h, short = Math.min(W, H), th = VS.THEMES[p.look.theme]?.color ?? { fg: '#fff', sub: '#aaa' }
  const msg = c.state === 'failed' ? t(c.reason === 'no-ffmpeg' || c.reason === 'no-media' ? 'clipNoPreview' : 'clipPrepFailed') : c.state === 'queued' ? t('clipPrepQueued') : c.pct != null ? t('clipPreparing', { pct: c.pct }) : t('clipPrepWait')
  pctx.save(); pctx.setTransform(pvScale, 0, 0, pvScale, 0, 0); pctx.fillStyle = bgOf(p); pctx.fillRect(0, 0, W, H); pctx.textAlign = 'center'
  pctx.fillStyle = th.fg; pctx.font = `600 ${short * 0.05}px -apple-system,"PingFang SC",sans-serif`; pctx.fillText(assetName(sc.asset), W / 2, H / 2 - short * 0.05)
  pctx.fillStyle = th.sub; pctx.font = `${short * 0.034}px ui-monospace,Menlo,monospace`; pctx.fillText(`${fmtT(sc.in)} – ${fmtT(sc.out)}`, W / 2, H / 2 + short * 0.01)
  pctx.font = `${short * 0.032}px -apple-system,"PingFang SC",sans-serif`; pctx.fillText(msg, W / 2, H / 2 + short * 0.07)
  if (c.state === 'making' && c.pct != null) { const bw = short * 0.5; pctx.fillRect(W / 2 - bw / 2, H / 2 + short * 0.1, bw * (c.pct / 100), short * 0.006) }
  pctx.restore(); painted = 'card'
}
// 预览里的片段音量：只有用到了音量（≠ 100%）才把这个 <video> 接进 WebAudio（接过就一直走增益节点，默认 100% 时行为和以前一字不差）
let vctx = null
function applyClipGain(pl, sc) {
  const vol = sc.volume ?? 1
  if (!pl.gain && vol === 1) return
  if (!pl.gain) { try { vctx = vctx ?? new AudioContext(); pl.node = vctx.createMediaElementSource(pl.el); pl.gain = vctx.createGain(); pl.node.connect(pl.gain).connect(vctx.destination) } catch { return } }
  pl.gain.gain.value = vol
  if (playing && vctx.state === 'suspended') vctx.resume().catch(() => {})
}
function drawClipScene(p, prep, sc) {
  const c = clipEntry(sc.asset), now = performance.now(); c.used = now
  if (c.state === 'idle') ensureClip(sc.asset)
  const i = prep.tl.scenes.indexOf(sc), nx = prep.tl.scenes[i + 1]
  if (nx?.kind === 'footage') { const nc = clipEntry(nx.asset); nc.used = now; if (nc.state === 'idle') ensureClip(nx.asset) }
  if (c.state !== 'ready') { stopPlayers(); if (painted !== true) drawClipCard(p, sc, c); return }
  const want = sc.in + (playT - sc.start) * (sc.speed ?? 1), pl = bindPlayer(sc.id, c.url, want, sc.id), v = pl.el
  if (v.playbackRate !== (sc.speed ?? 1)) v.playbackRate = sc.speed ?? 1   // 预览变速（音高保持是 <video> 的默认）
  if (nx?.kind === 'footage') { const nc = clipEntry(nx.asset); if (nc.state === 'ready') bindPlayer(nx.id, nc.url, nx.in, sc.id, true) }   // 提前把下一段定位到入点
  for (const o of players) if (o !== pl && !o.el.paused) o.el.pause()
  v.muted = !playing || sc.mute
  applyClipGain(pl, sc)
  if (playing) { if (v.paused) v.play().catch(() => {}); if (!v.seeking && Math.abs(v.currentTime - want) > 0.12) v.currentTime = want }   // 配乐钟 / 播放头为准，漂移 >100ms 才校正
  else { if (!v.paused) v.pause(); if (!v.seeking && Math.abs(v.currentTime - want) > 0.02) v.currentTime = want }
  if (v.readyState >= 2 && !v.seeking) paintVideo(p, v)
  else if (painted !== true) drawClipCard(p, sc, { ...c, state: 'loading', pct: null })
}

// ── 预览 ─────────────────────────────────────────────────
const pv = $('#preview'), pctx = pv.getContext('2d', { alpha: false })
const cutEmpty = el('div', { class: 'cutempty', hidden: '' }); $('#screen').append(cutEmpty)
let pvScale = 1
function sizePreview() {
  if (!view) return
  const { w: W, h: H } = view.project.format, box = $('#screen').getBoundingClientRect()
  const s = Math.max(0.05, Math.min((box.width - 2) / W, (box.height - 2) / H)), dpr = Math.min(2, devicePixelRatio || 1)
  pv.width = Math.round(W * s * dpr); pv.height = Math.round(H * s * dpr); pv.style.width = `${Math.round(W * s)}px`; pv.style.height = `${Math.round(H * s)}px`
  pvScale = s * dpr; painted = false   // 改了画布尺寸 = 清空了画布
  const safe = VS.safeRect(view.project), sb = $('#safe'), r = pv.getBoundingClientRect(), b = box
  Object.assign(sb.style, { left: `${r.left - b.left + safe.x * s}px`, top: `${r.top - b.top + safe.y * s}px`, width: `${safe.w * s}px`, height: `${safe.h * s}px` })
  sb.hidden = !showSafe
  placeMarkBox()
}
function drawPreview() {
  if (!view) return
  const p = view.project, prep = getPrep(p)
  playT = Math.max(0, Math.min(prep.tl.total, playT))
  const clipSc = hasClips(p) ? sceneAtT(prep.tl, playT) : null
  if (clipSc?.kind === 'footage') drawClipScene(p, prep, clipSc)
  else if (prep.tl.scenes.length) {
    if (players.length) stopPlayers()
    VS.drawFrame(pctx, p.format.w, p.format.h, VS.frameOps(prep, playT), drawEnv, pvScale); painted = true
    paintOverlays(p, prep)
    const nx = hasClips(p) && clipSc ? prep.tl.scenes[prep.tl.scenes.indexOf(clipSc) + 1] : null
    if (nx?.kind === 'footage' && nx.start - playT < 1.5) { const nc = clipEntry(nx.asset); if (nc.state === 'idle') ensureClip(nx.asset) }
  }
  $('#scrub').value = String(prep.tl.total ? Math.round((playT / prep.tl.total) * 1000) : 0)
  if (hasClips(p)) { stripPlayhead(); if (cutZoom === 'zoom') { drawRuler(); drawWave() } }
  if (!timeEditing) $('#time').textContent = `${playT.toFixed(1)} / ${prep.tl.total.toFixed(1)}s`
  drawBeats()
}
function setPlayIcon() { const b = $('#play'); b.replaceChildren(icon(playing ? 'pause' : 'play')); b.setAttribute('aria-label', playing ? t('pause') : t('play')); b.title = playing ? t('pause') : t('play') }
function renderStage() {
  const g2 = view.currentGate === 'G2' && view.project.candidates?.length
  $('#screen').hidden = !!g2; $('#looks').hidden = !g2; $('#transport').hidden = !!g2
  if (g2) return renderLooks()
  setPlayIcon()
  const p = view.project, none = !p.scenes.length
  cutEmpty.hidden = !none; cutEmpty.textContent = t('cutEmpty'); pv.hidden = none
  if (none) return
  sizePreview(); drawPreview()
}
function loop(ts) {
  if (playing && (document.hidden || document.documentElement.clientWidth === 0)) { playing = false; stopAudio(); stopPlayers(); if (view) renderStage() }   // 面板被隐藏（窄标签切到「聊」）：视频和配乐都停
  if (playing && view && !$('#screen').hidden) {
    const dt = lastRaf ? (ts - lastRaf) / 1000 : 0
    playT = clock && actx ? clock.playT + (actx.currentTime - clock.ctxT) : playT + dt
    const total = getPrep(view.project).tl.total
    if (playT >= total) { playT = total; playing = false; stopAudio(); setPlayIcon() }
    drawPreview()
  }
  if (!$('#looks').hidden) drawLooks(ts)
  lastRaf = ts
  requestAnimationFrame(loop)
}
$('#play').onclick = togglePlay
$('#scrub').oninput = () => { if (!view) return; playing = false; stopAudio(); playT = (+$('#scrub').value / 1000) * getPrep(view.project).tl.total; followPlayhead(); renderStage() }
// 含实拍的项目：拖播放头 / 点节拍条时，选中跟着播放头所在的那一块（切开、从这里开始 都作用在选中的片段上）；播放中不跟，免得检查器一直重画
function followPlayhead() {
  if (!view || !hasClips(view.project)) return
  const tl = getPrep(view.project).tl, i = tl.scenes.indexOf(sceneAtT(tl, playT))
  if (i >= 0 && i !== sel) { sel = i; selOn = true; topic = null; renderStrip(); renderInspector(); renderPills() }
}
new ResizeObserver(() => { if (view) renderStage() }).observe($('#screen'))
// ── 首帧缩略图（B6）：每个实拍片段在入点处取一帧（~56px 高的小 JPEG），缓存在内存里，块背景横向平铺。
//    取帧用单独的一个离屏 <video>（不碰预览用的两个播放器）、排队一个一个来、取完立刻放掉 blob；只用「已经就绪」的代理，
//    不为了缩略图去触发 ffmpeg；播放 / 拖动期间暂停取帧；取帧中的那份代理不被回收。
const thumbCache = new Map(), thumbFail = new Map()
let thumbVid = null, thumbRunning = false
const thumbKey = (s) => `${s.asset}@${(+s.in).toFixed(2)}`
function thumbAttrs(b) { return b.clip ? { 'data-th': thumbKey(b.s) } : {} }
function applyThumbs() {
  for (const e of document.querySelectorAll('.blk[data-th]')) {
    const url = thumbCache.get(e.dataset.th)
    if (url && !e.style.getPropertyValue('--th')) { e.style.setProperty('--th', `url(${url})`); e.classList.add('thumb') }
  }
}
const waitEv = (v, name, ms) => new Promise((res, rej) => { const to = setTimeout(() => { v.removeEventListener(name, ok); rej(Error('timeout ' + name)) }, ms), ok = () => { clearTimeout(to); res() }; v.addEventListener(name, ok, { once: true }) })
async function thumbFor(asset, at) {
  const c = clipEntry(asset); if (c.state !== 'ready' || !c.url) return null
  c.thumbBusy = true; c.used = performance.now()
  try {
    if (!thumbVid) { thumbVid = el('video', { playsinline: '', preload: 'auto', 'aria-hidden': 'true', tabindex: '-1', style: 'position:fixed;left:-9999px;top:0;width:2px;height:2px;opacity:0;pointer-events:none' }); thumbVid.muted = true; document.body.append(thumbVid) }
    const v = thumbVid
    if (v.dataset.url !== c.url) { v.dataset.url = c.url; v.src = c.url; await waitEv(v, 'loadeddata', 5000) }
    if (Math.abs(v.currentTime - at) > 0.001) { const sk = waitEv(v, 'seeked', 4000); v.currentTime = at; await sk }
    const h = 56, w = Math.max(16, Math.round(h * (v.videoWidth || 16) / (v.videoHeight || 9))), cv = document.createElement('canvas'); cv.width = w; cv.height = h
    cv.getContext('2d').drawImage(v, 0, 0, w, h)
    return cv.toDataURL('image/jpeg', 0.6)
  } catch { return null } finally { c.thumbBusy = false }
}
function nextThumbJob() {
  if (!view) return null
  for (const s of view.project.scenes) {
    if (!isClip(s)) continue
    const key = thumbKey(s); if (thumbCache.has(key) || (thumbFail.get(key) ?? 0) > performance.now()) continue
    const c = clipEntry(s.asset); if (c.state !== 'ready' || !c.url) continue
    return { key, asset: s.asset, at: Math.max(s.in, Math.min(s.out - 0.02, s.in + 0.04)) }
  }
  return null
}
async function runThumbs() {
  if (thumbRunning) return
  thumbRunning = true
  try {
    for (let guard = 0; guard < 400; guard++) {
      while (playing || scrubDrag?.on || trimDrag?.on || rdrag?.on || ovbDrag?.on || document.hidden) await sleep(400)
      const job = nextThumbJob(); if (!job) break
      const url = await thumbFor(job.asset, job.at)
      if (url) { thumbCache.set(job.key, url); if (thumbCache.size > 300) thumbCache.delete(thumbCache.keys().next().value); applyThumbs() } else thumbFail.set(job.key, performance.now() + 8000)
      await sleep(30)
    }
  } finally {
    thumbRunning = false
    if (thumbVid) { try { thumbVid.pause(); thumbVid.removeAttribute('src'); thumbVid.load() } catch { /* 已拆 */ } delete thumbVid.dataset.url }   // 放掉 blob，别占着代理
  }
}

// ── 播放头拖动（B2）：在总览条上按下并拖动超过 5px = 擦洗（< 5px 仍是点选一块）。位置反算「哪一块 + 块内比例 → 时间」，
//    与 stripPlayhead 的正向映射互逆；落在帧上；靠近条的左右边缘时自动滚动。拖动中只重画画面，松手才让选中跟上（不每帧重建场景条）。
let scrubDrag = null, suppressClick = false
function timeAtX(clientX) {
  const tl = getPrep(view.project).tl, blocks = [...$('#strip').querySelectorAll('.blk')]
  if (!blocks.length) return 0
  let b = blocks.findIndex((el_) => { const r = el_.getBoundingClientRect(); return clientX >= r.left && clientX < r.right })
  if (b < 0) b = clientX < blocks[0].getBoundingClientRect().left ? 0 : blocks.length - 1
  const r = blocks[b].getBoundingClientRect(), sc = tl.scenes[b], fr = Math.max(0, Math.min(1, (clientX - r.left) / Math.max(1, r.width)))
  const fps = view.project.format?.fps || 30
  return Math.max(0, Math.min(tl.total, Math.round((sc.start + fr * (sc.end - sc.start)) * fps) / fps))
}
function scrubTo(clientX) { playT = timeAtX(clientX); drawPreview() }
function scrubTick() {
  if (!scrubDrag) return
  const st = $('#strip'), r = st.getBoundingClientRect(), x = scrubDrag.x, edge = 28
  let dx = 0
  if (x < r.left + edge) dx = -Math.min(20, (r.left + edge - x) / 2); else if (x > r.right - edge) dx = Math.min(20, (x - (r.right - edge)) / 2)
  if (dx) { st.scrollLeft += dx; scrubTo(x) }
  scrubDrag.raf = requestAnimationFrame(scrubTick)
}
function endScrub(commit) {
  if (!scrubDrag) return
  const d = scrubDrag; scrubDrag = null; cancelAnimationFrame(d.raf)
  if (d.on) { suppressClick = true; setTimeout(() => { suppressClick = false }, 0); if (commit) followPlayhead() }
}
// ── 时码点击输入（C3）：点时间读数变输入框，写「秒」「分:秒」「分:秒:帧」都行，Enter 跳过去、Esc / 失焦取消 ──
let timeEditing = false
function parseTimeInput(s, fps) {
  const x = String(s).trim().replace(/[：]/g, ':'); if (!x) return null
  const num = (n) => (/^\d+(\.\d+)?$/.test(n) ? parseFloat(n) : NaN)
  const parts = x.split(':')
  let v
  if (parts.length === 1) v = num(parts[0])
  else if (parts.length === 2) v = num(parts[0]) * 60 + num(parts[1])
  else if (parts.length === 3) v = num(parts[0]) * 60 + num(parts[1]) + num(parts[2]) / fps   // 分:秒:帧（和读数里的格式一致）
  else return null
  return Number.isFinite(v) && v >= 0 ? v : null
}
$('#time').addEventListener('click', () => {
  if (timeEditing || !view) return
  timeEditing = true
  const sp = $('#time'), inp = el('input', { type: 'text', 'aria-label': t('timeJump'), title: t('timeJump'), placeholder: '0:12.5', style: 'width:9ch;text-align:right' })
  inp.value = fmtT(playT).replace(/^00:/, '0:'); sp.replaceChildren(inp); inp.focus(); inp.select()
  const done = (go) => {
    if (!timeEditing) return
    if (go) {
      const v = parseTimeInput(inp.value, view.project.format?.fps || 30)
      if (v == null) { setStatus(t('timeBad'), true); inp.select(); return }
      setStatus(''); playing = false; stopAudio(); const fps = view.project.format?.fps || 30; seekTo(Math.round(v * fps) / fps)
    }
    timeEditing = false; drawPreview()
  }
  inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); done(true) } else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(false) } })
  inp.addEventListener('blur', () => done(false))
})

// ── 右键菜单（C2）：在块上右键 = 选中它（不动播放头）并弹出常用操作；每一项都有键盘 / 检查器里的等价操作 ──
function sceneMenu(i, x, y) {
  const p = view.project, s = p.scenes[i], clip = isClip(s), n = p.scenes.length
  if (multi.size > 1 && multi.has(s.id)) {
    const cl = multiScenes().filter(isClip), allMuted = cl.length > 0 && cl.every((x) => x.mute)
    openPop({ point: true, getBoundingClientRect: () => ({ left: x, right: x, top: y, bottom: y, width: 0, height: 0 }) }, [{ sub: t('multiN', { n: multi.size }) },
      ...(cl.length ? [{ label: allMuted ? t('clipUnmute') : t('clipMute'), icon: 'mute', onClick: () => multiMute(!allMuted) }] : []), { label: t('kDup'), onClick: multiDup }, { hr: true }, { label: t('clipDelete'), icon: 'trash', onClick: multiDelete }])
    return
  }
  multi.clear(); sel = i; selOn = true; topic = null; renderStrip(); renderInspector(); renderPills()
  const at = clip ? clipHere(s) : null, canSplit = clip && at != null && at - s.in >= 0.2 && s.out - at >= 0.2
  const items = []
  if (clip) items.push({ label: t('clipSplitShort'), icon: 'cut', disabled: !canSplit, title: canSplit ? '' : t('clipNeedHead'), onClick: splitHere })
  items.push({ label: t('kDup'), onClick: dupScene })
  if (clip) items.push({ label: s.mute ? t('clipUnmute') : t('clipMute'), icon: 'mute', onClick: () => patch([{ op: 'mute', id: s.id, value: !s.mute }]) })
  items.push({ hr: true }, { label: t('clipPrev'), icon: 'left', disabled: i === 0, onClick: () => moveScene(i, -1) }, { label: t('clipNext'), icon: 'right', disabled: i >= n - 1, onClick: () => moveScene(i, 1) },
    { hr: true }, { label: t('clipDelete'), icon: 'trash', onClick: () => deleteScene(s) })
  openPop({ point: true, getBoundingClientRect: () => ({ left: x, right: x, top: y, bottom: y, width: 0, height: 0 }) }, items)
}
for (const box of [$('#strip'), $('#focus')]) box.addEventListener('contextmenu', (e) => {
  const blk = e.target.closest?.('.blk'); if (!blk || !view || viewMode !== 'cut') return
  e.preventDefault(); sceneMenu(+blk.dataset.i, e.clientX, e.clientY)
})
// ── 连续缩放 + 标尺（B3）：适配档 = 总览（时长取对数压缩）；放大档 = 线性 pps（像素 / 秒），连续可调。
//    Ctrl/Cmd + 滚轮（含触控板捏合）按 exp(-Δ/300) 指数缩放，= / − 键与按钮每次 ×1.7；缩放前后保持播放头在视口里的位置不动。
//    标尺只在放大档出现：按「标签 ≥ 90px」自动选间隔（放大到能看清时降到帧），只画可见区，点击 / 拖动即擦洗。
let pps = 60
const PPS_MAX = 600
const fitPps = () => { const tl = getPrep(view.project).tl; return Math.max(1, (($('#strip').clientWidth || 360) - 3 * tl.scenes.length) / Math.max(0.5, tl.total)) }
function xOfTime(tt) {
  const tl = getPrep(view.project).tl, sc = sceneAtT(tl, tt), g = stripGeom[tl.scenes.indexOf(sc)]
  return g ? g.left + g.w * Math.max(0, Math.min(1, (tt - sc.start) / Math.max(0.05, sc.end - sc.start))) : 0
}
function timeOfContentX(x) {
  const tl = getPrep(view.project).tl
  for (let i = 0; i < stripGeom.length; i++) { const g = stripGeom[i], sc = tl.scenes[i]; if (x < g.left + g.w + 1.5) return sc.start + Math.max(0, Math.min(1, (x - g.left) / Math.max(1, g.w))) * (sc.end - sc.start) }
  return tl.total
}
function zoomTo(next) {
  if (!view || !hasClips(view.project)) return
  const st = $('#strip'), keep = xOfTime(playT) - st.scrollLeft
  if (!(next > fitPps() * 1.05)) cutZoom = 'fit'; else { cutZoom = 'zoom'; pps = Math.min(PPS_MAX, next) }
  renderStrip()
  if (cutZoom === 'zoom') { st.scrollLeft = Math.max(0, xOfTime(playT) - keep); drawRuler() }
}
const zoomBy = (k) => { if (!view || !hasClips(view.project)) return; const n = (cutZoom === 'zoom' ? pps : fitPps()) * k; zoomTo(cutZoom === 'fit' && k > 1 ? Math.max(n, 40) : n) }   // 从适配档第一次放大至少到 40px/秒，免得短片段放不大
function drawRuler() {
  const cv = $('#ruler')
  if (!view || cutZoom !== 'zoom' || !hasClips(view.project)) { cv.hidden = true; return }
  cv.hidden = false
  const st = $('#strip'), W = st.clientWidth, H = 22, dpr = devicePixelRatio || 1
  if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); cv.style.height = H + 'px' }
  const g = cv.getContext('2d'), cs = getComputedStyle(document.body), ink = cs.getPropertyValue('--t3').trim() || '#888', hot = cs.getPropertyValue('--t1').trim() || '#fff'
  g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H)
  const tl = getPrep(view.project).tl, fps = view.project.format?.fps || 30, x0 = st.scrollLeft
  const cand = [1, 2, 3, 5, 10, 15].map((n) => n / fps).concat([1, 2, 5, 10, 15, 30, 60, 120, 300, 600]).sort((a, b) => a - b)
  const step = cand.find((s) => s * pps >= 90) ?? 600, minor = step >= 1 ? step / 5 : 1 / fps, showMinor = minor * pps >= 7
  const t0 = timeOfContentX(x0), t1 = timeOfContentX(x0 + W)
  g.font = '10px ui-monospace, Menlo, monospace'; g.textBaseline = 'top'; g.fillStyle = ink; g.strokeStyle = ink; g.lineWidth = 1
  for (let k = Math.max(0, Math.floor(t0 / minor)); k * minor <= Math.min(tl.total, t1) + 1e-9; k++) {
    const tk = k * minor, x = Math.round(xOfTime(tk) - x0) + 0.5, major = Math.abs(tk / step - Math.round(tk / step)) < 1e-6
    if (!major && !showMinor) continue
    g.globalAlpha = major ? 0.9 : 0.4; g.beginPath(); g.moveTo(x, H); g.lineTo(x, H - (major ? 9 : 4)); g.stroke()
    if (major) { g.globalAlpha = 0.9; const m = Math.floor(tk / 60); g.fillText(step >= 1 ? `${m}:${String(Math.round(tk - m * 60)).padStart(2, '0')}` : fmtTime(tk, fps), x + 3, 2) }
  }
  g.globalAlpha = 1; g.fillStyle = hot
  const px = xOfTime(playT) - x0; g.beginPath(); g.moveTo(px - 4, 0); g.lineTo(px + 4, 0); g.lineTo(px, 6); g.closePath(); g.fill()
}
// ── 声音波形行（D2）：放大档里块的下面一行，画每个实拍片段「入点—出点」那一段的声音（后端 asset_wave：每 20ms 一个峰值），
//    用来找停顿和口癖。静音的片段变淡、音量会按比例缩放；变速不改形状（时间被拉伸而已）。没有音轨 / 没有 ffmpeg 就整行不出现。点击 / 拖动 = 擦洗。 ──
const waves = new Map()   // 缓存键 → { rate, peaks } | null（没有）
let waveBusy = false
async function loadWaves() {
  if (waveBusy || !view || cutZoom !== 'zoom' || !hasClips(view.project)) return
  waveBusy = true
  try {
    for (const s of view.project.scenes) {
      if (!isClip(s)) continue
      const a = lib.assets.find((x) => x.id === s.asset); if (!a || waves.has(coverKey(a))) continue
      try {
        const r = await state('asset_wave', { id: a.id })
        waves.set(coverKey(a), r?.b64 ? { rate: r.rate || 50, peaks: Uint8Array.from(atob(r.b64), (c) => c.charCodeAt(0)) } : null)
        if (waves.size > 40) waves.delete(waves.keys().next().value)
      } catch (e) { if (e?.code === 'exporting') { setTimeout(loadWaves, 4000); break } waves.set(coverKey(a), null) }
      drawWave()
    }
  } finally { waveBusy = false }
}
function drawWave() {
  const cv = $('#wavelane')
  if (!view || cutZoom !== 'zoom' || !hasClips(view.project)) { cv.hidden = true; return }
  const p = view.project
  if (!p.scenes.some((s) => isClip(s) && waves.get(coverKey(lib.assets.find((x) => x.id === s.asset) ?? {})))) { cv.hidden = true; return }
  cv.hidden = false
  const st = $('#strip'), W = st.clientWidth, H = 36, dpr = devicePixelRatio || 1
  if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); cv.style.height = H + 'px' }
  const g = cv.getContext('2d'), cs = getComputedStyle(document.body), ink = cs.getPropertyValue('--t2').trim() || '#aaa', hot = cs.getPropertyValue('--t1').trim() || '#fff'
  g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H)
  const tl = getPrep(p).tl, x0 = st.scrollLeft, mid = H / 2, amp = H / 2 - 3
  g.fillStyle = ink
  for (let x = 0; x < W; x += 2) {
    const cx = x0 + x, i = stripGeom.findIndex((q) => cx >= q.left && cx < q.left + q.w); if (i < 0) continue
    const s = p.scenes[i], sc = tl.scenes[i]; if (!isClip(s)) continue
    const a = lib.assets.find((q) => q.id === s.asset), w = a ? waves.get(coverKey(a)) : null; if (!w) continue
    const fr = (cx - stripGeom[i].left) / Math.max(1, stripGeom[i].w), sp = s.speed ?? 1
    const ts = s.in + fr * (sc.end - sc.start) * sp, win = Math.max(1 / w.rate, (2 / Math.max(1, stripGeom[i].w)) * (sc.end - sc.start) * sp)
    let m = 0; for (let k = Math.max(0, Math.floor(ts * w.rate)), e = Math.min(w.peaks.length - 1, Math.ceil((ts + win) * w.rate)); k <= e; k++) if (w.peaks[k] > m) m = w.peaks[k]
    const h = Math.max(1, (m / 255) * Math.min(1, s.volume ?? 1) * amp)
    g.globalAlpha = s.mute ? 0.22 : 0.8
    g.fillRect(x, mid - h, 1.5, h * 2)
  }
  g.globalAlpha = 1; g.fillStyle = hot; const px = Math.round(xOfTime(playT) - x0); g.fillRect(px - 0.75, 0, 1.5, H)
}
$('#wavelane').addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || !view) return
  playing = false; stopAudio()
  scrubDrag = { x0: e.clientX, x: e.clientX, on: true, raf: requestAnimationFrame(scrubTick), id: e.pointerId }
  try { e.currentTarget.setPointerCapture(e.pointerId) } catch { /* 指针已释放 */ }
  scrubTo(e.clientX)
})
$('#wavelane').addEventListener('wheel', (e) => { if (!view) return; if (e.ctrlKey || e.metaKey) { e.preventDefault(); zoomBy(Math.exp(-Math.max(-30, Math.min(30, e.deltaY)) / 300)) } else if (cutZoom === 'zoom' && Math.abs(e.deltaY) > Math.abs(e.deltaX)) { e.preventDefault(); $('#strip').scrollLeft += e.deltaY } }, { passive: false })
$('#strip').addEventListener('scroll', () => { if (cutZoom === 'zoom') { drawRuler(); drawWave() } const lane = $('#ovlane'); if (lane) lane.scrollLeft = $('#strip').scrollLeft })
// 预览上拖动选中的叠加片段改位置（框选标记时不抢）：拖动中只改本地值重画，松手才发一条 patch
$('#screen').addEventListener('pointerdown', (e) => {
  if (boxing || e.button !== 0 || !view || !ovSel) return
  const hit = ovFind(view.project, ovSel); if (!hit || hit.c.locked || hit.tr.locked) return
  const r = pv.getBoundingClientRect(); if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) return
  ovDrag = { pid: e.pointerId, x0: e.clientX, y0: e.clientY, cx: hit.c.x ?? 0.5, cy: hit.c.y ?? 0.5, w: r.width, h: r.height, moved: false }
  $('#screen').setPointerCapture?.(e.pointerId); $('#screen').classList.add('ovdrag')
})
$('#screen').addEventListener('pointermove', (e) => {
  if (ovDrag?.pid !== e.pointerId) return
  const hit = ovFind(view.project, ovSel); if (!hit) return
  const dx = (e.clientX - ovDrag.x0) / ovDrag.w, dy = (e.clientY - ovDrag.y0) / ovDrag.h
  if (Math.abs(e.clientX - ovDrag.x0) + Math.abs(e.clientY - ovDrag.y0) > 3) ovDrag.moved = true
  hit.c.x = Math.round(Math.max(-0.5, Math.min(1.5, ovDrag.cx + dx)) * 1000) / 1000; hit.c.y = Math.round(Math.max(-0.5, Math.min(1.5, ovDrag.cy + dy)) * 1000) / 1000
  drawPreview()
})
$('#screen').addEventListener('pointerup', (e) => {
  if (ovDrag?.pid !== e.pointerId) return
  const d = ovDrag; ovDrag = null; $('#screen').classList.remove('ovdrag')
  const hit = ovFind(view.project, ovSel); if (hit && d.moved) ovPatch({ x: hit.c.x, y: hit.c.y })
})
new ResizeObserver(() => { if (view && cutZoom === 'zoom') { drawRuler(); drawWave() } }).observe($('#strip'))
for (const el_ of [$('#strip'), $('#ruler')]) el_.addEventListener('wheel', (e) => {
  if (!view) return
  if (e.ctrlKey || e.metaKey) { e.preventDefault(); zoomBy(Math.exp(-Math.max(-30, Math.min(30, e.deltaY)) / 300)); return }
  if (cutZoom === 'zoom' && Math.abs(e.deltaY) > Math.abs(e.deltaX)) { e.preventDefault(); $('#strip').scrollLeft += e.deltaY }   // 没有横向滚动条了：竖直滚轮就是左右滚
}, { passive: false })
$('#ruler').addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || !view) return
  playing = false; stopAudio()
  scrubDrag = { x0: e.clientX, x: e.clientX, on: true, raf: requestAnimationFrame(scrubTick), id: e.pointerId }
  try { e.currentTarget.setPointerCapture(e.pointerId) } catch { /* 指针已释放 */ }
  scrubTo(e.clientX)
})
// ── 边缘修剪手柄 + 吸附（B4）：放大档里实拍块的左 / 右边缘各一个 8px 手柄。拖动中只改本地预览（块宽 + 提示条），松手才发一条 trim
//    （不每帧 patch：每帧一个 rev 会把历史和撤销栈刷爆）。因为是顺序模型，其余块自动补位；入点 ≥ 0、出点 ≤ 素材时长、片段 ≥ 0.2 秒。
//    吸附（N 开关，拖动时按住 Shift 临时关，10px 阈值）：播放头、同一素材相邻片段的切点（接缝处不丢帧也不重复）、配乐拍点。
let trimDrag = null
const MIN_CLIP = 0.2
const trimTipEl = () => { let e = $('#trimtip'); if (!e) { e = el('div', { class: 'trimtip', id: 'trimtip', hidden: true }); document.body.append(e) } return e }
function beatTimes(p, total) { if (!getPrep(p).tl.grid) return []; const g = VS.timelineGrid(p), out = []; for (let k = 0; k < 4000 && g.beatAt(k) <= total; k++) out.push(g.beatAt(k)); return out }
function startTrim(e, handle) {
  if (e.button !== 0 || !view) return
  const blk = handle.closest('.blk'), blks = [...$('#strip').querySelectorAll('.blk')], i = blks.indexOf(blk), p = view.project, s = p.scenes[i]
  if (!s || !isClip(s)) return
  const a = lib.assets.find((x) => x.id === s.asset), tl = getPrep(p).tl, sc = tl.scenes[i]
  const same = (j) => (p.scenes[j] && isClip(p.scenes[j]) && p.scenes[j].asset === s.asset ? j : -1)
  trimDrag = { i, id: s.id, speed: s.speed ?? 1, side: handle.dataset.handle, x0: e.clientX, in0: s.in, out0: s.out, in: s.in, out: s.out, start: sc.start, blk, pid: e.pointerId, on: false, snapped: false,
    ratio: blk.getBoundingClientRect().width / Math.max(0.05, s.out - s.in), maxOut: a?.probe?.duration > 0 ? a.probe.duration : s.out, fps: a?.probe?.fps > 0 ? a.probe.fps : (p.format?.fps || 30),
    prev: same(i - 1) >= 0 ? p.scenes[i - 1].out : null, next: same(i + 1) >= 0 ? p.scenes[i + 1].in : null, beats: beatTimes(p, tl.total) }
  try { handle.setPointerCapture(e.pointerId) } catch { /* 指针已释放 */ }
  e.preventDefault(); e.stopImmediatePropagation()
}
// 修剪时预览画布实时显示被拖那条边的帧：单独一个离屏 <video>（不碰播放用的两个）；seek 是异步的，落一个排一个——
// 拖得再快也只保留最新目标，帧到了画一次；取帧期间那份代理标 thumbBusy 不被回收
let trimVid = null
function trimFrame(d, at) {
  const s = view.project.scenes[d.i], c = clipEntry(s.asset); if (c.state !== 'ready' || !c.url) return
  c.thumbBusy = true; d.clip = c; d.want = at
  if (!trimVid) {
    trimVid = el('video', { playsinline: '', preload: 'auto', 'aria-hidden': 'true', tabindex: '-1', style: 'position:fixed;left:-9999px;top:0;width:2px;height:2px;opacity:0;pointer-events:none' }); trimVid.muted = true; document.body.append(trimVid)
    trimVid.addEventListener('seeked', () => {
      const t_ = trimDrag; if (!t_ || !view) return
      if (trimVid.readyState >= 2) paintVideo(view.project, trimVid)
      if (Math.abs(trimVid.currentTime - t_.want) > 0.02) { try { trimVid.currentTime = t_.want } catch { /* 元数据还没到 */ } }
    })
    trimVid.addEventListener('loadeddata', () => { if (trimDrag) { try { trimVid.currentTime = trimDrag.want } catch { /* 同上 */ } } })
  }
  if (trimVid.dataset.url !== c.url) { trimVid.dataset.url = c.url; trimVid.src = c.url }
  else if (Math.abs(trimVid.currentTime - at) > 0.001) { try { trimVid.currentTime = at } catch { /* 元数据还没到 */ } }
}
function releaseTrimFrame(d) {
  if (d.clip) d.clip.thumbBusy = false
  if (trimVid) { try { trimVid.pause(); trimVid.removeAttribute('src'); trimVid.load() } catch { /* 已拆 */ } delete trimVid.dataset.url }
}
function moveTrim(e) {
  const d = trimDrag; if (!d || e.pointerId !== d.pid) return
  if (!d.on && Math.abs(e.clientX - d.x0) < 3) return
  if (!d.on) { d.on = true; playing = false; stopAudio() }
  const left = d.side === 'in', lo = left ? 0 : d.in0 + MIN_CLIP, hi = left ? d.out0 - MIN_CLIP : d.maxOut
  let val = (left ? d.in0 : d.out0) + (e.clientX - d.x0) / d.ratio
  val = Math.max(lo, Math.min(hi, val))
  let snapped = false
  if (snapOn && !e.shiftKey) {
    const c = []
    if (left) {
      if (d.prev != null) c.push(d.prev)
      if (playT >= d.start && playT <= d.start + (d.out0 - d.in0) / d.speed) c.push(d.in0 + (playT - d.start) * d.speed)
      for (const bt of [playT, ...d.beats]) c.push(d.out0 - (bt - d.start) * d.speed)   // 让这一块的结尾落在播放头 / 拍点上
    } else {
      if (d.next != null) c.push(d.next)
      for (const bt of [playT, ...d.beats]) c.push(d.in0 + (bt - d.start) * d.speed)
    }
    let best = null; const T = 10 / d.ratio
    for (const x of c) { if (x < lo || x > hi) continue; const dist = Math.abs(x - val); if (dist <= T && (!best || dist < best.dist)) best = { x, dist } }
    if (best) { val = best.x; snapped = true }
  }
  if (!snapped) val = Math.max(lo, Math.min(hi, Math.round(val * d.fps) / d.fps))
  if (left) d.in = val; else d.out = val
  d.snapped = snapped
  trimFrame(d, left ? d.in : Math.max(d.in, d.out - 1 / d.fps))
  d.blk.style.width = `${Math.max(44, Math.round((d.out - d.in) * d.ratio))}px`
  const st = $('#strip'), r = d.blk.getBoundingClientRect(), sr = st.getBoundingClientRect()
  let g = $('#snapline'); if (!g) { g = el('i', { class: 'snapline', id: 'snapline' }); st.append(g) }
  g.hidden = !snapped; g.style.left = `${(left ? r.left : r.right) - sr.left + st.scrollLeft}px`
  const tip = trimTipEl(); tip.hidden = false; tip.textContent = t('tipTrim', { a: fmtT(d.in), b: fmtT(d.out), d: ((d.out - d.in) / d.speed).toFixed(2) })
  tip.style.left = `${Math.min(innerWidth - 200, Math.max(8, e.clientX + 12))}px`; tip.style.top = `${sr.top - 30}px`
}
async function endTrim(commit) {
  const d = trimDrag; if (!d) return
  trimDrag = null; const tip = $('#trimtip'); if (tip) tip.hidden = true; const g = $('#snapline'); if (g) g.remove()
  releaseTrimFrame(d)
  if (!d.on) return
  suppressClick = true; setTimeout(() => { suppressClick = false }, 0)
  const field = d.side, nv = Math.round(d[field] * 1000) / 1000
  if (commit && nv !== d[field + '0']) { sel = d.i; selOn = true; if (!(await patch([{ op: 'trim', id: d.id, [field]: nv }]))) renderStrip() }
  else { renderStrip(); drawPreview() }   // 没改 / 取消：还原被拖动改过的块宽，预览画回播放头那一帧
}
window.addEventListener('pointermove', moveTrim)
window.addEventListener('pointerup', (e) => { if (trimDrag && e.pointerId === trimDrag.pid) endTrim(true) })
window.addEventListener('pointercancel', () => endTrim(false))
window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && trimDrag) { e.stopPropagation(); endTrim(false) } }, true)
$('#strip').addEventListener('pointerdown', (e) => { const h = e.target.closest?.('[data-handle]'); if (h) startTrim(e, h) }, true)
// ── 叠加块直接拖（2026-12-11）：拖中间改时间，拖两头改长短。和修剪手柄同一套规矩：拖动中只改本地画面，松手才发一条 patch；
//    吸附（N 开关，按住 Shift 临时关）到播放头、片头片尾、场景交界、别的叠加块的头尾、配乐拍点；Esc 取消；锁住的拖不动。
//    键盘等价：检查器里的「时长」和「挪到播放头」。
let ovbDrag = null
const MIN_OV = 0.2
// 拖到 want 秒该落在哪：d.side = move 拖中间 / in 拖左边 / out 拖右边；snaps 可吸的时刻，tol 多近才吸（秒）
function ovDragCalc(d, want, snaps, tol) {
  const len = d.end0 - d.start0, move = d.side === 'move', left = d.side === 'in', r3 = (x) => Math.round(x * 1000) / 1000
  // 视频往左拉最多退到素材开头，往右拉最多到素材结尾；都不出片子。本来就伸出片尾的（hi 取 end0）不会一碰就被截短
  const lo = move ? 0 : left ? Math.max(0, d.video ? d.start0 - d.srcIn0 : 0) : d.start0 + MIN_OV
  const hi = move ? Math.max(0, d.total - MIN_OV) : left ? d.end0 - MIN_OV : Math.max(d.end0, Math.min(d.total, d.video ? d.start0 + d.maxDur - d.srcIn0 : Infinity))
  const fit = (x) => Math.max(lo, Math.min(hi, x)), near = fit(want)
  let v = fit(Math.round(near * d.fps) / d.fps), snapped = null, best = tol + 1e-9
  for (const s of snaps) for (const x of move ? [s, s - len] : [s]) { const gap = Math.abs(x - near); if (x >= lo - 1e-9 && x <= hi + 1e-9 && gap < best - 1e-9) { best = gap; v = x; snapped = s } }
  if (move) return { start: r3(v), end: r3(v + len), srcIn: d.srcIn0, snapped }
  // 左边拖多少，视频的起点就跟着走多少：画面内容（嘴型）留在原来的时刻上，只是露出来的部分变了
  return left ? { start: r3(v), end: d.end0, srcIn: d.video ? r3(d.srcIn0 + v - d.start0) : d.srcIn0, snapped } : { start: d.start0, end: r3(v), srcIn: d.srcIn0, snapped }
}
// 时间线上第 T 秒换成片段的锚点（VS.overlayTimes 的反算）：写绝对秒的还写绝对秒，锚在场景上的改锚到 T 所在的场景
function ovAnchorAt(p, tl, c, T) {
  const r3 = (x) => Math.round(x * 1000) / 1000
  if (c.scene === undefined) return { t: r3(T) }
  const sc = sceneAtT(tl, T), s = p.scenes[tl.scenes.indexOf(sc)]
  return { scene: s.id, at: isClip(s) ? Math.min(s.out, r3(s.in + (T - sc.start) * (s.speed ?? 1))) : Math.max(0, r3(T - sc.start)) }
}
const ovSetAnchor = (c, a) => { delete c.scene; delete c.at; delete c.t; Object.assign(c, a) }
function startOvb(e) {
  const blk = e.target.closest?.('.ovb[data-ov]'); if (!blk || e.button !== 0 || !view) return
  const p = view.project, tl = getPrep(p).tl, id = blk.dataset.ov, hit = ovFind(p, id), times = VS.overlayTimes(p, tl).filter((o) => o.start != null), o = times.find((x) => x.id === id)
  if (!hit || !o) return
  const { c, tr } = hit, a = (lib?.assets ?? []).find((x) => x.id === c.asset), video = c.kind === 'media' && !/\.(png|jpe?g|webp)$/i.test(a?.file ?? '')
  ovbDrag = { id, blk, side: e.target.closest('.ovh')?.dataset.side ?? 'move', pid: e.pointerId, x0: e.clientX, on: false, locked: !!(c.locked || tr.locked),
    start0: o.start, end0: o.end, srcIn0: c.srcIn ?? 0, video, maxDur: a?.probe?.duration > 0 ? a.probe.duration : Infinity /* 片库里没记时长：不设限，和「时长」框一样；当成「不能更长」的话，拖短了就再也拉不回来 */, total: tl.total, fps: p.format?.fps || 30,
    anchor0: c.scene !== undefined ? { scene: c.scene, at: c.at } : { t: c.t }, now: null,
    snaps: [playT, 0, tl.total, ...tl.scenes.map((s) => s.start), ...times.filter((x) => x.id !== id).flatMap((x) => [x.start, x.end]), ...beatTimes(p, tl.total)] }
  try { blk.setPointerCapture(e.pointerId) } catch { /* 指针已释放 */ }
}
function moveOvb(e) {
  const d = ovbDrag; if (!d || d.dead || e.pointerId !== d.pid) return
  const dx = e.clientX - d.x0, p = view.project, hit = ovFind(p, d.id)
  if (!hit) return endOvb(false)
  if (!d.on) {
    if (Math.abs(dx) < 3) return
    if (d.locked || (d.side === 'move' && ovSynced(hit.c) && !ovSyncOk.has(d.id))) {   // 拖不得：说明原因，这次按住期间不再理会，松手那一下也不算点击
      d.dead = true
      return d.locked ? setStatus(t('ovDragLocked'), true) : ovSyncAsk(d.id, () => setStatus(t('ovSyncNow')))
    }
    d.on = true; playing = false; stopAudio(); setPlayIcon(); d.blk.classList.add('drag')
  }
  // 像素 → 时间走场景条的坐标（适配档的块宽不是按时长线性的），所以先算边缘现在该在哪个 x，再反查时间
  const x = xOfTime(d.side === 'out' ? Math.min(d.end0, d.total) : d.start0) + dx, want = timeOfContentX(x), tol = Math.max(Math.abs(timeOfContentX(x + 8) - want), Math.abs(want - timeOfContentX(x - 8)))
  const r = d.now = ovDragCalc(d, want, snapOn && !e.shiftKey ? d.snaps : [], tol)
  const l = xOfTime(r.start), w = Math.max(8, xOfTime(Math.min(r.end, d.total - 0.001)) - l), lane = $('#ovlane .ovin')
  d.blk.style.left = `${l}px`; d.blk.style.width = `${w}px`
  let g = $('#ovsnap'); if (!g && lane) { g = el('i', { class: 'snapline', id: 'ovsnap' }); lane.append(g) }
  if (g) { g.hidden = r.snapped == null; if (r.snapped != null) g.style.left = `${xOfTime(Math.min(r.snapped, d.total - 0.001))}px` }
  const tip = trimTipEl(), lr = $('#ovlane').getBoundingClientRect(); tip.hidden = false; tip.textContent = t('tipOv', { a: fmtT(r.start), b: fmtT(r.end), d: (r.end - r.start).toFixed(2) })
  tip.style.left = `${Math.min(innerWidth - 200, Math.max(8, e.clientX + 12))}px`; tip.style.top = `${lr.top - 30}px`
  if (d.side === 'move') { ovSetAnchor(hit.c, ovAnchorAt(p, getPrep(p).tl, hit.c, r.start)); drawPreview() }   // 画面跟着走；改长短不动本地数据，免得每一格都去抽一遍帧
}
async function endOvb(commit) {
  const d = ovbDrag; if (!d) return
  ovbDrag = null; const tip = $('#trimtip'); if (tip) tip.hidden = true; $('#ovsnap')?.remove()
  if (!d.on && !d.dead) return
  suppressClick = true; setTimeout(() => { suppressClick = false }, 0)
  if (!d.on) return
  const p = view.project, hit = ovFind(p, d.id), r = d.now
  if (hit && d.side === 'move') ovSetAnchor(hit.c, d.anchor0)   // 先还原本地预览，改动只认插件写回来的
  if (!commit || !hit || (r.start === d.start0 && r.end === d.end0)) { renderStrip(); drawPreview(); return }
  const op = { op: 'clip', id: d.id, ...(d.side === 'out' ? {} : ovAnchorAt(p, getPrep(p).tl, hit.c, r.start)), ...(d.side === 'move' ? {} : { dur: Math.round((r.end - r.start) * 1000) / 1000 }), ...(d.side === 'in' && d.video ? { srcIn: r.srcIn } : {}) }
  ovSel = d.id; topic = 'overlay'; selOn = false; markSel = null
  if (!(await patch([op]))) { renderStrip(); drawPreview() }
}
$('#ovlane').addEventListener('pointerdown', startOvb)
$('#ovlane').addEventListener('click', (e) => { if (suppressClick) { e.stopPropagation(); e.preventDefault() } }, true)
window.addEventListener('pointermove', moveOvb)
window.addEventListener('pointerup', (e) => { if (ovbDrag && e.pointerId === ovbDrag.pid) endOvb(true) })
window.addEventListener('pointercancel', () => endOvb(false))
window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && ovbDrag?.on) { e.stopPropagation(); endOvb(false) } }, true)
// ── 拖拽重排 + 落点线（B5）：只有一条轨，所以只算「插到第几块」：指针 X 与其它块的中点比较，落点画一条 2px 竖线，松手发一条 move。
//    放大档（有标尺可擦洗）里拖块 = 重排；适配档的总览条拖动 = 擦洗，重排改用聚焦条（任何块都能拖）。键盘等价：检查器的 ◀ ▶ 按钮和 Alt + ←/→。
let rdrag = null
const scrollerOf = (box) => box
function dropIndex(box, x) {
  const others = [...box.querySelectorAll('.blk')].filter((b) => !b.classList.contains('dragging'))
  let idx = 0; for (const b of others) { const r = b.getBoundingClientRect(); if (x > (r.left + r.right) / 2) idx++ }
  return { idx, others }
}
function showDrop(d, x) {
  const { idx, others } = dropIndex(d.box, x), br = d.box.getBoundingClientRect()
  let g = d.box.querySelector('.dropline'); if (!g) { g = el('i', { class: 'dropline' }); d.box.append(g) }
  const a = others[idx - 1]?.getBoundingClientRect(), b = others[idx]?.getBoundingClientRect()
  const px = a && b ? (a.right + b.left) / 2 : a ? a.right + 2 : b ? b.left - 2 : br.left
  g.style.left = `${px - br.left + d.box.scrollLeft - 1}px`
  d.idx = idx; d.others = others
}
function rdTick() {
  if (!rdrag?.on) return
  const d = rdrag, r = d.box.getBoundingClientRect(), edge = 28
  let dx = 0; if (d.x < r.left + edge) dx = -Math.min(20, (r.left + edge - d.x) / 2); else if (d.x > r.right - edge) dx = Math.min(20, (d.x - (r.right - edge)) / 2)
  if (dx) { d.box.scrollLeft += dx; showDrop(d, d.x) }
  d.raf = requestAnimationFrame(rdTick)
}
function endReorder(commit) {
  const d = rdrag; if (!d) return
  rdrag = null; cancelAnimationFrame(d.raf)
  d.box.querySelector('.dropline')?.remove(); d.blk.classList.remove('dragging')
  if (!d.on) return
  suppressClick = true; setTimeout(() => { suppressClick = false }, 0)
  if (!commit || !view) return
  const p = view.project, me = p.scenes[d.i]; if (!me) return
  const others = d.others, idx = d.idx
  let after
  if (idx > 0) after = p.scenes[+others[idx - 1].dataset.i]?.id ?? null
  else { const f = others.length ? +others[0].dataset.i : 0; after = f - 1 >= 0 ? (f - 1 === d.i ? (f - 2 >= 0 ? p.scenes[f - 2].id : null) : p.scenes[f - 1].id) : null }
  if (after === (d.i > 0 ? p.scenes[d.i - 1].id : null)) return   // 放回原位：什么都不做
  patch([{ op: 'move', id: me.id, after }]).then((ok) => { if (ok) { sel = view.project.scenes.findIndex((x) => x.id === me.id); selOn = true; renderStrip(); renderInspector() } })
}
for (const box of [$('#strip'), $('#focus')]) {
  box.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || !view || e.target.closest?.('[data-handle],.pin')) return
    const blk = e.target.closest?.('.blk'); if (!blk || !box.contains(blk)) return
    const i = +blk.dataset.i
    if (box.id === 'strip' && cutZoom !== 'zoom') return   // 适配档的总览条是「擦洗条」（重排用聚焦条 / 放大档，放大档的擦洗在标尺上）
    if (view.project.scenes.length < 2) return
    rdrag = { box, blk, i, x0: e.clientX, x: e.clientX, on: false, pid: e.pointerId, idx: 0, others: [], raf: 0 }
    e.stopImmediatePropagation()   // 不再当擦洗处理
  }, true)
}
window.addEventListener('pointermove', (e) => {
  const d = rdrag; if (!d || e.pointerId !== d.pid) return
  d.x = e.clientX
  if (!d.on) {
    if (Math.abs(e.clientX - d.x0) < 5) return
    d.on = true; playing = false; stopAudio(); d.blk.classList.add('dragging'); try { d.blk.setPointerCapture(e.pointerId) } catch { /* 指针已释放 */ }
    d.raf = requestAnimationFrame(rdTick)
  }
  e.preventDefault(); showDrop(d, e.clientX)
})
window.addEventListener('pointerup', (e) => { if (rdrag && e.pointerId === rdrag.pid) endReorder(true) })
window.addEventListener('pointercancel', () => endReorder(false))
window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && rdrag) { e.stopPropagation(); endReorder(false) } }, true)
{
  const st = $('#strip')
  st.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || !view || e.target.closest?.('[data-handle],.pin')) return
    scrubDrag = { x0: e.clientX, x: e.clientX, on: false, raf: 0, id: e.pointerId }
  })
  window.addEventListener('pointermove', (e) => {
    if (!scrubDrag || e.pointerId !== scrubDrag.id) return
    scrubDrag.x = e.clientX
    if (!scrubDrag.on) {
      if (Math.abs(e.clientX - scrubDrag.x0) < 5) return
      scrubDrag.on = true; playing = false; stopAudio(); try { st.setPointerCapture(e.pointerId) } catch { /* 指针已释放 */ }
      scrubDrag.raf = requestAnimationFrame(scrubTick)
    }
    e.preventDefault(); scrubTo(e.clientX)
  })
  window.addEventListener('pointerup', (e) => { if (scrubDrag && e.pointerId === scrubDrag.id) endScrub(true) })
  window.addEventListener('pointercancel', () => endScrub(false))
  st.addEventListener('click', (e) => { if (suppressClick) { e.stopPropagation(); e.preventDefault() } }, true)
}


// 观感三选一：每张卡片循环播第一场的 2 秒
let lookCards = []
function renderLooks() {
  const p = view.project, box = $('#looks'); box.replaceChildren(); lookCards = []
  for (const c of p.candidates) {
    const variant = { ...structuredClone(p), look: { ...p.look, ...c.look }, scenes: p.scenes.slice(0, 1) }
    const cv = el('canvas'), card = el('button', { class: 'look', on: { click: () => approveGate('G2', c.id) } }, [cv, el('span', { class: 'nm', text: `${nm(VS.MOODS[c.look.preset])} · ${nm(VS.THEMES[c.look.theme])}` }), el('span', { class: 'meta', text: nm(VS.STYLES[c.look.style]) })])
    box.append(card)
    const W = p.format.w, H = p.format.h, s = 300 / W
    cv.width = Math.round(W * s); cv.height = Math.round(H * s)
    lookCards.push({ cv, ctx: cv.getContext('2d', { alpha: false }), prep: VS.prepare(variant, { measureAt, assets }), s })
  }
}
function drawLooks(ts) {
  for (const c of lookCards) {
    const sc = c.prep.tl.scenes[0], span = Math.min(2.4, sc.end - sc.start)
    const tt = sc.start + ((ts / 1000) % span)
    VS.drawFrame(c.ctx, c.prep.project.format.w, c.prep.project.format.h, VS.frameOps(c.prep, tt), drawEnv, c.s)
  }
}

// ── 动作 ─────────────────────────────────────────────────
async function patch(ops, undoKey) {
  if (!view) return false
  const from = view.project.rev
  try { view = await state('patch', { id: view.project.id, baseRev: from, ops }); pushUndo(from, view.project.rev, undoKey); sel = Math.min(sel, Math.max(0, view.project.scenes.length - 1)); renderAll(); return true }
  catch (e) { setStatus(errText(e), true); if (e.code === 'conflict') refresh(); return false }
}
// 对齐起点：在当前起点前后各一小节内按拍挪，找让第一场也落在强拍上的最近起点
async function alignStart() {
  const st = VS.alignedMusicStart(view.project)
  if (st == null) return setStatus(t('alignNone'), true)
  await patch([{ op: 'set', path: 'music.start', value: st }]); setStatus(t('alignDone'))
}
async function approveGate(g, pick) {
  try { view = await grant('gate', { id: view.project.id, gate: g, ...(pick ? { pick } : {}) }); setStatus(''); renderAll() }
  catch (e) { setStatus(errText(e), true) }
}
async function approveAllGates() {
  try { view = await grant('gate_all', { id: view.project.id }); setStatus(''); renderAll() }
  catch (e) { setStatus(errText(e), true) }
}
async function redo(s) {
  const txt = s.text?.title ?? s.text?.number ?? (s.text?.body ?? []).join(' / ') ?? ''
  try { await rpc('ui/message', { role: 'user', content: [{ type: 'text', text: t('redoText', { id: view.project.id, sid: s.id, txt }) }], _meta: { eas: { label: `${s.id} · ${String(txt).slice(0, 12)}` } } }) }
  catch (e) { setStatus(e.message, true) }
}
// 纯实拍成片：插件用 ffmpeg 分批跑（面板只发起、轮询、取消）；剪辑清单是同步的，几十毫秒
let cutJob = null, cutTimer = 0
async function startCut() {
  if (!view) return
  try { const r = await grant('cut_export', { id: view.project.id }); cutJob = { jobId: r.jobId, projectId: view.project.id, state: 'running', pct: 0 }; renderActs(); cutPoll() }
  catch (e) { setStatus(errText(e), true) }
}
function cutPoll() {
  clearTimeout(cutTimer)
  cutTimer = setTimeout(async () => {
    if (!cutJob) return
    try {
      const s = await state('cut_status', { jobId: cutJob.jobId }); cutJob = s
      if (s.state === 'running') { renderActs(); return cutPoll() }
      cutJob = null
      if (s.state === 'done') { setStatus(t('done', { f: s.file.split('/').pop() })); try { await rpc('eas/canvas.call', { tool: 'canvas_open_file', args: { path: s.abs } }) } catch { /* 画布没开放就算了 */ } await refresh() }
      else if (s.state === 'cancelled') setStatus(t('cutCancelled'))
      else setStatus(t('failed', { m: errText(s.error) }), true)
    } catch (e) { cutJob = null; setStatus(errText(e), true) }
    renderActs()
  }, 500)
}
// ── 合成导出（v3 S1d）：有实拍或叠加层的项目。面板只渲染缺的件（动效段、字卡），插件用 ffmpeg 拼主画面 + 叠加层 ──
//    字卡没法直接编出透明（WebCodecs 不支持 alpha，2026-10-14 实测），所以出两条不透明的：彩色画在黑底上 + 白色遮罩，插件 alphamerge 还原
async function encodeMp4(W, H, fps, n, paint, onProgress) {
  const picked = await pickEncoder(W, H, fps, 'final'); if (!picked) throw Object.assign(Error('encoder'), { code: 'encoder' })
  const canvas = new OffscreenCanvas(W, H), ctx2 = canvas.getContext('2d', { alpha: false })
  const muxer = new Mp4Muxer.Muxer({ target: new Mp4Muxer.ArrayBufferTarget(), video: { codec: 'avc', width: W, height: H, frameRate: fps }, fastStart: 'in-memory', firstTimestampBehavior: 'offset' })
  let encErr = null
  const enc = new VideoEncoder({ output: (c, m) => muxer.addVideoChunk(c, m), error: (e) => { encErr = e } })
  enc.configure(picked.config)
  for (let i = 0; i < n; i++) {
    if (encErr) throw encErr
    paint(ctx2, i)
    const vf = new VideoFrame(canvas, { timestamp: Math.round((i * 1e6) / fps), duration: Math.round(1e6 / fps) })
    enc.encode(vf, picked.qp == null ? { keyFrame: i % (fps * 2) === 0 } : { keyFrame: i % (fps * 2) === 0, avc: { quantizer: picked.qp } }); vf.close()
    if (enc.encodeQueueSize > 6) await new Promise((r) => enc.addEventListener('dequeue', r, { once: true }))
    if (i % 10 === 0) { onProgress?.(i / n); await new Promise((r) => setTimeout(r, 0)) }
  }
  await enc.flush(); enc.close(); muxer.finalize()
  return new Uint8Array(muxer.target.buffer)
}
async function uploadPiece(id, name, bytes) {
  const CH = 2 * 1024 * 1024, chunks = Math.max(1, Math.ceil(bytes.length / CH))
  for (let k = 0; k < chunks; k++) await state('piece_chunk', { id, name, index: k, total: chunks, data: b64(bytes.subarray(k * CH, (k + 1) * CH)) }, 120000)
}
async function renderRunPiece(project, m, onProgress) {
  const fps = project.format.fps, W = project.format.w, H = project.format.h, prep = VS.prepare(project, { measureAt, assets })
  const f0 = Math.round(m.range[0] * fps), n = Math.max(1, Math.round((m.range[1] - m.range[0]) * fps))
  const bytes = await encodeMp4(W, H, fps, n, (c, i) => VS.drawFrame(c, W, H, VS.frameOps(prep, (f0 + i) / fps), drawEnv, 1), onProgress)
  await uploadPiece(project.id, `${m.key}.mp4`, bytes)
}
async function renderUnitPiece(project, m, onProgress) {
  const hit = ovFind(project, m.clip); if (!hit) throw Error('overlay gone')
  const fps = project.format.fps, W = project.format.w, H = project.format.h, prepU = VS.prepare(VS.unitProject(project, hit.c), { measureAt, assets })
  const n = Math.max(1, Math.round(hit.c.dur * fps)), layer = new OffscreenCanvas(W, H), lc = layer.getContext('2d')
  const paintLayer = (i) => { lc.clearRect(0, 0, W, H); VS.drawFrame(lc, W, H, VS.frameOps(prepU, i / fps, { transparent: true }), drawEnv, 1) }
  const color = await encodeMp4(W, H, fps, n, (c, i) => { paintLayer(i); c.fillStyle = '#000'; c.fillRect(0, 0, W, H); c.drawImage(layer, 0, 0) }, (k) => onProgress?.(k / 2))
  const matte = await encodeMp4(W, H, fps, n, (c, i) => { paintLayer(i); c.filter = 'none'; c.fillStyle = '#000'; c.fillRect(0, 0, W, H); c.filter = 'brightness(0) invert(1)'; c.drawImage(layer, 0, 0); c.filter = 'none' }, (k) => onProgress?.(0.5 + k / 2))
  await uploadPiece(project.id, `${m.key}-color.mp4`, color)
  await uploadPiece(project.id, `${m.key}-matte.mp4`, matte)
}
async function renderCaptionPiece(project, m, onProgress) {
  const fps = project.format.fps, W = project.format.w, H = project.format.h, n = Math.max(1, Math.round(m.total * fps))
  const layer = new OffscreenCanvas(W, H), lc = layer.getContext('2d')
  const paintLayer = (i) => { lc.clearRect(0, 0, W, H); const cf = VS.captionFrame(project, i / fps, measureAt); if (cf) VS.drawFrame(lc, W, H, cf, drawEnv, 1) }
  const color = await encodeMp4(W, H, fps, n, (c, i) => { paintLayer(i); c.fillStyle = '#000'; c.fillRect(0, 0, W, H); c.drawImage(layer, 0, 0) }, (k) => onProgress?.(k / 2))
  const matte = await encodeMp4(W, H, fps, n, (c, i) => { paintLayer(i); c.filter = 'none'; c.fillStyle = '#000'; c.fillRect(0, 0, W, H); c.filter = 'brightness(0) invert(1)'; c.drawImage(layer, 0, 0); c.filter = 'none' }, (k) => onProgress?.(0.5 + k / 2))
  await uploadPiece(project.id, `${m.key}-color.mp4`, color)
  await uploadPiece(project.id, `${m.key}-matte.mp4`, matte)
}
async function startMix(alpha = false) {
  if (!view || busy) return
  const p = view.project
  setBusy(true, 'busyRender')
  try {
    const plan = await grant('mix_plan', { id: p.id, ...(alpha ? { alpha: true } : {}) })
    await loadLogo(p)
    for (let k = 0; k < plan.missing.length; k++) {
      const m = plan.missing[k], label = (x) => { renderProg = { pct: Math.round(((k + x) / plan.missing.length) * 100), text: t('mixRendering', { i: k + 1, n: plan.missing.length }) }; renderActs() }
      label(0)
      if (m.kind === 'run') await renderRunPiece(p, m, label); else if (m.kind === 'captions') await renderCaptionPiece(p, m, label); else await renderUnitPiece(p, m, label)
    }
    renderProg = null
    const r = await grant('mix_start', { id: p.id, rev: plan.rev, ...(alpha ? { alpha: true } : {}) })
    setBusy(false)
    cutJob = { jobId: r.jobId, projectId: p.id, state: 'running', pct: 0 }; renderActs(); cutPoll()
  } catch (e) { setBusy(false); renderProg = null; setStatus(errText(e), true); renderActs() }
}
async function exportEdl() {
  try { const r = await grant('edl_export', { id: view.project.id }); setStatus(t('edlDone', { f: r.edl.split('/').pop() })); await refresh() }
  catch (e) { setStatus(errText(e), true) }
}
async function exportClick(quality) {
  if (hasClips(view.project)) return setStatus(t('clipMixedNoFinal'), true)
  try { const r = await grant('render', { id: view.project.id, quality }); setStatus(t('queued')); jobView = r.job; poll() }
  catch (e) { setStatus(errText(e), true) }
}
async function confirmJob(jobId) {
  try { await grant('confirm', { jobId }); setStatus(t('queued')); poll() } catch (e) { setStatus(errText(e), true) }
}

// ── 导出：领任务 → 逐帧画 + 编码 + 质检 → 分块落盘 → 画布打开 ─────────────
const even = (n) => Math.max(2, Math.round(n / 2) * 2)
// 优先「固定量化参数」：硬件编码在码率自适应模式下会随系统负载变（同一份工程两次导出不一样），
// 固定 qp 时两次逐字节一致（2026-10-05 实测 VideoToolbox）。不支持再退回码率模式。H.264 走系统硬件编码（专利授权由系统承担）。
async function pickEncoder(W, H, fps, quality) {
  const bitrate = Math.round(W * H * fps * (quality === 'final' ? 0.16 : 0.1)), qp = quality === 'final' ? 20 : 28
  for (const mode of ['quantizer', 'variable']) for (const codec of ['avc1.640033', 'avc1.640028', 'avc1.4d0028']) for (const hw of ['prefer-hardware', 'no-preference']) {
    const c = { codec, width: W, height: H, bitrate, framerate: fps, hardwareAcceleration: hw, bitrateMode: mode, avc: { format: 'avc' } }
    try { if ((await VideoEncoder.isConfigSupported(c)).supported) return { config: c, qp: mode === 'quantizer' ? qp : null } } catch {}
  }
  return null
}
// mp4 头里的创建 / 修改时间改成项目创建时间：同一份工程两次导出逐字节一致
function fixMp4Times(u8, iso) {
  const secs = Math.floor(Date.parse(iso) / 1000) + 2082844800, dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength)
  const walk = (start, end) => {
    for (let p = start; p + 8 <= end;) {
      const size = dv.getUint32(p), type = String.fromCharCode(u8[p + 4], u8[p + 5], u8[p + 6], u8[p + 7])
      if (size < 8 || p + size > end) return
      if (['moov', 'trak', 'mdia'].includes(type)) walk(p + 8, p + size)
      if (['mvhd', 'tkhd', 'mdhd'].includes(type) && u8[p + 8] === 0) { dv.setUint32(p + 12, secs); dv.setUint32(p + 16, secs) }
      p += size
    }
  }
  walk(0, u8.length)
  return u8
}
async function sha256Hex(u8) { const d = await crypto.subtle.digest('SHA-256', u8); return [...new Uint8Array(d)].map((x) => x.toString(16).padStart(2, '0')).join('') }
function b64(u8) { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s) }

let polling = false
async function poll() {
  // 不要求面板正看着某个项目：同一项目目录里任何视频项目的任务都领，领到别的项目就先切过去显示它（2026-10-06）
  if (busy || polling || !ctx.cwd) return
  polling = true
  try {
    const r = await state('claim', view ? { id: view.project.id } : {})
    if (r.job) {
      if (r.project?.id && r.project.id !== view?.project?.id) await refresh(r.project.id)
      await runJob(r.job, r.project)
    }
  } catch (e) { if (e?.code !== 'unverified') setStatus(errText(e), true) }   // 项目还没被确认时空着就是正常，不刷错误
  finally { polling = false }
}

// ── 看片（video_still）：把指定时刻画成一张联系表 JPEG 交给插件，AI 读图。动效帧直接画；实拍帧从 480p 代理里取
async function grabClipFrame(ctx2, s, srcT, W, H) {
  const c = clipEntry(s.asset); ensureClip(s.asset)
  for (let k = 0; k < 60 && !['ready', 'failed'].includes(c.state); k++) await sleep(250)
  if (c.state !== 'ready') return false
  c.thumbBusy = true
  const v = el('video', { playsinline: '', preload: 'auto', muted: '', style: 'position:fixed;left:-9999px;width:2px;height:2px;opacity:0' }); v.muted = true; document.body.append(v)
  try {
    v.src = c.url
    await new Promise((res, rej) => { v.onloadeddata = res; v.onerror = rej; setTimeout(rej, 6000) })
    v.currentTime = Math.max(0, srcT)
    await new Promise((res, rej) => { v.onseeked = res; setTimeout(rej, 4000) })
    const r = Math.min(W / v.videoWidth, H / v.videoHeight), w = v.videoWidth * r, h = v.videoHeight * r
    ctx2.fillStyle = '#000'; ctx2.fillRect(0, 0, W, H); ctx2.drawImage(v, (W - w) / 2, (H - h) / 2, w, h)
    return true
  } catch { return false } finally { c.thumbBusy = false; v.removeAttribute('src'); v.load(); v.remove() }
}
async function runStill(job, project) {
  const prep = VS.prepare(project, { measureAt, assets }), tl = prep.tl, times = job.times ?? []
  const { w: FW, h: FH } = project.format, tw = FW >= FH ? 480 : 300, th = Math.round((tw * FH) / FW), lab = 30
  const cols = Math.min(times.length >= 9 ? 4 : 3, times.length), rows = Math.ceil(times.length / cols)
  const sheet = new OffscreenCanvas(cols * tw + (cols + 1) * 8, rows * (th + lab) + (rows + 1) * 8), g = sheet.getContext('2d')
  g.fillStyle = '#16181d'; g.fillRect(0, 0, sheet.width, sheet.height)
  const tile = new OffscreenCanvas(tw, th), tc = tile.getContext('2d', { alpha: false })
  const marks = job.marks ? VS.markerTimes(project, tl) : []
  await loadLogo(project)
  await preloadOverlays(project)   // 叠加层也画进联系表：AI 要看的是成片的样子
  for (let k = 0; k < times.length; k++) {
    const tt = times[k], sc = sceneAtT(tl, tt), s = sc && project.scenes[tl.scenes.indexOf(sc)]
    let ok = true
    if (s && isClip(s)) ok = await grabClipFrame(tc, s, s.in + (tt - sc.start) * (s.speed ?? 1), tw, th)
    else VS.drawFrame(tc, FW, FH, VS.frameOps(prep, tt), drawEnv, tw / FW)
    if (ok) drawOverlaysAt(tc, project, tl, tt, tw / FW)
    if (!ok) { tc.fillStyle = '#2a2d34'; tc.fillRect(0, 0, tw, th); tc.fillStyle = '#c9ced6'; tc.font = '600 15px -apple-system,"PingFang SC",sans-serif'; tc.textAlign = 'center'; tc.fillText(t('stillNoClip'), tw / 2, th / 2); tc.textAlign = 'left' }
    const x = 8 + (k % cols) * (tw + 8), y = 8 + Math.floor(k / cols) * (th + lab + 8)
    g.drawImage(tile, x, y)
    const m = marks.find((mm) => mm.t != null && Math.abs(mm.t - tt) < 0.002)
    if (m?.box) { g.strokeStyle = '#ff3b6b'; g.lineWidth = 3; g.strokeRect(x + m.box[0] * tw, y + m.box[1] * th, m.box[2] * tw, m.box[3] * th) }
    g.fillStyle = '#e8ebf0'; g.font = '600 13px -apple-system,"PingFang SC",sans-serif'
    g.fillText(`${tt.toFixed(2)}s · ${s?.id ?? ''}${m ? ' · ' + m.id + ' ' + m.note : ''}`.slice(0, 64), x + 2, y + th + 19)
    progressStill = (k + 1) / times.length
  }
  const blob = await sheet.convertToBlob({ type: 'image/jpeg', quality: 0.86 })
  const data = b64(new Uint8Array(await blob.arrayBuffer()))
  await state('still_done', { id: project.id, jobId: job.jobId, name: `${job.jobId.replace(/[^\w-]/g, '')}.jpg`, data }, 60000)
}
let progressStill = 0

async function runJob(job, project) {
  if (job.kind === 'still') {
    setBusy(true, 'busyStill'); progressStill = 0
    const hb = setInterval(() => { state('heartbeat', { jobId: job.jobId, progress: progressStill }).catch(() => {}) }, 2000)
    try { await runStill(job, project) }
    catch (e) { await state('fail', { jobId: job.jobId, message: e?.message ?? 'still failed' }).catch(() => {}) }
    finally { clearInterval(hb); setBusy(false, 'busyStill') }
    return
  }
  setBusy(true, 'busyRender'); renderProg = { pct: 0, text: t('queued') }; renderActs()
  let progress = 0
  const hb = setInterval(() => { state('heartbeat', { jobId: job.jobId, progress }).catch(() => {}) }, 2000)
  try {
    if (typeof VideoEncoder === 'undefined') throw Object.assign(Error('encoder'), { code: 'encoder' })
    await loadLogo(project)
    await preloadOverlays(project)
    const scale = job.quality === 'draft' ? 0.5 : 1, fps = project.format.fps
    const W = even(project.format.w * scale), H = even(project.format.h * scale)
    const prep = VS.prepare(project, { measureAt, assets }), total = prep.tl.frames
    // 局部渲染（AI 的 range）：只出 [f0, f1) 这些帧，时间戳从 0 起，无配乐
    const f0 = job.range ? Math.max(0, Math.floor(job.range[0] * fps)) : 0, f1 = job.range ? Math.min(total, Math.max(f0 + 1, Math.ceil(job.range[1] * fps))) : total
    const picked = await pickEncoder(W, H, fps, job.quality)
    if (!picked) throw Object.assign(Error('encoder'), { code: 'encoder' })
    const cfg = picked.config
    const canvas = new OffscreenCanvas(W, H), cctx = canvas.getContext('2d', { alpha: false })
    const small = new OffscreenCanvas(64, 36), sctx = small.getContext('2d', { willReadFrequently: true })
    const qc = VS.createQC(project)
    // 配乐：先解码好再开封装器（音轨要在一开始声明）
    let music = null
    if (project.music?.file && !job.range && typeof AudioEncoder !== 'undefined') {
      const buf = await loadAudio(project)
      const ok = (await AudioEncoder.isConfigSupported({ codec: 'mp4a.40.2', sampleRate: buf.sampleRate, numberOfChannels: 2, bitrate: 192000 }).catch(() => ({}))).supported
      music = ok ? mixMusic(buf, project.music, total / fps, await measureAacDelay(buf.sampleRate)) : null
    }
    const muxer = new Mp4Muxer.Muxer({ target: new Mp4Muxer.ArrayBufferTarget(), video: { codec: 'avc', width: W, height: H, frameRate: fps }, ...(music ? { audio: { codec: 'aac', sampleRate: music.sr, numberOfChannels: 2 } } : {}), fastStart: 'in-memory', firstTimestampBehavior: 'offset' })
    let encErr = null
    const enc = new VideoEncoder({ output: (c, m) => muxer.addVideoChunk(c, m), error: (e) => { encErr = e } })
    enc.configure(cfg)
    const qLabel = job.quality === 'draft' ? t('draftQ') : t('finalQ')
    for (let i = f0; i < f1; i++) {
      if (encErr) throw encErr
      const fr = VS.frameOps(prep, i / fps, { draft: job.quality === 'draft' }), j = i - f0
      VS.drawFrame(cctx, project.format.w, project.format.h, fr, drawEnv, W / project.format.w)
      if (project.tracks?.length || project.events?.length) drawOverlaysAt(cctx, project, prep.tl, i / fps, W / project.format.w)   // 叠加层画进每一帧（片库透明视频在这条路上是预览画质，成片走合成导出）
      const vf = new VideoFrame(canvas, { timestamp: Math.round((j * 1e6) / fps), duration: Math.round(1e6 / fps) })
      enc.encode(vf, picked.qp == null ? { keyFrame: j % (fps * 2) === 0 } : { keyFrame: j % (fps * 2) === 0, avc: { quantizer: picked.qp } }); vf.close()
      sctx.drawImage(canvas, 0, 0, 64, 36)
      qc.frame(i, fr.texts, VS.lumaGrid(sctx.getImageData(0, 0, 64, 36)))
      if (enc.encodeQueueSize > 6) await new Promise((r) => enc.addEventListener('dequeue', r, { once: true }))
      if (j % 10 === 0) {
        progress = j / (f1 - f0)
        renderProg = { pct: Math.round(progress * 100), text: t('rendering', { p: Math.round(progress * 100), q: qLabel }) }; renderActs()
        await new Promise((r) => setTimeout(r, 0))
      }
    }
    await enc.flush(); enc.close()
    if (music) {
      setStatus(t('mixing'))
      let aerr = null
      const ae = new AudioEncoder({ output: (c, m2) => muxer.addAudioChunk(c, m2), error: (e) => { aerr = e } })
      ae.configure({ codec: 'mp4a.40.2', sampleRate: music.sr, numberOfChannels: 2, bitrate: 192000 })
      for (let i = 0; i < music.L.length; i += 1024) {
        const n2 = Math.min(1024, music.L.length - i), pl = new Float32Array(n2 * 2)
        pl.set(music.L.subarray(i, i + n2), 0); pl.set(music.R.subarray(i, i + n2), n2)
        const ad = new AudioData({ format: 'f32-planar', sampleRate: music.sr, numberOfFrames: n2, numberOfChannels: 2, timestamp: Math.round(i * 1e6 / music.sr), data: pl })
        ae.encode(ad); ad.close()
        if (aerr) throw aerr
      }
      await ae.flush(); ae.close()
    }
    muxer.finalize()
    setStatus(t('writing'))
    const bytes = fixMp4Times(new Uint8Array(muxer.target.buffer), project.createdAt)
    const digest = await sha256Hex(bytes)
    const n = (project.renders?.length ?? 0) + 1
    const name = `${project.id}-${job.quality}-${n}-${project.format.aspect.replace(':', 'x')}${job.range ? `-${job.range[0]}s-${job.range[1]}s` : ''}.mp4`
    const CH = 2 * 1024 * 1024, chunks = Math.ceil(bytes.length / CH)
    let last
    for (let k = 0; k < chunks; k++) last = await state('chunk', { id: project.id, jobId: job.jobId, name, index: k, total: chunks, data: b64(bytes.subarray(k * CH, (k + 1) * CH)), ...(k === chunks - 1 ? { sha256: digest } : {}) }, 120000)
    const qcRes = qc.finish(f1 - 1)
    if (music) {
      const L = music.loudness, warn = L.peak > -1 || (Math.abs(L.integrated - -14) > 1 && project.music.gain == null)
      qcRes.issues.push({ id: 'Q-loudness', level: warn ? 'warn' : 'info', frame: 0, time: 0, msg: `配乐响度 ${L.integrated} LUFS、峰值 ${L.peak} dBFS（增益 ${music.gain} dB）`, source: '响度：−14 LUFS、峰值 ≤ −1 dBFS', en: { msg: `Music loudness ${L.integrated} LUFS, peak ${L.peak} dBFS (gain ${music.gain} dB)`, source: 'Loudness: −14 LUFS, peak ≤ −1 dBFS' } })
    }
    await state('finish', { id: project.id, jobId: job.jobId, quality: job.quality, file: last.path, bytes: bytes.length, qc: qcRes })
    const e = qcRes.issues.filter((x) => x.level === 'error').length, w = qcRes.issues.filter((x) => x.level === 'warn').length
    setStatus(t('done', { f: last.path.split('/').pop() }) + ' · ' + (e || w ? t('qcIssues', { e, w }) : t('qcClean')))
    try { await rpc('eas/canvas.call', { tool: 'canvas_open_file', args: { path: last.path } }) } catch {}
  } catch (e) {
    await state('fail', { jobId: job.jobId, message: e.message }).catch(() => {})
    setStatus(t('failed', { m: errText(e) }), true)
  } finally {
    clearInterval(hb); setBusy(false); renderProg = null; renderActs()
    await refresh()
  }
}

// ── 脚本视图（P-B）：简报 + 场景卡 + 托盘（素材 / 参考）。它是同一个项目的另一张视图，不是新阶段 ──
let viewMode = 'cut', trayOpen = false, refsData = { refs: [], skipped: [] }, refSure = null
const ROLES = [
  { k: 'roleUse', text: '直接用这段', only: ['asset'] }, // i18n-allow: 发给 AI 的原文
  { k: 'rolePace', text: '参考节奏' }, // i18n-allow: 发给 AI 的原文
  { k: 'roleStyle', text: '参考画面风格' }, // i18n-allow: 发给 AI 的原文
  { k: 'roleStruct', text: '参考剪辑结构' }, // i18n-allow: 发给 AI 的原文
  { k: 'roleMusic', text: '参考配乐', only: ['asset'] } // i18n-allow: 发给 AI 的原文
]
async function loadScriptData() {
  await loadLib()
  try { refsData = await state('ref_list') } catch { refsData = { refs: [], skipped: [] } }
}
async function setViewMode(m) {
  if (m === viewMode) return
  viewMode = m; trayOpen = false; closePop()
  if (m === 'script') { playing = false; stopAudio(); await loadScriptData() }
  renderAll()
}
// 往输入框放一枚「@引用」chip。文字是发给 AI 的原文：谁（名字 + 取用方式）+ 怎么参考
async function sendChip(text, label) {
  try { await rpc('ui/message', { role: 'user', content: [{ type: 'text', text }], _meta: { eas: { label } } }); setStatus(t('chipSent', { x: label })) }
  catch (e) { setStatus(e.message || errText(e), true) }
}
function openRoleMenu(anchor, kind, who) {
  const roles = ROLES.filter((r) => !r.only || r.only.includes(kind))
  openPop(anchor, [{ sub: t('atMenuT') }, ...roles.map((r) => ({ label: t(r.k), icon: 'at', onClick: () => sendChip(`@${who.name}（${who.ref}）· ${r.text}`, `@${who.name} · ${t(r.k)}`) }))])   // i18n-allow: 发给 AI 的原文
}
const atBtn = (kind, who) => el('button', { class: 'ghost', 'data-pop': '1', title: t('atT'), 'aria-label': t('atT'), on: { click: (ev) => { ev.stopPropagation(); openRoleMenu(ev.currentTarget, kind, who) } } }, [icon('at'), t('atT')])
const fmtLen = (sec) => { const m = Math.floor(sec / 60); return m ? `${m}:${String(Math.round(sec - m * 60)).padStart(2, '0')}` : `${Math.round(sec)}s` }

function briefCard(p) {
  const b = p.brief, setB = (key, val) => patch([{ op: 'set', path: 'brief.' + key, value: val }])
  const field = (key, label, big) => {
    const inp = el(big ? 'textarea' : 'input', big ? { rows: '2' } : { type: 'text' })
    inp.value = b[key] ?? ''; inp.setAttribute('aria-label', label)
    inp.addEventListener('change', () => { const val = inp.value.trim(); if (key === 'message' && !val) { inp.value = b.message; return } if ((val || null) !== (b[key] ?? null)) setB(key, val || (key === 'message' ? b.message : null)) })
    return el('label', { class: big ? 'wide' : '' }, [label, inp])
  }
  const goals = [15, 30, 60].map((n) => el('button', { class: 'chipb' + (b.duration === n ? ' on' : ''), 'aria-pressed': String(b.duration === n), on: { click: () => b.duration !== n && setB('duration', n) }, text: n + 's' }))
  return el('div', { class: 'brief' }, [el('div', { class: 'subh' }, [el('div', { class: 'eyebrow', text: t('briefT') }), el('span', { style: 'display:flex;gap:4px;align-items:center', title: t('briefDur') }, goals)]),
    el('div', { class: 'fields' }, [field('message', t('briefMsg'), true), field('audience', t('briefAud')), field('platform', t('briefPlat'))])])
}
// 场景自带参考（D4）：小标签 = 这场挂的参考包（点 ✕ 摘掉；包被删了显示「已删除」仍可摘）；「+ 参考」从参考库里挑还没挂的
function sceneRefsRow(s) {
  const have = s.refs ?? [], byId = new Map(refsData.refs.map((r) => [r.id, r]))
  const kids = have.map((rid) => { const r = byId.get(rid); return el('span', { class: 'rchip' + (r ? '' : ' gone'), title: r ? r.title : rid }, [el('span', { text: r ? r.title : `${rid} · ${t('refGone')}` }), el('button', { class: 'ghost icon', 'aria-label': t('refDetach'), title: t('refDetach'), on: { click: (ev) => { ev.stopPropagation(); patch([{ op: 'unref', id: s.id, ref: rid }]).then(() => renderScript()) } } }, [icon('x')])]) })
  const left = refsData.refs.filter((r) => !have.includes(r.id))
  if (have.length < 4 && left.length) kids.push(el('button', { class: 'ghost', 'data-pop': '1', title: t('refAttach'), on: { click: (ev) => { ev.stopPropagation(); openPop(ev.currentTarget, [{ sub: t('refPick') }, ...left.slice(0, 12).map((r) => ({ label: r.title.slice(0, 32), onClick: () => patch([{ op: 'ref', id: s.id, ref: r.id }]).then(() => renderScript()) }))]) } } }, [icon('plus'), t('refAttach')]))
  return kids.length ? el('div', { class: 'srefs' }, kids) : null
}
function sceneCard(p, s, i, tl) {
  const clip = isClip(s), dur = (tl.end - tl.start).toFixed(1), id = s.id
  const label = clip ? assetName(s.asset) : (s.text?.title ?? s.text?.number ?? (s.text?.body ?? [])[0] ?? s.intent ?? '')
  const lvl = view.issues.some((x) => x.scene === id && x.level === 'error') ? 'err' : view.issues.some((x) => x.scene === id && x.level === 'warn') ? 'warn' : ''
  const open = () => { sel = i; selOn = true; topic = null; viewMode = 'cut'; renderAll(); selectScene(i) }
  const body = [el('div', { class: 'head' }, [el('span', { class: 'chip', text: clip ? t('kindClip') : t('kindMotion') })]), el('h5', { text: String(label || '—') })]
  if (!clip && s.intent && s.intent !== label) body.push(el('p', { text: s.intent }))
  if (!clip && (s.text?.sub || (s.text?.body ?? []).length > 1)) body.push(el('p', { class: 'dim', text: s.text.sub ?? (s.text.body ?? []).slice(1).join(' / ') }))
  const ops = [el('button', { class: 'ghost', on: { click: (ev) => { ev.stopPropagation(); open() } }, text: t('scOpen') })]
  if (!clip) ops.push(el('button', { class: 'ghost', on: { click: (ev) => { ev.stopPropagation(); redo(s) } }, text: t('scRedo') }))
  ops.push(atBtn('scene', { name: `${i + 1}. ${String(label || id).slice(0, 20)}`, ref: `场景 ${id}` })) // i18n-allow: 发给 AI 的原文
  body.push(sceneRefsRow(s))
  body.push(el('div', { class: 'meta' }, ops))
  const scAsset = clip ? lib.assets.find((x) => x.id === s.asset) : null, scCover = scAsset ? coverBtn(scAsset, null) : null
  if (scCover) scCover.classList.add('md')
  return el('div', { class: 'scard' + (selOn && i === sel ? ' on' : '') + (lvl ? ' ' + lvl : ''), tabindex: '0', on: { click: open, keydown: (e) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); open() } } } },
    [el('span', { class: 'no', text: String(i + 1).padStart(2, '0') }), scCover ? el('div', { class: 'scbody' }, [scCover, el('div', { style: 'min-width:0;flex:1' }, body)]) : el('div', { style: 'min-width:0' }, body), el('span', { class: 'dur', text: dur + 's' })])
}
function assetRow(a) {
  const name = baseName(a.file), cv = coverBtn(a, null)
  cv.classList.add('sm')
  return el('div', { class: 'arow' }, [el('div', { class: 'arow-i' }, [cv, el('div', { style: 'min-width:0' }, [el('b', { title: a.file, text: name }), el('div', { class: 'sub2', text: assetMeta(a) })])]),
    el('div', { class: 'ops' }, [el('button', { class: 'ghost', title: t('addToVideo'), on: { click: () => addToVideo(a).then(() => { viewMode = 'cut'; renderAll() }) }, text: t('addToVideo') }), atBtn('asset', { name, ref: `片库 ${a.id}` })])])   // i18n-allow: 发给 AI 的原文
}
function refCard(r) {
  const sure = refSure === r.id
  const src = [t('refFrom'), r.source?.name || '—', r.author].filter(Boolean).join(' · ')
  const srcEl = el('div', { class: 'src' }, [src])
  if (r.source?.url) srcEl.append(' · ', el('a', { href: r.source.url, target: '_blank', rel: 'noopener noreferrer', text: t('refOrig') }))   // 链接已在后端校验成 http(s)
  return el('div', { class: 'rcard' }, [el('h5', {}, [el('span', { text: r.title }), atBtn('ref', { name: r.title, ref: `video_reference get ${JSON.stringify(r.id)}` })]),
    r.excerpt ? el('p', { text: r.excerpt }) : null,
    r.tags?.length ? el('div', { class: 'tags' }, r.tags.map((x) => el('span', { class: 'chipb', text: x }))) : null,
    srcEl, el('div', { class: 'third', text: t('refThird') }),
    el('div', { class: 'ops' }, [el('button', { class: 'ghost', on: { click: async () => { if (!sure) { refSure = r.id; renderScript(); setTimeout(() => { if (refSure === r.id) { refSure = null; if (viewMode === 'script') renderScript() } }, 4000); return } refSure = null
      try { await grant('ref_remove', { id: r.id }); await loadScriptData(); renderScript(); setStatus(t('refRemoved', { x: r.title })) } catch (e) { setStatus(errText(e), true) } } }, text: sure ? t('refRemoveSure') : t('refRemove') })])])   // 引用文字走 textContent：第三方内容不当 HTML
}
function trayPanel() {
  const found = (lib.discovered ?? []).filter((v) => !v.registered)
  const drop = host.drop ? el('div', { class: 'dropz' }, [icon('upload'), el('b', { style: 'font-size:13px;color:var(--t1)', text: t('dropT') }), el('small', { text: t('dropS') })])
    : el('div', { class: 'dropz' }, [el('small', { text: t('dropNone') }), el('button', { on: { click: async () => { await loadScriptData(); renderScript() } }, text: t('rescan') })])
  const assets = lib.assets.length ? sortedAssets().map(assetRow) : [el('span', { class: 'hint', text: t('trayAssetsEmpty') })]
  const foundRows = found.length ? [el('span', { class: 'hint', text: t('foundN', { n: found.length }) }), ...found.slice(0, 8).map((f) => el('div', { class: 'arow' }, [el('div', { style: 'min-width:0' }, [el('b', { title: f.path, text: baseName(f.path) })]), el('button', { class: 'ghost', on: { click: async () => { try { await state('asset_add', { path: f.path }); await loadScriptData(); renderScript() } catch (e) { setStatus(errText(e), true) } } }, text: t('register') })]))] : []
  const refs = refsData.refs.length ? refsData.refs.map(refCard) : [el('span', { class: 'hint', text: t('refsEmpty') })]
  const sk = refsData.skipped.length ? [el('span', { class: 'hint', title: refsData.skipped.map((s) => `${s.file}：${s.reason}`).join('\n'), text: t('refSkipped', { n: refsData.skipped.length }) })] : []
  return el('aside', { class: 'tray' }, [el('button', { class: 'ghost backbtn', on: { click: () => { trayOpen = false; renderScript() } } }, [icon('left'), t('trayBack')]), drop,
    el('div', { class: 'grp' }, [el('div', { class: 'subh' }, [el('div', { class: 'eyebrow', text: `${t('trayT')} · ${lib.assets.length}` }), assetSortSelect(() => renderScript()), el('button', { class: 'ghost', style: 'height:24px;min-height:24px', on: { click: async () => { await loadScriptData(); renderScript() } }, text: t('rescan') })]), ...assets, ...foundRows]),
    el('div', { class: 'grp' }, [el('div', { class: 'subh' }, [el('div', { class: 'eyebrow' }, [icon('spark'), `${t('refsT')} · ${refsData.refs.length}`])]), ...refs, ...sk])])
}
const SCRIPT_ASKS = [
  { k: 'askScript', text: '请帮我起草 / 补全视频 {id} 的脚本：按简报（一句话、受众、平台、时长）排出每一场的文案，用 video_patch 写入；先看看 video_reference list 里有没有用户挂的参考。' }, // i18n-allow: 发给 AI 的原文
  { k: 'askRefine', text: '请把视频 {id} 压缩到 30 秒左右：保留最关键的几场，删掉重复的，用 video_patch 改。' }, // i18n-allow: 发给 AI 的原文
  { k: 'askAudience', text: '请换一个受众重写视频 {id} 的文案，先问我想面向谁，再用 video_patch 改。' } // i18n-allow: 发给 AI 的原文
]
function renderScript() {
  const box = $('#script'); if (!view) return
  const p = view.project, prep = getPrep(p), total = prep.tl.total ?? 0
  const list = p.scenes.length ? p.scenes.map((s, i) => sceneCard(p, s, i, prep.tl.scenes[i])) : [el('span', { class: 'hint', text: t('scriptEmpty') })]
  const pills = el('div', { class: 'pills' }, [el('button', { on: { click: () => { trayOpen = true; renderScript() } }, text: `${t('trayT')} · ${lib.assets.length}` }), el('button', { on: { click: () => { trayOpen = true; renderScript() } } }, [icon('spark'), `${t('refsT')} · ${refsData.refs.length}`])])
  const asks = el('div', { class: 'grp' }, [el('div', { class: 'eyebrow', text: t('scriptAskH') }), el('div', { class: 'askc' }, SCRIPT_ASKS.map((a) => el('button', { on: { click: () => askAi(a) } }, [icon('spark'), t(a.k)])))])
  box.className = 'scr' + (trayOpen ? ' tray-open' : '')
  const keep = box.querySelector('.scol')?.scrollTop ?? 0
  box.replaceChildren(el('div', { class: 'scol' }, [briefCard(p), el('div', { class: 'subh' }, [el('div', { class: 'eyebrow', style: 'text-transform:none', text: `${t('viewScript')} · ${t('scriptSum', { n: p.scenes.length, d: fmtLen(total) })}` })]), pills, ...list, asks]), trayPanel())
  box.querySelector('.scol').scrollTop = keep
}
// 宿主把外部拖进来的文件复制进项目后发来（只有相对路径）：视频登记进片库，参考包重新扫描
async function onHostDrop(params) {
  const files = (Array.isArray(params?.files) ? params.files : []).filter((f) => typeof f === 'string' && /^video\/(assets|refs)\/[^\\\u0000-\u001f]+$/.test(f) && !f.split('/').some((s) => s === '..' || s === '.'))
  if (params?.cancelled && !files.length) { setStatus(t('dropCancelled')); return }
  let ok = 0, bad = (Array.isArray(params?.results) ? params.results : []).filter((r) => r && r.ok === false).length
  for (const f of files) {
    if (f.startsWith('video/assets/')) { try { await state('asset_add', { path: f }); ok++ } catch { bad++ } } else ok++
  }
  await loadScriptData()
  if (viewMode === 'script' && view) renderScript(); else if (libOpen) renderLibraryView()
  setStatus(bad ? t('dropPart', { ok, bad }) : t('dropDone', { n: ok }), !!bad && !ok)
}

// ── 宿主通知 ───────────────────────────────────────────────
let refreshTimer = 0
window.addEventListener('message', (e) => {
  if (e.source !== parent || e.data?.jsonrpc !== '2.0') return
  const m = e.data, p = pending.get(m.id)
  if (p) { clearTimeout(p.tm); pending.delete(m.id); m.error ? p.reject(Object.assign(Error(m.error.message), { code: 'error' })) : p.resolve(m.result); return }
  if (m.method === 'ui/notifications/host-context-changed') { applyContext(m.params); if (view) renderAll(); else refresh() }
  if (m.method === 'ui/notifications/tool-result' && String(m.params?.name ?? '').startsWith('video_')) {
    const sc = m.params?.result?.structuredContent
    const argId = m.params?.arguments?.id
    const id = sc?.id && /^v_/.test(sc.id) ? sc.id : typeof argId === 'string' && /^v_/.test(argId) ? argId : undefined
    clearTimeout(refreshTimer); refreshTimer = setTimeout(() => { refresh(['video_project_new', 'video_open', 'video_progress'].includes(m.params.name) ? id : undefined).then(() => { if (m.params.name === 'video_render') poll() }) }, 120)
  }
  if (m.method === 'eas/drop') onHostDrop(m.params)
  if (m.method === 'ui/resource-teardown') { playing = false; busyWhys.length = 0; busy = false }
})

;(async () => {
  try {
    const r = await rpc('ui/initialize', { appInfo: { name: 'video-studio', version: '0.4.0' }, appCapabilities: {}, protocolVersion: '2026-01-26' })
    applyContext(r?.hostContext)
    applyCaps(r)
    if (!r?.hostContext?.locale) lang = (navigator.language || 'zh').toLowerCase().startsWith('zh') ? 'zh' : 'en'
    parent.postMessage({ jsonrpc: '2.0', method: 'ui/notifications/initialized' }, '*')
    await document.fonts.ready
    renderEmpty('none'); $('#empty').firstChild.after(el('p', { class: 'dim', text: t('loading') }))
    await refresh()
    // 看不见（窗口最小化、在别的画板空间）时也领，只是放慢：原先完全停，AI 发起的渲染就一直排队
    let lastPoll = 0
    setInterval(() => { if (Date.now() - lastPoll >= (document.hidden ? 6000 : 1500)) { lastPoll = Date.now(); poll() } }, 1500)
    setInterval(() => { if (!document.hidden && progressItems.length) renderAi() }, 5000)
    requestAnimationFrame(loop)
    window.__vs = { get waves() { return waves }, homeWith(l, pj) { lib = l; if (pj) projects = pj; libOpen = false; renderEmpty('none') }, srcTimeOf(sid) { const pl = players.find((x) => x.sceneId === sid); return pl ? pl.el.currentTime : null }, rateOf(sid) { const pl = players.find((x) => x.sceneId === sid); return pl ? pl.el.playbackRate : null }, gainOf(sid) { const pl = players.find((x) => x.sceneId === sid); return pl?.gain ? pl.gain.gain.value : null }, get multi() { return [...multi] }, get thumbs() { return thumbCache }, zoomTo, get fitPps() { return fitPps() }, get reordering() { return !!rdrag?.on }, get trimming() { return !!trimDrag?.on }, get ovDragging() { return !!ovbDrag?.on }, get pps() { return pps }, get zoom() { return cutZoom }, get scrubbing() { return !!scrubDrag?.on }, get playing() { return playing }, get snap() { return snapOn }, onHostDrop, setViewMode, get viewMode() { return viewMode }, get refs() { return refsData }, refresh, poll, get view() { return view }, T, get pool() { return clipPool }, get players() { return players }, get sel() { return sel }, get playT() { return playT }, get undo() { return undoStack.length }, seek: seekTo, markT() { const m = VS.markerTimes(view.project, getPrep(view.project).tl)[0]; return m ? m.t : null } }   // 验收探针
  } catch (e) { document.body.textContent = String(e?.message ?? e) }
})()
