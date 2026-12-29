import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'
import { resolve } from 'path'
import { mkdirSync, writeFileSync, copyFileSync } from 'fs'
import type { Plugin } from 'vite'
import { withDevConnectSources } from './src/shared/devCsp.ts'

/** 第三方许可清单（2026-09-29）：记下每个构建里**被打进产物**的 npm 包。
 *
 *  拆正式版 app.asar 核过：`dependencies` 里的包原样进 node_modules、许可文件都在；
 *  但被打进 JS 的（渲染层的 React / xterm.js / zustand…，main/preload 里的开发依赖）许可注释
 *  会被压缩删掉（下面 SAFE_MINIFY 为脱敏特意 `legalComments: 'none'`，不能为此放开），包里就再找不到它们的声明。
 *  这里只记名单（写 out/.third-party/<目标>.json），`scripts/gen-third-party-notices.mjs` 构建后合并出完整清单。 */
function recordBundledPackages(target: string): Plugin {
  return {
    name: 'eas-record-bundled-packages',
    apply: 'build',
    generateBundle(_opts, bundle) {
      const dirs = new Set<string>()
      for (const f of Object.values(bundle)) {
        if (f.type !== 'chunk') continue
        for (const id of Object.keys(f.modules)) {
          const p = id.replace(/\\/g, '/').replace(/^\0/, '').split('?')[0]
          const i = p.lastIndexOf('/node_modules/')
          if (i < 0) continue
          const rest = p.slice(i + '/node_modules/'.length).split('/')
          const name = rest[0].startsWith('@') ? `${rest[0]}/${rest[1]}` : rest[0]
          dirs.add(p.slice(0, i + '/node_modules/'.length) + name)
        }
      }
      const out = resolve(__dirname, 'out/.third-party')
      mkdirSync(out, { recursive: true })
      writeFileSync(resolve(out, `${target}.json`), JSON.stringify([...dirs].sort(), null, 1))
    }
  }
}


/** 开发态才把 HMR 的本机 ws 加回 CSP（见 src/shared/devCsp.ts）。`apply: 'serve'`：正式构建不经过这里。 */
function devCspForHmr(): Plugin {
  return { name: 'eas-dev-csp-hmr', apply: 'serve', transformIndexHtml: (html) => withDevConnectSources(html) }
}

/** Mnemopi 的 Node 加载器需要随主进程携带；@oh-my-pi 继续外置，不经过 Rollup 的 Node 内置模块互操作 */
function copyMnemopiLoader(): Plugin {
  return {
    name: 'eas-copy-mnemopi-loader',
    apply: 'build',
    generateBundle() {
      mkdirSync(resolve(__dirname, 'out/main'), { recursive: true })
      for (const name of ['bunSqliteLoader.mjs', 'nodeSqliteCompat.mjs', 'bunModuleCompat.mjs', 'bunFfiCompat.mjs']) {
        copyFileSync(resolve(__dirname, 'src/main/mnemopi', name), resolve(__dirname, 'out/main', name))
      }
    }
  }
}

const SAFE_MINIFY = {
  minifyWhitespace: true, // ← 去注释靠的是这一项
  minifyIdentifiers: false, // 名字留着，崩溃栈才看得懂
  minifySyntax: false,
  keepNames: true,
  legalComments: 'none' as const
}

export default defineConfig({
  main: {
    plugins: [copyMnemopiLoader(), externalizeDepsPlugin({ exclude: ['@modelcontextprotocol/sdk'] }), recordBundledPackages('main')],
    build: { minify: 'esbuild' },
    esbuild: SAFE_MINIFY,
    // 账号服务的地址与公开 anon key：打正式包时从环境注入，源码与仓库里都不放（读取与校验见 src/main/account/config.ts）。
    // 变量名特意是 EAS_BUILD_* —— 运行时的 EAS_ACCOUNT_* 是验收指向假服务器用的，不能被误打进安装包。
    define: {
      __EAS_BUILT_ACCOUNT_URL__: JSON.stringify(process.env.EAS_BUILD_ACCOUNT_URL ?? ''),
      __EAS_BUILT_ACCOUNT_ANON_KEY__: JSON.stringify(process.env.EAS_BUILD_ACCOUNT_ANON_KEY ?? '')
    }
  },
  preload: {
    plugins: [externalizeDepsPlugin(), recordBundledPackages('preload')],
    esbuild: SAFE_MINIFY,
    // 两份 preload：主窗口是全量 api，island 只有三个方法（权限最小化，见 preload/island.ts）
    build: {
      minify: 'esbuild',
      rollupOptions: {
        input: {
          index: resolve(__dirname, 'src/preload/index.ts'),
          island: resolve(__dirname, 'src/preload/island.ts'),
          deskbar: resolve(__dirname, 'src/preload/deskbar.ts'),
          intro: resolve(__dirname, 'src/preload/intro.ts')
        }
      }
    }
  },
  renderer: {
    plugins: [react(), recordBundledPackages('renderer'), devCspForHmr()],
    // 两个页面入口：主界面 index.html + 灵动岛 island.html。
    // 显式列出后不再走单入口默认值；dev 下两个页面由同一个 dev server 服务，
    // 灵动岛取 ${ELECTRON_RENDERER_URL}/island.html。
    build: {
      // 官方 logo 小图（cliBrands/*.png）不内联成 data URI：灵动岛页面的 CSP 是 default-src 'self'，
      // 不允许 data: 图片，内联了就加载不出来（2026-10-06 实测：naturalWidth 为 0）。
      // 不放宽 CSP，改成让这几张图以文件形式输出，走 'self'。其余资源仍按默认阈值。
      // 小E 语音片段（assets/voices/xiaoe/*.mp3，单个 5–10KB，低于 4KB 阈值的风险也一并避免）同理：内联成 data: 会被 media-src 拦。
      assetsInlineLimit: (file) => (file.includes('/cliBrands/') || file.includes('/voices/xiaoe/') ? false : undefined),
      rollupOptions: {
        input: {
          index: resolve(__dirname, 'src/renderer/index.html'),
          island: resolve(__dirname, 'src/renderer/island.html'),
          deskbar: resolve(__dirname, 'src/renderer/deskbar.html'),
          intro: resolve(__dirname, 'src/renderer/intro.html')
        }
      }
    }
  }
})
