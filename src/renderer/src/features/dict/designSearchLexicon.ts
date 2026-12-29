/** 本地检索词典，不注入提示词；概念描述任务，不绑定任何库的答案。 // i18n-allow: 双语搜索语料 */
export const designSearchConcepts: Record<string, readonly string[]> = {
    voice: ['语音', '配音', '声音', '音频', '音色', 'tts', 'text to speech', 'speech', 'voice', 'voiceover', 'audio'],
    writing: ['长文', '长稿', '草稿', '写作', '审稿', '审阅长稿', 'writing', 'draft', 'long-form', 'long form', 'readable text'],
    knowledge: ['知识', '知识库', '笔记', 'knowledge', 'notes', 'note'],
    docs: ['文档', '说明', 'documentation', 'document', 'docs', 'help center'],
    research: ['研究', '查资料', '知识检索', 'research'],
    evidence: ['引用', '出处', '证据', '核对', '查证', 'cited', 'citation', 'evidence', 'sources'],
    survey: ['问卷', '报名', '反馈表单', 'survey', 'questionnaire', 'questions'],
    form: ['表单', '填写', '填资料', '字段', '资料编辑', 'form', 'fields', 'submission'],
    deploy: ['部署', '构建', '上线', '发布日志', 'deploy', 'deployment', 'builds', 'build deployments'],
    builder: ['生成页面', '生成界面', '生成结果', '提示词', '自然语言', 'prompt', 'ai builder', 'page generation', 'creation entry', 'iterate', 'iterating'],
    schedule: ['预约', '可用时间', '有空', '日程', '会议', '空闲时段', 'booking', 'booked', 'scheduling', 'schedule', 'availability', 'meetings'],
    commerce: ['数字商品', '电子模板', '卖模板', '销售', '商店', '商城', '售卖', 'digital products', 'digital templates', 'commerce', 'store', 'selling'],
    subscription: ['订阅', 'subscription', 'subscriptions'],
    orders: ['订单', 'order', 'orders'],
    accommodation: ['住宿', '住处', '房源', '找房', 'stays', 'place-to-stay', 'place to stay', 'accommodation', 'travel'],
    photos: ['照片', '图片', '大图', 'photo', 'photos', 'imagery'],
    developer: ['开发者', 'developer'],
    resources: ['资源', '云资源', 'resource', 'resources'],
    database: ['数据库', 'database'],
    logs: ['日志', 'log', 'logs'],
    config: ['配置', 'configuration', 'config'],
    enterprise: ['企业', '公司内部', 'enterprise'],
    workflow: ['向导', '多步骤', '分步骤', 'wizard', 'multistep', 'multi-step'],
    cards: ['卡片', 'cards', 'card'],
    rounded: ['圆润', '圆角', 'rounding', 'rounded'],
    account: ['账户', '账号', 'account', 'accounts'],
    ios: ['ios', 'iphone', '苹果手机'],
    android: ['android', '安卓'],
    material: ['material'],
    wechat: ['微信', 'wechat'],
};
/** 过滤愿望/连接词，不把“好看、现代、做个页面”当成特定库的证据。 */
export const designSearchStopWords = new Set(('a an the for to of and or with in on as so i me my we our can could need want make create build help please nice modern beautiful ui interface page design system kit app application product tool workspace console screen clear new one that this it is be from into out way using use not no without avoid ' +
    '做 做个 做一 一个 一种 帮 帮我 我 我要 我想 想 想要 需要 能 可以 要 给 给我 把 用 的 地 得 和 或 与 及 有 里 在 上 到 来 再 然后 里面 不 不要 不是 别 没有 避免 参考 不参考 像 一样 好看 漂亮 现代 简洁 简单 界面 页面 设计 系统 产品 应用 工具 工作台 后台 工作空间 看 查看 清楚 清晰 支持 管理 工作 优先 最好 容易 通过 让 让人 进行 还有 并 也 能够 方便 更 多 很 太').split(/\s+/));
export const designSearchFacets = {
    dark: ['dark', '暗色', '深色'], light: ['light', '亮色', '浅色'],
    mobile: ['mobile', '手机端', '移动端', '手机', 'iphone', 'ios', 'android', '安卓', '苹果手机', '触控'],
    desktop: ['desktop', '桌面端', '桌面'],
} as const;
