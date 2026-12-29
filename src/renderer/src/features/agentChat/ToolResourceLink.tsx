import { useEffect, useState } from 'react'
import type { ChatResource } from '../../../../shared/agentChat'
import type { PluginInfo } from '../../../../shared/types'
import { useStore } from '../../store'
import { externalResourceUrl, localImageLink, resourcePanel } from './resourceLink'
import { openUrl } from './useLinkify'
import { useT } from '../../i18n.ts'
import { chatRefOf, openPluginForChat } from './pluginPanelEntry'

/** 没传已接插件时的兜底：模块级常量，免得每次渲染都是新数组 */
const NO_PLUGINS: readonly string[] = []

export function ResourceLink({ resource, pluginIds = NO_PLUGINS, leafId }: { resource: ChatResource; pluginIds?: readonly string[]; leafId?: string }): JSX.Element {
  const t = useT()
  const [plugins, setPlugins] = useState<PluginInfo[]>([])
  // 已接插件是数组：effect 依赖用稳定键（内容相同就不重拉 plugins:list）
  const pluginKey = pluginIds.join('\u0000')
  useEffect(() => {
    let active = true
    if (pluginKey && resource.uri.startsWith('ui://')) {
      void window.api.plugins.list().then(p => { if (active) setPlugins(p) }).catch(() => { if (active) setPlugins([]) })
    }
    return () => { active = false }
  }, [pluginKey, resource.uri])
  // 本机图片（CLI 看过、没读进对话的那张）：你点了才交给系统的看图程序；文件不在了或系统打不开，就地写一句
  const [localFailed, setLocalFailed] = useState<string | null>(null)
  if (localFailed) return <span title={resource.name}>{resource.name} · {localFailed}</span>
  if (localImageLink(resource.uri)) {
    const openLocal = (): void => {
      void window.api.chatImages.openViewed(resource.uri)
        .then((r) => { if (!r.ok) setLocalFailed(t(r.reason === 'missing' ? 'chat.resource.gone' : 'chat.resource.unopenable')) })
        .catch(() => setLocalFailed(t('chat.resource.unopenable')))
    }
    return <button type="button" className="ac-resource-link" data-tip={t('chat.resource.openLocalTip')} onClick={openLocal}>{resource.name} ↗</button>
  }
  const url = externalResourceUrl(resource.uri)
  const target = resourcePanel(resource.uri, pluginIds, plugins)
  if (!url && !target) return <span title={resource.uri}>{resource.name} · {t('chat.resource.unopenable')}</span>
  const open = (): void => {
    if (url) { openUrl(url, leafId); return }
    if (!target) return
    const { plugin, panel } = target
    const ref = chatRefOf(leafId)
    if (!ref) { setLocalFailed(t('chat.resource.unopenable')); return }
    void openPluginForChat(ref, plugin.id, panel.id, { reveal: true }).then((k) => {
      if (k === 'canvas' || k === 'canvas-focus') useStore.getState().setMaximizedNode(null)
      if (k === 'none') setLocalFailed(t('chat.resource.unopenable'))
    })
  }
  return <button type="button" className="ac-resource-link" onClick={open}>{resource.name} ↗</button>
}
