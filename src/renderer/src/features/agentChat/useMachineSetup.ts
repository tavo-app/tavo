import { useCallback, useEffect, useState } from 'react'
import { IDLE_SETUP, type SetupAction, type SetupView } from '../../../../shared/cloudMachineSetup.ts'

/** 主进程那份安装状态的镜像：谁打开都看到同一份，关掉弹层照样在跑。 */
export function useMachineSetup(): { view: SetupView; loaded: boolean; act: (a: SetupAction) => void } {
  const [state, setState] = useState<{ view: SetupView; loaded: boolean }>({ view: IDLE_SETUP, loaded: false })
  useEffect(() => {
    let live = true
    const put = (view: SetupView): void => { if (live) setState({ view, loaded: true }) }
    const off = window.api.cloudMachines.onSetupChange(put)
    void window.api.cloudMachines.setupGet().then(put, () => {})
    return () => { live = false; off() }
  }, [])
  const act = useCallback((a: SetupAction): void => {
    void window.api.cloudMachines.setupAct(a).then(view => setState({ view, loaded: true }), () => {})
  }, [])
  return { ...state, act }
}
