// Shared icon mapping for scenario icons (skillLibrary/SkillSceneTab, FrameStart)
// Maps icon id strings (from scenarioTaxonomy.ts) to actual icon components

import {
  SearchIcon,
  GaugeIcon,
  GlobeIcon,
  MessageIcon,
  DesignIcon,
  PaletteIcon,
  PlanIcon,
  SparkleIcon,
  CameraIcon,
  CheckIcon,
  GitBranchIcon,
  BoardIcon,
  PencilIcon,
  ImageIcon,
  FilesIcon,
  ClockIcon,
  CubeIcon,
  FolderOpenIcon,
  GearIcon
} from '../../ui/Icons'
import { CategoryIcon } from './pluginCategoryIcons'
import { SCENARIO_ICON_IDS } from './scenarioIcon.data'

export { SCENARIO_ICON_IDS }

/** `ScenarioPack.icon` / `Scenario.icon` 的字符串 id → 真实图标组件。22 个 id 照抄
 *  shared/scenarioTaxonomy.ts 里实际出现过的全部取值（见本文件对应的任务报告里的 grep 结果）——
 *  不新造图标、不猜映射。'pen' 故意不是 Icons.tsx 的 DesignIcon，是 pluginCategoryIcons 分类
 *  图标里那支钢笔；icon id 叫 'design' 的才对应 Icons.tsx 的 DesignIcon，两者刻意不同。 */
export function ScenarioIcon({ id, size }: { id: string; size: number }): JSX.Element {
  switch (id) {
    case 'search':
      return <SearchIcon size={size} />
    case 'gauge':
      return <GaugeIcon size={size} />
    case 'globe':
      return <GlobeIcon size={size} />
    case 'message':
      return <MessageIcon size={size} />
    case 'design':
      return <DesignIcon size={size} />
    case 'palette':
      return <PaletteIcon size={size} />
    case 'plan':
      return <PlanIcon size={size} />
    case 'sparkle':
      return <SparkleIcon size={size} />
    case 'camera':
      return <CameraIcon size={size} />
    case 'check':
      return <CheckIcon size={size} />
    case 'gitbranch':
      return <GitBranchIcon size={size} />
    case 'board':
      return <BoardIcon size={size} />
    case 'pencil':
      return <PencilIcon size={size} />
    case 'image':
      return <ImageIcon size={size} />
    case 'files':
      return <FilesIcon size={size} />
    case 'clock':
      return <ClockIcon size={size} />
    case 'cube':
      return <CubeIcon size={size} />
    case 'folderOpen':
      return <FolderOpenIcon size={size} />
    case 'gear':
      return <GearIcon size={size} />
    case 'pen':
      return <CategoryIcon id="design" size={size} />
    case 'dev':
      return <CategoryIcon id="dev" size={size} />
    case 'media':
      return <CategoryIcon id="media" size={size} />
    default:
      return <CubeIcon size={size} />
  }
}
