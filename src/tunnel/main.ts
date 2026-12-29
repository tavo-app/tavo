// 隧道服务器的入口。**独立进程，跟 app 无关** —— 部署到公网那台机器上跑。
//
//   node hub.mjs --port 8443 --cert /etc/.../fullchain.pem --key /etc/.../privkey.pem
//   推送密钥（可选）放在 hub.mjs 同目录的 secrets/：apns.json + .p8（目录 700、文件 600），见 config.ts
//
// 证书是给**电脑那条出站连接**用的（它要在 TLS 里发 agentKey）。
// 手机那条走明文 CONNECT，里面套的才是端到端那条 TLS ——
// **这台机器解不开它，也不该能解开**（见 hub.ts 文件头）。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { argReader, limitsFrom, pushFrom } from './config.ts'
import { createHub } from './hub.ts'

// 命令行 `--name value` 优先，其次环境变量 `EAS_TUNNEL_<NAME>`（连字符换下划线：`--per-ip-pending` ↔ `EAS_TUNNEL_PER_IP_PENDING`）
const arg = argReader(process.argv, process.env)

const port = Number(arg('port', '8443'))
const certPath = arg('cert')
const keyPath = arg('key')
if (!certPath || !keyPath) {
  console.error('要 --cert 和 --key（电脑那条出站连接走 TLS，见文件头）')
  process.exit(1)
}

// 限流参数：不传 = 用 hub.ts 里的默认值（来源 64 占位 / 240 每分钟、全服 4000 条流、全服 200 Mbps、每台电脑 48 Mbps）。
// 线上调参不用改代码：--per-ip-pending / --per-ip-per-min / --max-streams / --global-mbps / --agent-mbps，
// 或环境变量 EAS_TUNNEL_PER_IP_PENDING 等。**速率给 0 = 不限速；计数类要 ≥ 1 的整数（0 会把服务锁死）**，
// 不合格的当没给、用默认值并记一行（config.ts 的 limitsFrom）
const limits = limitsFrom(arg, (m) => console.error('限流参数：' + m))

// ── 推送（2026-10-21）─────────────────────────────────────────────────
//   --apns-key <.p8 路径>  --apns-key-id <10 位>  --apns-team <10 位>  [--apns-topic <Bundle ID>]（或环境变量 EAS_TUNNEL_APNS_KEY 等）；
//   一样都没给 → 读 hub.mjs 同目录下的 secrets/apns.json（部署不用改 pm2 进程定义，见 config.ts 文件头）。
// 没配就不开：不发 `caps push`，电脑就不会请求，跟老服务器一模一样。配错了日志说清楚、不开推送、隧道照常。
// 密钥文件只读一次进内存；**日志里只有路径，没有密钥内容**
const secretsDir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'secrets')
const stamp = (m: string): string => `${new Date().toISOString()} ${m}`
const push = pushFrom(arg, secretsDir, { log: (m) => console.log(stamp(m)), error: (m) => console.error(stamp(m)) })

const hub = createHub({
  cert: fs.readFileSync(certPath, 'utf8'),
  key: fs.readFileSync(keyPath, 'utf8'),
  log: (m) => console.log(stamp(m)),
  push,
  limits
})

// ── 证书续期要自己盯 ────────────────────────────────────────────────
// certbot 每 60 天续一次，续完只会 reload nginx —— **这个进程手里还是旧的**。
// 不管的话，续期两个月后电脑突然连不上来，而那时候没人会想到是证书。
//
// **不改 certbot 的定时任务，也不加 deploy-hook**（那是别人的东西，红线）：
// 自己每小时看一眼文件的 mtime，变了就重读。
let certMtime = fs.statSync(certPath).mtimeMs
setInterval(
  () => {
    try {
      const m = fs.statSync(certPath).mtimeMs
      if (m === certMtime) return
      certMtime = m
      hub.setCert(fs.readFileSync(keyPath, 'utf8'), fs.readFileSync(certPath, 'utf8'))
    } catch (e) {
      // 读失败**不换**，继续用手里那张 —— 换成半张证书比用旧的糟得多
      console.error('重读证书失败，继续用手里那张', e)
    }
  },
  60 * 60 * 1000
).unref()

// **绑 0.0.0.0 是有意的** —— 这台机器的全部职责就是被公网连上。
// 跟 app 里那个「绝不绑 0.0.0.0」的规矩不是一回事：那是别人的电脑，这是服务器
hub.server.listen(port, '0.0.0.0', () => {
  console.log(`隧道服务器起在 :${port}`)
})

// 每分钟一行运维指标。**只有数量，没有内容** ——
// 「某某用户昨天在干什么」这个问题不该有能力回答，而这不靠自律，是手里没有那些数据
setInterval(() => {
  const s = hub.stats()
  const r = s.rejected
  const p = s.push
  if (s.agents || s.streams || s.active || s.pending || r.ipPending || r.ipRate || r.streamsTotal || p.ok || p.failed || p.limited)
    console.log(`在线 ${s.agents} 台，等接上 ${s.streams} 条，转发中 ${s.active} 条，待认出 ${s.pending} 条；累计被限流：来源占位 ${r.ipPending}、来源过快 ${r.ipRate}、全服满 ${r.streamsTotal}；推送累计：成功 ${p.ok}、失败 ${p.failed}、限速 ${p.limited}`)
}, 60_000).unref()

for (const sig of ['SIGINT', 'SIGTERM'] as const)
  process.on(sig, () => {
    hub.server.close(() => process.exit(0))
  })
