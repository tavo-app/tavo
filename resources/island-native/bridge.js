(() => {
  const listeners = new Map();
  const send = (type, fields = {}) => window.webkit.messageHandlers.island.postMessage({type, ...fields});
  const on = (name, cb) => { if (!listeners.has(name)) listeners.set(name, new Set()); listeners.get(name).add(cb); return () => listeners.get(name)?.delete(cb); };
  Object.defineProperty(window, '__islandReceive', {value: (name, data) => { for (const cb of listeners.get(name) || []) cb(data); }});
  Object.defineProperty(window, 'island', {value: Object.freeze({
    onState: cb => on('state', cb), onEnter: cb => on('enter', cb),
    onLeave: cb => on('leave', cb), onCollapse: cb => on('collapse', cb),
    ready: () => send('ready'), hold: (value, pointerOnIsland) => send('hold', {value, pointerOnIsland: !!pointerOnIsland}),
    reportSize: (w, h) => send('resize', {w, h}), action: action => send('action', {action}),
    // 岛在窗口里占的那块（视口坐标）：窗口固定成最大（2026-11-27），宿主按它决定接不接鼠标；只给宿主，不转给主进程
    reportHit: (x, y, w, h) => send('hit', {x, y, w, h}),
    // 拖文件进岛（2026-12-21）：drop = 主进程的阶段与文件，targets = 可选的对话，voice = 听写，drag = 拖到哪了（宿主直接发）
    onDrop: cb => on('drop', cb), onTargets: cb => on('targets', cb), onVoice: cb => on('voice', cb), onDrag: cb => on('drag', cb),
    drop: op => send('drop', {op}),
    // 接 / 还键盘：只给宿主，不转给主进程
    wantKey: value => send('key', {value: !!value}),
    // 原生宿主自己收拖放；这个键只给 Electron 岛用
    dropFiles: null,
    // 首帧语言由主进程在 ready 时补发 'lang'（面板 ready 之后才显示，不会闪一帧中文）
    lang: 'zh', onLangChange: cb => on('lang', cb)
  })});
})();
