// 契约清单的**单一来源**：app 的自检与 CI 哨兵读的是同一份。
//
// **这个文件不 import electron。** CI 里用纯 node 跑探测（scripts/probe-cli-contract.mjs）
// 时也要读到同一份定义 —— 定义和探测各写一份的话，两边迟早对不上，
// 而对不上的那天恰恰是你最需要它准的那天（上游刚改完接口）。
// 依赖 home 的那几个路径改成入参，由调用方给（app 给 app.getPath('home')，CI 给 os.homedir()）。
import path from 'node:path'
import type { CliContract } from './cliContract.ts'

/** Claude 的可选能力名：认得 --permission-prompt-tool（session.ts 据此决定拼不拼，见 agentChat/permissionPrompt.ts） */
export const PERMISSION_PROMPT_FEATURE = '--permission-prompt-tool'

/**
 * 两个 CLI 的契约。
 *
 * **只写「功能真的依赖它」的那几样。** 多写一条就多一个假警报来源，
 * 而假警报会让人学会无视整个机制 —— 那比不做还糟。
 */
export function contractsFor(home: string): CliContract[] {
  return [
    {
      id: 'claude',
      bin: 'claude',
      help: [
        // 会话驱动（面 6）靠这三个 flag，任一没了 headless 就起不来
        { name: '--input-format', pattern: /--input-format/ },
        { name: '--output-format', pattern: /--output-format/ },
        { name: '--strict-mcp-config', pattern: /--strict-mcp-config/ },
        // 模型/强度选择器的数据来源（agent.ts 的 probeClaude 解析它们）
        { name: '--model', pattern: /--model/ },
        { name: '--effort', pattern: /--effort/ },
        // 下面这些 adapters/claude.ts 每次起会话都真的拼上去（buildArgs），
        // 缺一样就坏一块功能、而且多半是静默坏。2026-11-17 对 2.1.263 实测全在。
        { name: '--verbose', pattern: /--verbose/ }, // 与 --output-format stream-json 同去同留
        { name: '--mcp-config', pattern: /--mcp-config/ }, // 没有它 agent 拿不到任何 Eas-Term 工具
        { name: '--append-system-prompt', pattern: /--append-system-prompt/ }, // 角色与契约注入
        { name: '--settings', pattern: /--settings/ }, // skill 隐藏名单 + 写守卫，唯一一份
        { name: '--include-hook-events', pattern: /--include-hook-events/ }, // 审批链路靠它
        { name: '--include-partial-messages', pattern: /--include-partial-messages/ }, // 流式增量
        { name: '--resume', pattern: /--resume/ }, // 对话恢复
        { name: '--add-dir', pattern: /--add-dir/ } // 对话附件的目录授权
      ],
      // 可选能力：缺了不算漂移，只决定拼不拼对应参数（旧 CLI 不认识的参数会起不来）。
      // --permission-prompt-tool 是隐藏参数，2.1.332 的 --help 只在 --permission-prompts 的说明里顺带提一次（说明会折行），
      // 所以判据是「--permission-prompts 那段说明里提到了它」，光出现参数名不算（首启 B 期任务 5）
      features: [
        { name: PERMISSION_PROMPT_FEATURE, pattern: /--permission-prompts\b(?:(?!\n {2}-)[\s\S]){0,600}?--permission-prompt-tool\b/ } // 到下一条「两格缩进 + -」的选项行为止
      ],
      configFile: path.join(home, '.claude.json'),
      skillDir: path.join(home, '.claude', 'skills', 'eas-term'),
      // 官方安装器按版本号分文件存，升级只换 ~/.local/bin/claude 这个软链的指向
      versions: { root: path.join(home, '.local', 'share', 'claude', 'versions') }
    },
    {
      id: 'codex',
      bin: 'codex',
      help: [
        { name: 'exec 子命令', pattern: /\bexec\b/ },
        // **以下全在 `codex exec --help` 那一层**，顶层 help 的 Commands 列表里一个都没有。
        // 以前只钉顶层的 exec，等于 adapters/codex.ts 真正依赖的东西一个也没探。
        { name: 'exec resume', pattern: /\bresume\b/, sub: ['exec'] }, // codex exec resume <id>
        { name: 'exec --json', pattern: /--json/, sub: ['exec'] }, // 事件流，解析全靠它
        { name: 'exec --sandbox', pattern: /--sandbox/, sub: ['exec'] }, // 沙箱档位，不许为修恢复删掉
        { name: 'exec --skip-git-repo-check', pattern: /--skip-git-repo-check/, sub: ['exec'] },
        { name: 'exec --disable', pattern: /--disable/, sub: ['exec'] }
      ],
      configFile: path.join(home, '.codex', 'config.toml'),
      ruleFile: path.join(home, '.codex', 'AGENTS.md'),
      // codex 自己的升级器装到这里（brew cask 那份在 Caskroom，不归这里管）；条目是目录
      versions: { root: path.join(home, '.local', 'share', 'codex'), bin: path.join('bin', 'codex') }
    }
  ]
}
