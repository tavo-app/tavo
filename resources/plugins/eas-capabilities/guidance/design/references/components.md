# 组件样式：参考成熟库，吸附到项目令牌（`scripts/components.mjs`）

用户想让按钮、输入框、复选框、单选框、开关、下拉选择器、标签、卡片、表格、对话框「像 Ant Design / Arco / Semi 那样」，或者项目里已经有自己的组件库样式，要落成令牌时读本文。这十个之外的组件（分页、抽屉、气泡……）本版本还没有预设，一律跟随推导，不要假装能参考。

**它做什么**：把某个库这几个组件的**真实渲染样式**（高度、内边距、字号、圆角、边框、各状态怎么变、焦点环长什么样）记成「预设」，按用户已定的令牌**吸附**：几何落在项目的阶梯上，颜色不是色值而是项目的颜色角色，亮暗两套自动跟随。产物是 `tokens.css` 里的 `--c-<组件>-…` 变量，页面只引用它们。**没有手写组件 CSS，也不复制库的代码或样式表。**

## 读取边界：不是主动选型入口

本文是既有组件预设引擎的技术维护资料，不是主动选型入口。`design.md` / `flow.md` 已停用 Q5b：普通界面任务、已引用设计参考、标准档/完整档都不因此摆组件选库卡，不提示“想选库再说”。既有配置可以检查/维护，不要因为读了设计描述自动运行 recommend、compare、apply 或修改它。

只有用户另行明确要求维护已有组件令牌、预设数据或指定库的映射时，才按其范围使用下面的技术命令；这不恢复 Q5b 问卷，也不授权扩大为组件选型面板。

## 五个命令

一律经包装脚本调用：`sh "<指引目录>/design/run.sh" components <子命令> …`（Windows 命令行用 `"…\design\run.cmd" components …`，参数一样；路径含空格就整段加双引号，别用反斜杠转义，也别先赋给变量）。零依赖、不联网，只写 `--out` 指定的目录。**退出码：0 正常 · 1 校验没通过或产物不同步 · 2 输入有问题 · 3 找不到随包索引。**

```bash
# 与项目平台匹配的库，按「与项目令牌的距离」从近到远排；第一个标了 recommended
sh "<指引目录>/design/run.sh" components recommend --anchors design-system/anchors.json
# 某个组件在各库吸附后的并排数值（逐个挑时给用户看）
sh "<指引目录>/design/run.sh" components compare --component button --anchors design-system/anchors.json
# 套用：整套某库，或逐个组件；写回 anchors.json 的 components，再推导并写出全部产物
sh "<指引目录>/design/run.sh" components apply --anchors design-system/anchors.json --lib antd --preview
sh "<指引目录>/design/run.sh" components apply --anchors design-system/anchors.json --pick button=antd,switch=arco --preview
# 检查：用 anchors.json 在内存里重新推导，和磁盘上的产物比；不一样退出码 1
# （磁盘上的产物是旧版脚本生成的——开头的版本号比现在的小——会单独说明是版本差异，重新推导一次即可，数值不变，不是被手改）
sh "<指引目录>/design/run.sh" components check --dir design-system
# 校验一个项目预设包（见下）
sh "<指引目录>/design/run.sh" components validate design-system/presets/acme.json
```

- `apply` 的 `--lib` 是**整套选**，会换掉锚点里原来的选择；只给 `--pick` 是**在原有选择上逐个调整**（原来的 `lib` 与其它 `picks` 保留）；`--pick` 里写 `derive` 表示这个组件跟随推导。不带任何选择参数就按锚点里已有的 `components` 重新推导。
- `apply` 先在内存里推导，**选择有问题（库不存在、平台不匹配）时退出码 2，`anchors.json` 与已有产物原样不动**。
- 可选的库键：`antd`、`fusion`、`arco`（Arco Design Web）、`semi`；移动端 `antd-mobile`、`arco-mobile`；项目自备的是 `user:<名字>`。Web 与桌面项目只能用 Web 库，iOS 与 Android 项目只能用移动库（`recommend` 已经按平台过滤）。
- 改了锚点里任何东西（主色、密度、形状……）都要重新推导：带 `components` 的锚点，用 `derive` 或 `components apply`（不带选择参数）结果一样。

## Q5b 怎么摆卡

按 `flow.md` 的 Q5b 一节。要点：

1. 先摆一张三选一的 `card_choose`：**跟随推导**（现状）/ **参考一整套成熟库** / **逐个组件挑**。**`recommended` 只标在「跟随推导」上**（除非用户这一轮之前已点名某个库）；`recommend` 算出的推荐库只用在下一张库的选择卡上，不要拿它把「整套」标成推荐。
2. 选「整套」→ 再摆一张 `card_choose`，选项来自 `recommend` 的输出，**推荐项就是它标的 `recommended`，不要自己拍**。每个选项的 `desc` 写三个特征：圆角（`buttonRadius`，`pill` 写「胶囊」）、控件高度（`buttonHeight`，写 px）、悬停方向（`hover` 是 `up` 写「悬停变亮」，`down` 写「悬停变暗」，`null` 写「没有悬停（触屏）」）。项目自备的包名字里带「（项目自备）」，一并列出。
3. 选「逐个」→ 一张 `card_form`，每个组件一个下拉（`button` / `input` / `checkbox` / `radio` / `switch` / `select` / `tag` / `card` / `table` / `modal`），选项是「跟随推导」加各库，默认全是「跟随推导」；用 `compare` 的数值在下拉的说明里写一行高度与圆角（表格 / 对话框没有 `height-md`：写 `row-height-md` / `padx-md` 与 `radius`）。
4. 回应写进 `design-system/DECISIONS.md` 的「Q5b 组件样式」一节（推荐 → 选择），然后把选择交给 `apply`（带 `--preview`），再用 `canvas_open_html` 打开 `design-system/preview.html`——里面的「组件样式」面板就是这次的预览。

## `apply` 之后怎么汇报

脚本 stdout 每个组件一行偏差、再加若干行提醒。**不要原样倒给用户**，整理成一张表 + 几句话，**最好写在正文里、放在 Q6 确认卡之前**（卡的说明只有 400 字，装不下每个组件的偏差和回落的原因，用户就没法细看这个库合不合适）。**最低要求**：Q6 确认卡的 `summary` 里点出最大的偏差与「与形状 / 密度不搭」的提醒，`facts` 里「组件样式」那一项写个数（几处偏差、几个回落）；有回落时把原因也带上：

| 组件 | 来源 | 需要留意的偏差 | 回落 |
| --- | --- | --- | --- |
| 按钮 | Ant Design 6.6.7 | `height（sm）24→28（4px）`；另有 5 处 ≤ 2px | — |
| 输入框 | … | … | … |

- **偏差分三级**：≤ 2px 只登记（在 `components.json`）；3–4px 写进表；更大的写进表并带「与形状 / 密度不搭」的提醒。**偏差较大不会让整套回落**，提醒只是让用户知道这个库和他选的形状 / 密度不太搭，给他两个出口：换一个更近的库，或回到 Q4 / Q5 改密度与形状（`apply` 会据此重新吸附）。
- **回落（跟随推导）是正常路径，不是错误**：库里没有这个变体（Arco Mobile 的按钮没有文字按钮和危险按钮）、勾选图标是 SVG 没法当预设（Arco Mobile 的复选框 / 单选框）、输入框是没有外框的裸输入（Ant Design Mobile）。每条回落自带原因，原样转述。
- **「说明」里的自动修正要提一句**：焦点环按库的强度对背景不到 3:1 时自动加深；色系文字压在灰底 / 淡色底上不到 4.5:1 时改用深一档；悬停 / 按下的填充与文字对比不够时翻了方向；近黑的主色在色阶尽头时翻了方向。这些都是为了让可访问性过关，不是出错。
- 最后一句：**这是参考成熟库的数值与状态，不是复刻**；用户觉得哪里不像，再逐个组件调。

## 校验没通过（退出码 1）

`apply` 与 `derive` 都会跑组件层的校验：文字对填充（默认 ≥ 4.5、悬停 / 按下 ≥ 3）、焦点环对背景 ≥ 3、悬停 / 按下相对默认态可辨、令牌别名都能解析。**有一项不达标就停，把失败项原样告诉用户**，并给出路：换一个库、逐个组件挑、把某个组件改回跟随推导，或回去调主色。不要手改生成的 `tokens.css` 让它「过」。

**退出码 3（找不到随包的组件预设索引，或它的版本这份脚本不认）**：这个安装里没有可用的预设数据。**退回「跟随推导」**：Q5b 改成不问，告诉用户一句原因（「这个版本的组件预设索引不可用，组件样式先按推导」），继续走后面的流程；不要手写组件 CSS，也不要自己编一份预设。

## 页面里怎么用这些变量

命名：`--c-<组件>-<变体>-<槽位>[-<状态>]`，几何是 `--c-<组件>-<字段>[-<档>]`。例如：

```css
.btn-primary {
  height: var(--c-button-height-md);
  padding: 0 var(--c-button-padx-md);
  font-size: var(--c-button-fs-md);
  font-weight: var(--c-button-weight);
  border-radius: var(--c-button-radius);
  border: var(--c-button-border-width) solid var(--c-button-primary-border);
  background: var(--c-button-primary-fill);
  color: var(--c-button-primary-text);
  box-shadow: var(--c-button-primary-shadow);
}
/* 没有 -hover / -active 变量的槽位，状态下沿用基础值：用后备值 */
.btn-primary:hover { background: var(--c-button-primary-fill-hover, var(--c-button-primary-fill)); }
.btn-primary:active { background: var(--c-button-primary-fill-active, var(--c-button-primary-fill)); }
/* 焦点环：库用外描边就用 outline 变量，用外发光就用 shadow 变量（另一个是 none / 0px，两个都写不会冲突） */
.btn-primary:focus-visible { outline: var(--c-button-focus-outline); outline-offset: var(--c-button-focus-offset); box-shadow: var(--c-button-focus-shadow); }
.btn-primary:disabled { opacity: var(--c-button-disabled-opacity, 1); }
```

- **只引用 `components.json` 里 `vars` 列出的变量**（`DESIGN-SYSTEM.md` 的「组件样式」一节有同样的表）；没有的变量别编。
- 尺寸档：`sm` / `md` / `lg` 的高度、内边距、字号是 `--c-<组件>-height-<档>` 等；复选框、单选框只有 `md` 的 `--c-<组件>-box-md`，开关是 `--c-switch-track-w-<档>` / `-track-h-<档>` / `-knob-<档>`。
- 禁用写法有两种：库降透明度的，只有 `--c-<组件>-disabled-opacity: var(--opacity-disabled)`；库换灰的，中性底的变体另有 `…-fill-disabled` / `…-text-disabled`（有色填充的变体保持色相，只降透明度），透明度是 `var(--opacity-muted)`。
- 表格：`--c-table-row-height-<档>` / `-head-height-<档>` / `-padx-<档>` / `-fs-<档>`（行高与表头高是偶数 px，不跟控件档位走）、`--c-table-radius` / `-border-width`（行线）/ `-column-border-width`（列线，0 = 只有行线）/ `-head-weight` / `-empty-pady`；颜色是 `--c-table-head-fill|text|border`、`--c-table-cell-fill|text|border`、`--c-table-row-fill` 与 `--c-table-row-fill-hover`（行悬停）。表头、单元格、行都没有焦点与禁用变量。
- 对话框：`--c-modal-padx-md` / `-title-fs-md` / `-radius` / `-border-width` / `-title-weight` / `-footer-gap`（底部按钮间距）/ `-close-size`（关闭钮，没有关闭钮的库没有这个变量）；`--c-modal-mask` 是遮罩的颜色（黑色按库的不透明度混合，直接当 `background` 用）；`--c-modal-panel-fill|border|shadow` 是面板，`--c-modal-head-text|border` 是头部（`border` 是头部下边框）。宽度不存，页面自己定。
- 被套用的组件整个换成预设；没被套用的（跟随推导或回落）仍是 `DESIGN-SYSTEM.md` 里通用的「功能区标准」与「状态矩阵」。
- 生成物（`tokens.json`、`tokens.css`、`DESIGN-SYSTEM.md`、`components.json`、`preview.html`）**不手改**：改锚点（或预设包）后重新推导。守卫的审计规则 `components/sync` 会在它们被手改、或与锚点 / 预设包对不上时提醒。

## 自备预设包：项目有自己的组件库样式

用户说「我们有内部组件库」「按这几个页面的样子」「照着这份 CSS」时，可以把它填成一个**项目预设包**，和随包的库并列可选：

1. 读 `design/references/component-preset-pack.md`（格式、词表、数值范围、怎么从现有 CSS 归类）。
2. 在 `design-system/presets/<名字>.json` 写一个包（名字只含小写字母、数字、连字符，**文件名要等于包里的 `pack.name`**）；只写有把握的组件，别的不写。
3. **先跑 `components validate`**，错误逐条改到 0；警告读一遍。校验不通过的包不能套用（被选中就退出码 2）。
4. 在 Q5b 的整套 / 逐个选项里，它以 `user:<名字>` 出现，显示名带「（项目自备）」；`DESIGN-SYSTEM.md` 的偏差表里同样标注「项目自备，未经黄金样本校准」。
5. **不确定的颜色不要猜**：写不出对应角色的槽位就不写，在 `gaps` 里写原因；引擎对没写的槽位回落到推导并说明。
6. 包被改过后要重新推导（`components.json` 记着包的 sha256，`check` 与审计会报）。

## 已知边界

- 只有按钮、输入框、复选框、单选框、开关、下拉选择器、标签、卡片、表格、对话框十个组件有预设；别的组件跟随推导。
- 移动端库没有下拉选择器（Picker 滚轮、Selector 形态不同），两个移动端库都没有表格（只有 List 列表），Arco Mobile 没有卡片，Arco Mobile 的标签只有默认一种：这些整个回落到推导 / 缺的变体不摆，原因随偏差表转述。
- 表格只记默认态的表头 / 单元格 / 行（行只有悬停）：选中行、斑马纹、展开行、固定列、排序图标没有量取；空数据只记占位容器的上内边距（不含插图）。Ant Design 的表格默认没有列线，Fusion 与 Arco 的默认表格有列线。
- 对话框的宽度、位置、动画不存；移动端的对话框（Ant Design Mobile / Arco Design Mobile）没有关闭钮，也没有 `--c-modal-close-size`。关闭钮尺寸量的是库里关闭钮那个元素：有的是 32px 的按钮外框，有的只是 12px 的图标，所以不同库的数值不能直接比；**页面用它时点击区取 `max(var(--c-modal-close-size), 24px)`，图标固定 14px 左右**，不要把它同时当点击区和图标尺寸。
- Arco 的暗色表格行悬停叠出来比默认底色还暗，引擎表达不了，**没有记**（`components.json` 的 gaps 里有说明）：暗色项目里 Arco 的表格行没有 `--c-table-row-fill-hover`。浅灰表头（Ant Design 的 #fafafa）与白单元格在亮色里被分成 `surface-2` / `surface-1`。表格 / 对话框不提醒「与形状不搭」（成熟库的圆角本来就不是项目的 radius-md / xl），方角（圆角 0）原样落成 0px。
- 标签、卡片在没有尺寸属性的库里只有 `md` 一档：没有 `-sm` / `-lg` 变量，页面里要小号标签就自己用 `-md` 的变量。
- 「渲染出来像不像那个库」没有自动对比，靠偏差表和预览页让用户亲眼确认。
- 数据来自各库在 iOS 风格下的真实渲染（移动端库）与桌面浏览器（Web 库）；Android 项目选移动库时只供参考。
- 预设只带数值、角色与状态动作，不含任何库的代码或样式表。
