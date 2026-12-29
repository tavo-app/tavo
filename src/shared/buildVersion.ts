// 体验包的版本号（2026-12-21）：打包工具只认标准版本号，所以体验包写成 `0.7.2-trial.20261221`，
// 界面上显示成「试用 0.7.2」。自动更新只比前三段数字（update/updateManifest.ts 的 isNewerVersion），后缀不影响收正式版。

/** 是体验包就返回前三段（`0.7.2`），否则 null */
export function trialBase(version: string): string | null {
  const m = /^(\d+\.\d+\.\d+)-trial(?:[.+]|$)/.exec(version)
  return m ? m[1] : null
}
