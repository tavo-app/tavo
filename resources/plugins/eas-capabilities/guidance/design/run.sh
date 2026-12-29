#!/bin/sh
# 跑随包的设计脚本：sh run.sh derive|audit|picker|components <参数…>
#   derive  由锚点推导完整设计系统（references/flow.md）
#   audit   审计界面代码是否符合设计令牌、查通用界面问题（references/rules.md）
#   picker  从设计选型台的精简索引里挑 2–3 个气质候选（Q3 用，输出 JSON）
#   components  组件样式预设：推荐库、并排比较、套用、检查、校验项目预设包（references/components.md）
# 先找系统里的 node（GUI 启动的程序 PATH 很贫瘠，所以探固定路径），都没有就用本应用自带的运行时以 node 模式跑，
# 所以用户机器上不用装 Node。只读脚本，只写 --out 指定的目录。
HERE=$(cd "$(dirname "$0")" && pwd)
tool=$1
[ $# -gt 0 ] && shift
case "$tool" in
  derive) script="$HERE/scripts/derive.mjs" ;;
  audit) script="$HERE/scripts/audit.mjs" ;;
  picker) script="$HERE/scripts/picker.mjs" ;;
  components) script="$HERE/scripts/components.mjs" ;;
  *) echo "用法：sh run.sh derive|audit|picker|components <参数…>" >&2; exit 2 ;;
esac
# EAS_DESIGN_SKIP_SYSTEM_NODE=1 只给测试用：跳过系统 node，强制走本应用自带运行时那条路
if [ -z "$EAS_DESIGN_SKIP_SYSTEM_NODE" ]; then
  for n in /opt/homebrew/bin/node /usr/local/bin/node /usr/bin/node; do
    [ -x "$n" ] && exec "$n" "$script" "$@"
  done
  if command -v node >/dev/null 2>&1; then exec node "$script" "$@"; fi
fi
# 随包位置：<安装>/…/plugins/eas-capabilities/guidance/design，向上五层是 Contents（mac）或安装目录（Windows）
ROOT=$(cd "$HERE/../../../../.." 2>/dev/null && pwd)
APP=""
for f in "$ROOT"/MacOS/*; do [ -f "$f" ] && [ -x "$f" ] && APP="$f" && break; done
# Windows 程序名 2026-11-30 起叫 TAVO.exe（改名前叫 Eas-Term.exe，两个都认）
[ -z "$APP" ] && [ -f "$ROOT/TAVO.exe" ] && APP="$ROOT/TAVO.exe"
[ -z "$APP" ] && [ -f "$ROOT/Eas-Term.exe" ] && APP="$ROOT/Eas-Term.exe"
if [ -n "$APP" ]; then
  ELECTRON_RUN_AS_NODE=1 exec "$APP" "$script" "$@"
fi
echo "找不到可用的 node，也找不到本应用自带的运行时。装一个 Node 18 及以上再试。" >&2
exit 3
