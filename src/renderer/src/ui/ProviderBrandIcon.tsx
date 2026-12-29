import claudeLogo from './cliBrands/claude.png'
import openaiLogo from './cliBrands/openai.png'
import deepseekLogo from './cliBrands/deepseek.svg'
import kimiLogo from './cliBrands/kimi.svg'
import minimaxLogo from './cliBrands/minimax.svg'
// 下面这批来自 @lobehub/icons-static-svg（MIT）与 Simple Icons（CC0）：来源、取回日期与许可见 cliBrands/README.md
import alibabaLogo from './cliBrands/alibaba.svg'
import antigravityLogo from './cliBrands/antigravity.svg'
import baiducloudLogo from './cliBrands/baiducloud.svg'
import basetenLogo from './cliBrands/baseten.svg'
import cerebrasLogo from './cliBrands/cerebras.svg'
import clineLogo from './cliBrands/cline.svg'
import cloudflareLogo from './cliBrands/cloudflare.svg'
import cursorLogo from './cliBrands/cursor.svg'
import deepinfraLogo from './cliBrands/deepinfra.svg'
import devinLogo from './cliBrands/devin.svg'
import exaLogo from './cliBrands/exa.svg'
import fireworksLogo from './cliBrands/fireworks.svg'
import geminicliLogo from './cliBrands/geminicli.svg'
import githubcopilotLogo from './cliBrands/githubcopilot.svg'
import gitlabLogo from './cliBrands/gitlab.svg'
import gmicloudLogo from './cliBrands/gmicloud.svg'
import grokLogo from './cliBrands/grok.svg'
import huggingfaceLogo from './cliBrands/huggingface.svg'
import kagiLogo from './cliBrands/kagi.svg'
import kilocodeLogo from './cliBrands/kilocode.svg'
import lmstudioLogo from './cliBrands/lmstudio.svg'
import metaLogo from './cliBrands/meta.svg'
import novitaLogo from './cliBrands/novita.svg'
import nvidiaLogo from './cliBrands/nvidia.svg'
import ollamaLogo from './cliBrands/ollama.svg'
import opencodeLogo from './cliBrands/opencode.svg'
import openrouterLogo from './cliBrands/openrouter.svg'
import perplexityLogo from './cliBrands/perplexity.svg'
import qwenLogo from './cliBrands/qwen.svg'
import sakanaLogo from './cliBrands/sakana.svg'
import siliconcloudLogo from './cliBrands/siliconcloud.svg'
import tavilyLogo from './cliBrands/tavily.svg'
import togetherLogo from './cliBrands/together.svg'
import veniceLogo from './cliBrands/venice.svg'
import vercelLogo from './cliBrands/vercel.svg'
import vllmLogo from './cliBrands/vllm.svg'
import xaiLogo from './cliBrands/xai.svg'
import xiaomimimoLogo from './cliBrands/xiaomimimo.svg'
import zaiLogo from './cliBrands/zai.svg'
import zenmuxLogo from './cliBrands/zenmux.svg'
import zhipuLogo from './cliBrands/zhipu.svg'
import { ChipIcon } from './Icons'

interface Brand {
  id: string
  src: string
  /** 单色图标（黑色填充）：深色主题靠 CSS 反相才看得见，见 agentChat.css 的 [data-provider-mono] */
  mono?: boolean
}

const brand = (b: Brand, ...providerIds: string[]): [string, Brand][] => providerIds.map((id) => [id, b])

/** key 是 omp `auth-broker list` 的服务商 id（小写）；同一品牌的订阅 / API / 区域版共用一份资产。
 *  没有真实品牌资产的服务商（LiteLLM、llama.cpp、Synthetic、NanoGPT…）不在这里，界面退回中性芯片图标。 */
const BRANDS: Record<string, Brand> = Object.fromEntries([
  ...brand({ id: 'anthropic', src: claudeLogo }, 'anthropic'),
  ...brand({ id: 'openai', src: openaiLogo }, 'openai', 'openai-codex', 'openai-codex-device'),
  ...brand({ id: 'deepseek', src: deepseekLogo }, 'deepseek'),
  ...brand({ id: 'kimi', src: kimiLogo, mono: true }, 'kimi', 'kimi-code', 'moonshot', 'moonshot-ai'),
  ...brand({ id: 'minimax', src: minimaxLogo }, 'minimax', 'minimax-code', 'minimax-code-cn'),
  ...brand({ id: 'zai', src: zaiLogo, mono: true }, 'zai', 'zai-coding-plan'),
  ...brand({ id: 'zhipu', src: zhipuLogo }, 'zhipu-coding-plan'),
  ...brand({ id: 'openrouter', src: openrouterLogo, mono: true }, 'openrouter'),
  ...brand({ id: 'githubcopilot', src: githubcopilotLogo, mono: true }, 'github-copilot'),
  ...brand({ id: 'cursor', src: cursorLogo, mono: true }, 'cursor'),
  ...brand({ id: 'devin', src: devinLogo }, 'devin'),
  ...brand({ id: 'antigravity', src: antigravityLogo }, 'google-antigravity'),
  ...brand({ id: 'geminicli', src: geminicliLogo }, 'google-gemini-cli'),
  ...brand({ id: 'xai', src: xaiLogo, mono: true }, 'xai'),
  ...brand({ id: 'grok', src: grokLogo, mono: true }, 'xai-oauth'),
  ...brand({ id: 'alibaba', src: alibabaLogo }, 'alibaba-coding-plan'),
  ...brand({ id: 'qwen', src: qwenLogo, mono: true }, 'alibaba-token-plan', 'qwen-portal'),
  ...brand({ id: 'sakana', src: sakanaLogo }, 'sakana'),
  ...brand({ id: 'xiaomimimo', src: xiaomimimoLogo, mono: true }, 'xiaomi', 'xiaomi-token-plan-sgp', 'xiaomi-token-plan-ams', 'xiaomi-token-plan-cn'),
  ...brand({ id: 'fireworks', src: fireworksLogo }, 'firepass', 'fireworks'),
  ...brand({ id: 'cline', src: clineLogo, mono: true }, 'cline-pass'),
  ...brand({ id: 'meta', src: metaLogo }, 'meta'),
  ...brand({ id: 'cerebras', src: cerebrasLogo, mono: true }, 'cerebras'),
  ...brand({ id: 'baseten', src: basetenLogo, mono: true }, 'baseten'),
  ...brand({ id: 'together', src: togetherLogo }, 'together'),
  ...brand({ id: 'nvidia', src: nvidiaLogo }, 'nvidia'),
  ...brand({ id: 'novita', src: novitaLogo }, 'novita'),
  ...brand({ id: 'deepinfra', src: deepinfraLogo }, 'deepinfra'),
  ...brand({ id: 'huggingface', src: huggingfaceLogo }, 'huggingface'),
  ...brand({ id: 'perplexity', src: perplexityLogo }, 'perplexity'),
  ...brand({ id: 'baiducloud', src: baiducloudLogo }, 'qianfan'),
  ...brand({ id: 'venice', src: veniceLogo }, 'venice'),
  ...brand({ id: 'siliconcloud', src: siliconcloudLogo }, 'siliconflow', 'siliconflow-cn'),
  ...brand({ id: 'vercel', src: vercelLogo, mono: true }, 'vercel-ai-gateway'),
  ...brand({ id: 'cloudflare', src: cloudflareLogo }, 'cloudflare-ai-gateway'),
  ...brand({ id: 'kilocode', src: kilocodeLogo, mono: true }, 'kilo'),
  ...brand({ id: 'zenmux', src: zenmuxLogo, mono: true }, 'zenmux'),
  ...brand({ id: 'opencode', src: opencodeLogo, mono: true }, 'opencode-zen', 'opencode-go'),
  ...brand({ id: 'tavily', src: tavilyLogo }, 'tavily'),
  ...brand({ id: 'kagi', src: kagiLogo, mono: true }, 'kagi'),
  ...brand({ id: 'exa', src: exaLogo }, 'exa'),
  ...brand({ id: 'ollama', src: ollamaLogo, mono: true }, 'ollama', 'ollama-cloud'),
  ...brand({ id: 'lmstudio', src: lmstudioLogo, mono: true }, 'lm-studio'),
  ...brand({ id: 'vllm', src: vllmLogo }, 'vllm'),
  ...brand({ id: 'gmicloud', src: gmicloudLogo, mono: true }, 'gmi-cloud'),
  ...brand({ id: 'gitlab', src: gitlabLogo }, 'gitlab-duo', 'gitlab-duo-agent')
])

/** 手机「模型键」要的 Logo 素材（2026-10-28）：电脑界面与手机共用这一张 BRANDS 表，不另抄一份。没有素材 = undefined（手机画中性芯片图标，不拿首字母冒充） */
export function brandAssetOf(providerId: string): { src: string; mono: boolean } | undefined {
  const b = BRANDS[providerId.toLowerCase()]
  return b ? { src: b.src, mono: !!b.mono } : undefined
}

/** ET provider 的真实品牌资产。未知厂商用中性芯片图标，不拿首字母冒充 Logo。 */
export function ProviderBrandIcon({ providerId, size = 18, className }: {
  providerId?: string
  size?: number
  className?: string
}): JSX.Element {
  const brand = providerId ? BRANDS[providerId.toLowerCase()] : undefined
  return (
    <span className={className} data-provider-brand={brand?.id ?? 'unknown'} data-provider-mono={brand?.mono ? 'true' : undefined} aria-hidden="true" style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
      {brand
        ? <img src={brand.src} alt="" draggable={false} width={size} height={size} style={{ display: 'block', objectFit: 'contain' }} />
        : <ChipIcon size={size} />}
    </span>
  )
}
