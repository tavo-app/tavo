// 操作电脑小条的入口：只画主进程推来的状态，不挂主窗口的 store / 主题。
import ReactDOM from 'react-dom/client'
import { Deskbar } from './Deskbar'
import { t } from './i18n'
import '../island/island.css'
import '../island/drop.css'
import '../src/features/voice/voice.css'
import './deskbar.css'

const syncTitle = (): void => { document.title = t('desktop.bar.title') }
syncTitle()
window.deskbar.onLangChange(syncTitle)
ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(<Deskbar />)
