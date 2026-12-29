// 风格档案：用户 / 品牌的禁令与偏好，优先级最高（档案 > 类型 > 情绪默认）。
// eas-promo 来自 Eas-Term 宣传片 20 多轮反馈（2026-09-28～29）。每条带 source，违规时原样回给 AI。

export const PROFILES = {
  'eas-promo': {
    id: 'eas-promo',
    name: { zh: 'Eas-Term 宣传片规范', en: 'Eas-Term promo rules' },
    summary: '不发光、不硬切、一镜一动、画面不停住、界面与字 ≤3 色、120 BPM 卡拍、文字安全区左右 10%',
    bans: {
      transitions: ['cut', 'flash', 'iris'],
      holds: ['still'],
      overlays: [],
      effects: ['glow', 'neon', 'lens-flare', 'camera-motion-blur']
    },
    require: {
      holdMotion: true,          // 落定后持续缓推（画面不能停住）
      motionBudget: 1,           // 任一时刻只有一个主导运动
      maxTextColors: 3,          // 界面与字 ≤3 色；纯色彩块氛围层不计
      textNotWithVisual: true    // 文字和演示不同时出现
    },
    safe: { x: 0.1, y: 0.1, portraitSubjectMax: 860 / 1080 },
    rhythm: { bpm: 120, snap: 'beat' },
    easing: { enterOvershoot: [0.08, 0.2], settleShake: true },   // 蓄力 → 急冲 → 冲过头回弹，落定震一下
    sourcesEn: {
      transitions: 'Promo rules: no hard cuts — move the camera through one world (pan / pull back / push in)',
      holds: 'Promo rules: the frame never freezes; keep a slow push after landing',
      effects: 'Promo rules: no glows, shock rings, light sweeps, neon or lens flares; no CameraMotionBlur',
      motionBudget: 'Promo rules: only one dominant motion at any moment',
      maxTextColors: 'Promo rules: ≤3 colors for UI and text; flat color-block atmosphere doesn’t count',
      textNotWithVisual: 'Promo rules: one idea per shot; text and demo never at the same time',
      safe: 'Promo rules: text safe area 192px left/right, 108px top/bottom (10% at 1920×1080)',
      rhythm: 'Promo rules: 120 BPM; cuts and key moves land on the beat'
    },
    sources: {
      transitions: '宣传片规范：不硬切，换镜是相机在同一个世界里平移 / 拉远 / 扎进',
      holds: '宣传片规范 V18c：画面不能停住，落定后也要继续缓慢推近',
      effects: '宣传片规范：不用光晕、冲击环、扫光、霓虹、镜头光晕；别用 CameraMotionBlur（杂色）',
      motionBudget: '宣传片规范 V14：任何时刻只有一个镜头说了算',
      maxTextColors: '宣传片规范：界面与字 ≤3 色，纯色彩块氛围层不计',
      textNotWithVisual: '宣传片规范：每个镜头只讲一件事，文字和演示不同时出现',
      safe: '宣传片规范：文字安全区左右 192px、上下 108px（1920×1080 下各 10%）',
      rhythm: '宣传片规范 V10：120 BPM，切镜与关键动作卡拍'
    }
  }
}
