/**
 * GitHub 远程技能目录 - 静态快照 + 协议判定纯函数
 * 零依赖：不 import 本仓库任何其他模块（除了类型）
 * 不 import i18n，是纯函数文件
 */

export interface RemoteCatalogEntry {
  /** 唯一 id，复用仓库全名当 key */
  repo: string
  /** 展示用的短名（仓库名去掉 owner 前缀） */
  title: string
  /** 能力子域 id，必须恰好等于 scenarioTaxonomy.ts 的 SUBDOMAINS[].id 某一条 */
  subdomainId: string
  /** GitHub star 数 */
  stars: number
  /** SPDX 风格的许可证字符串，或者 null */
  license: string | null
  /** GitHub 仓库主页 URL */
  homepage: string
  /** 安装命令原文 */
  install: string
  /** 抓取快照时间（ISO8601） */
  snapshotAt: string
}

export interface LicenseInfo {
  /** '' | 'unknown' | 'noncommercial' | 'copyleft' */
  cls: '' | 'unknown' | 'noncommercial' | 'copyleft'
  /** 原始许可证字符串或 null */
  label: string | null
}

/**
 * 许可证分类判定纯函数
 * 不含任何展示文案——这是个零依赖纯函数文件，不 import i18n 模块
 * UI 侧（Task 4/5）根据 cls 自己查词典拿对应语言的文案
 */
export function licenseInfo(license: string | null): LicenseInfo {
  if (license === null) {
    return { cls: 'unknown', label: null }
  }
  if (/-NC-/i.test(license)) {
    return { cls: 'noncommercial', label: license }
  }
  if (/^(A?GPL)/.test(license)) {
    return { cls: 'copyleft', label: license }
  }
  return { cls: '', label: license }
}

/** GitHub 远程技能目录静态快照 - 2026-11-05 抓取的 23 条真实数据 */
export const REMOTE_SKILL_CATALOG: RemoteCatalogEntry[] = [
  {
    repo: 'mvanhorn/last30days-skill',
    title: 'last30days-skill',
    subdomainId: 'content.trend',
    stars: 66673,
    license: 'MIT',
    homepage: 'https://github.com/mvanhorn/last30days-skill',
    install: 'npx skills add mvanhorn/last30days-skill',
    snapshotAt: '2026-11-05T09:36:03+00:00',
  },
  {
    repo: 'Imbad0202/academic-research-skills',
    title: 'academic-research-skills',
    subdomainId: 'content.academic',
    stars: 55436,
    license: 'CC-BY-NC-4.0',
    homepage: 'https://github.com/Imbad0202/academic-research-skills',
    install: 'npx skills add Imbad0202/academic-research-skills',
    snapshotAt: '2026-11-05T09:36:03+00:00',
  },
  {
    repo: 'alirezarezvani/claude-skills',
    title: 'claude-skills',
    subdomainId: 'process.investigate',
    stars: 29326,
    license: 'MIT',
    homepage: 'https://github.com/alirezarezvani/claude-skills',
    install: 'npx skills add alirezarezvani/claude-skills',
    snapshotAt: '2026-11-05T09:36:04+00:00',
  },
  {
    repo: 'wanshuiyin/Auto-claude-code-research-in-sleep',
    title: 'ARIS',
    subdomainId: 'content.academic',
    stars: 18688,
    license: 'MIT',
    homepage: 'https://github.com/wanshuiyin/Auto-claude-code-research-in-sleep',
    install: 'npx skills add wanshuiyin/Auto-claude-code-research-in-sleep',
    snapshotAt: '2026-11-05T09:36:06+00:00',
  },
  {
    repo: 'Orchestra-Research/AI-Research-SKILLs',
    title: 'AI-Research-SKILLs',
    subdomainId: 'content.academic',
    stars: 14284,
    license: 'MIT',
    homepage: 'https://github.com/Orchestra-Research/AI-Research-SKILLs',
    install: 'npx skills add Orchestra-Research/AI-Research-SKILLs',
    snapshotAt: '2026-11-05T09:36:06+00:00',
  },
  {
    repo: 'Master-cai/Research-Paper-Writing-Skills',
    title: 'Research-Paper-Writing-Skills',
    subdomainId: 'content.academic',
    stars: 8111,
    license: 'MIT',
    homepage: 'https://github.com/Master-cai/Research-Paper-Writing-Skills',
    install: 'npx skills add Master-cai/Research-Paper-Writing-Skills',
    snapshotAt: '2026-11-05T09:36:08+00:00',
  },
  {
    repo: 'ScrapeCreators/social-media-research-skills',
    title: 'social-media-research-skills',
    subdomainId: 'content.trend',
    stars: 5674,
    license: 'MIT',
    homepage: 'https://github.com/ScrapeCreators/social-media-research-skills',
    install: 'npx skills add ScrapeCreators/social-media-research-skills',
    snapshotAt: '2026-11-05T09:36:08+00:00',
  },
  {
    repo: 'Leonxlnx/unlazy',
    title: 'unlazy',
    subdomainId: 'process.investigate',
    stars: 4305,
    license: 'MIT',
    homepage: 'https://github.com/Leonxlnx/unlazy',
    install: 'npx skills add Leonxlnx/unlazy',
    snapshotAt: '2026-11-05T09:36:08+00:00',
  },
  {
    repo: 'AlphaGBM/skills',
    title: 'skills',
    subdomainId: 'process.investigate',
    stars: 2893,
    license: 'MIT',
    homepage: 'https://github.com/AlphaGBM/skills',
    install: 'npx skills add AlphaGBM/skills',
    snapshotAt: '2026-11-05T09:36:10+00:00',
  },
  {
    repo: 'cookiy-ai/user-research-skill',
    title: 'user-research-skill',
    subdomainId: 'content.insight',
    stars: 1568,
    license: 'MIT',
    homepage: 'https://github.com/cookiy-ai/user-research-skill',
    install: 'npx skills add cookiy-ai/user-research-skill',
    snapshotAt: '2026-11-05T09:36:11+00:00',
  },
  {
    repo: 'huangkiki/dailypaper-skills',
    title: 'dailypaper-skills',
    subdomainId: 'content.academic',
    stars: 1338,
    license: 'Apache-2.0',
    homepage: 'https://github.com/huangkiki/dailypaper-skills',
    install: 'npx skills add huangkiki/dailypaper-skills',
    snapshotAt: '2026-11-05T09:36:11+00:00',
  },
  {
    repo: 'Spark-To-Paper-Skills/paperjury',
    title: 'paperjury',
    subdomainId: 'content.academic',
    stars: 1215,
    license: 'MIT',
    homepage: 'https://github.com/Spark-To-Paper-Skills/paperjury',
    install: 'npx skills add Spark-To-Paper-Skills/paperjury',
    snapshotAt: '2026-11-05T09:36:12+00:00',
  },
  {
    repo: 'emotixco/claude-skills-founder',
    title: 'claude-skills-founder',
    subdomainId: 'process.investigate',
    stars: 781,
    license: 'MIT',
    homepage: 'https://github.com/emotixco/claude-skills-founder',
    install: 'npx skills add emotixco/claude-skills-founder',
    snapshotAt: '2026-11-05T09:36:13+00:00',
  },
  {
    repo: 'lingzhi227/agent-research-skills',
    title: 'agent-research-skills',
    subdomainId: 'content.academic',
    stars: 449,
    license: null,
    homepage: 'https://github.com/lingzhi227/agent-research-skills',
    install: 'npx skills add lingzhi227/agent-research-skills',
    snapshotAt: '2026-11-05T09:36:13+00:00',
  },
  {
    repo: 'Socialpranker/deepdive',
    title: 'deepdive',
    subdomainId: 'process.investigate',
    stars: 372,
    license: 'MIT',
    homepage: 'https://github.com/Socialpranker/deepdive',
    install: 'npx skills add Socialpranker/deepdive',
    snapshotAt: '2026-11-05T09:36:14+00:00',
  },
  {
    repo: 'SeanEllyJames/deep-research-skill',
    title: 'deep-research-skill',
    subdomainId: 'process.investigate',
    stars: 186,
    license: 'MIT',
    homepage: 'https://github.com/SeanEllyJames/deep-research-skill',
    install: 'npx skills add SeanEllyJames/deep-research-skill',
    snapshotAt: '2026-11-05T09:36:16+00:00',
  },
  {
    repo: 'youdotcom-oss/agent-skills',
    title: 'agent-skills',
    subdomainId: 'process.investigate',
    stars: 98,
    license: 'MIT',
    homepage: 'https://github.com/youdotcom-oss/agent-skills',
    install: 'npx skills add youdotcom-oss/agent-skills',
    snapshotAt: '2026-11-05T09:36:20+00:00',
  },
  {
    repo: 'GoatGit/super-survey',
    title: 'super-survey',
    subdomainId: 'process.investigate',
    stars: 91,
    license: 'MIT',
    homepage: 'https://github.com/GoatGit/super-survey',
    install: 'npx skills add GoatGit/super-survey',
    snapshotAt: '2026-11-05T09:36:21+00:00',
  },
  {
    repo: 'didixuxu/didi-skills',
    title: 'didi-skills',
    subdomainId: 'process.investigate',
    stars: 86,
    license: null,
    homepage: 'https://github.com/didixuxu/didi-skills',
    install: 'npx skills add didixuxu/didi-skills',
    snapshotAt: '2026-11-05T09:36:21+00:00',
  },
  {
    repo: 'noahnan-max/private-equity-investment-dd-skill',
    title: 'private-equity-investment-dd-skill',
    subdomainId: 'process.investigate',
    stars: 66,
    license: null,
    homepage: 'https://github.com/noahnan-max/private-equity-investment-dd-skill',
    install: 'npx skills add noahnan-max/private-equity-investment-dd-skill',
    snapshotAt: '2026-11-05T09:36:24+00:00',
  },
  {
    repo: 'UseOSINT/Skills',
    title: 'Skills',
    subdomainId: 'process.investigate',
    stars: 61,
    license: 'MIT',
    homepage: 'https://github.com/UseOSINT/Skills',
    install: 'npx skills add UseOSINT/Skills',
    snapshotAt: '2026-11-05T09:36:25+00:00',
  },
  {
    repo: 'mingaling19/product-deep-research',
    title: 'product-deep-research',
    subdomainId: 'process.investigate',
    stars: 53,
    license: 'GPL-3.0',
    homepage: 'https://github.com/mingaling19/product-deep-research',
    install: 'npx skills add mingaling19/product-deep-research',
    snapshotAt: '2026-11-05T09:36:28+00:00',
  },
  {
    repo: 'ahmedyehya92/saas-platform-teardown-kit',
    title: 'saas-platform-teardown-kit',
    subdomainId: 'process.investigate',
    stars: 20,
    license: 'MIT',
    homepage: 'https://github.com/ahmedyehya92/saas-platform-teardown-kit',
    install: 'npx skills add ahmedyehya92/saas-platform-teardown-kit',
    snapshotAt: '2026-11-05T09:36:31+00:00',
  },
]
