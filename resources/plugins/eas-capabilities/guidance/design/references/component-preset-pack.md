# 项目预设包：把项目自己的组件样式填成一份数据（`design-system/presets/<名字>.json`）

用户有自己的组件库、或者给了几个页面让你「照着这个样子」，就把按钮、输入框、复选框、单选框、开关、下拉选择器、标签、卡片、表格、对话框的样式填成一个预设包。它和随包的 Ant Design / Arco 等并列出现在 Q5b 里（`user:<名字>`），走同一套吸附、校验与产物。完整的示例在 `design/references/pack-example/example.json`（十个组件都有，`components validate` 通过），**照它改比从头写稳**。

**它只是数据**：不执行任何代码、不引用外部文件；严格白名单（词表之外的键一律报错，不是忽略）；文件 ≤ 200 KB。**引擎只保证「合法」，不保证「准确」**：归类准不准取决于你（AI）怎么量、怎么对照，所以量不准、归不了类的地方不要猜，写进 `gaps`。

## 填写步骤

1. 确认要填哪些组件。**只填有把握的**，不写的组件引擎回落到推导。本版本认 `button` / `input` / `checkbox` / `radio` / `switch` / `select` / `tag` / `card` / `table` / `modal` 十个，别的名字是词表之外的组件，校验直接报错。
2. 以 `pack-example/example.json` 为底，复制到 `design-system/presets/<名字>.json`，名字只含小写字母、数字、连字符，以字母开头，不超过 32 个字符，**必须等于 `pack.name`**。
3. 量值（几何）、对照归类（颜色 → 角色）、逐个状态对照默认态（状态动作），见下面各节。
4. 跑 `sh "<指引目录>/design/run.sh" components validate design-system/presets/<名字>.json`，**错误逐条改到 0**；警告读一遍。
5. 回 Q5b，让用户在预览页里确认（预览页和随包的库一样，用项目令牌渲染各变体与各状态）。用户觉得不像，改包里的数、再 `apply`。

## 顶层结构

```json
{
  "schema": 1,
  "pack": {
    "name": "acme", "displayName": "Acme 内部组件库", "version": "3.2", "platform": "web",
    "license": "内部使用", "source": "按 acme-ui 3.2 的实际样式手工整理"
  },
  "presets": { "button": { … }, "input": { … } }
}
```

`pack` 六项都必填，每项是非空字符串、不超过 120 个字符：`name`（见上）· `displayName`（选项里显示的名字，系统会自动补「（项目自备）」）· `version` · `platform`（`web` 或 `mobile`，决定它出现在哪类项目里）· `license`（数据能不能用、归谁）· `source`（这份数据是怎么来的：照哪个版本、量的还是读的源码）。

## 一个组件的记录

| 键 | 含义 | 必填 |
| --- | --- | --- |
| `sizes` | 各档的几何数值 | 建议 |
| `shape` | 圆角、字重、边框宽 | 建议 |
| `variants` | 各变体的颜色角色与状态动作 | 建议 |
| `focus` | 焦点环；`null` = 没有环 | 否 |
| `disabled` | 禁用写法 | 否 |
| `gaps` | 没有或没写的东西及原因 | 否 |
| `tiers` / `merged` | 说明用：项目的小 / 中 / 大档对应库里叫什么、被并掉的档 | 否 |
| `textarea` | 仅输入框：`{ "padY": 数 }` 多行的纵向内边距 | 否 |

可以只写一部分，但**按钮记录里的中档高度（`sizes.md.height`）、圆角（`shape.radius`）、中档字号（`sizes.md.fontSize`）三项缺任何一个，这个库就不参与 `recommend` 的推荐**（算不出与项目令牌的距离；`validate` 会给一条警告）；它仍然能被 `compare` 对比、被 `apply --lib` / `--pick` 手动选。没有按钮记录的包同样不参与推荐。

### `sizes`：几何数值（单位 px，不写单位）

**档位键只能是项目的 `sm` / `md` / `lg`**（引擎只读这三个；库有 `xs` / `xl` 档时，把最近的并进去，并在 `merged` 里记下被并的档，`tiers` 记「项目的哪一档 = 库里叫什么」，两者只用于说明）。

| 组件 | 每档的字段（范围） | 备注 |
| --- | --- | --- |
| 按钮、输入框 | `height`（12–96）· `padX`（0–48）· `fontSize`（9–32） | `height` 要随档位严格递增；输入框的 `padX` 是文字离外壳边的距离（外壳与里面的 `<input>` 各有一层内边距时相加） |
| 复选框、单选框 | 只有 `md`：`box`（10–32，方块边长） | |
| 开关 | `trackW`（20–80）· `trackH`（12–48，随档位严格递增）· `knob`（8–40，滑块直径） | |
| 下拉选择器 | 触发器：`height` · `padX` · `fontSize`（同输入框） | 面板、选项、箭头是一次性字段，见下面「一次性字段」 |
| 标签 | `height`（12–96）· `padX` · `fontSize` | **库的标签没有尺寸属性就只写 `md` 一档**（Ant Design、Ant Design Mobile 是这样；Semi 只有 `md` / `lg`）；标签不是控件，高度原样落（不跟控件高度档位走） |
| 卡片 | `padX`（卡片内容区内边距）· `headHeight`（24–96，头部高）· `headPad`（0–48，头部内边距）· `titleFontSize`（9–32） | 库的卡片没有尺寸属性就只写 `md`；头部高原样落 |
| 表格 | `rowHeight`（20–96，行高）· `headHeight`（24–96，表头高）· `padX`（单元格左右内边距）· `fontSize` | 库的表格只有一档就只写 `md`；行高 / 表头高是偶数 px 原样落，**不按控件高度档位走**，也不要求随档位递增；`padX` 在单元格内层容器上的库（Fusion）写内层容器的 |
| 对话框 | 只有 `md`：`padX`（面板左右内边距，面板与头部各有一层时相加）· `titleFontSize`（9–32） | **宽度不存**，页面自己定 |

**一次性字段**（写在记录顶层，和 `sizes` / `shape` 并列）：下拉选择器的 `arrow: { size }`（箭头图标，4–32）、`panel: { radius, padY }`（下拉面板的圆角与上下内边距）、`option: { height, padX, fontSize }`（选项行）；标签的 `close: { size }`（关闭钮的图标，库没有关闭钮就不写）；输入框的 `textarea: { padY }`。选项高取最近的控件高度（跟密度走），面板圆角取圆角阶梯。表格的 `empty: { padY }`（0–32，空数据占位容器的上内边距，不含插图）；对话框的 `close: { size }`（4–32，关闭钮那个元素的尺寸：库里是 32px 的按钮就写 32，只有 12px 的图标就写 12；**移动端对话框没有关闭钮就不写**）、`footer: { gap }`（0–32，底部按钮之间的间距）、`mask: { opacity }`（0–1，遮罩的不透明度：遮罩颜色固定黑色，只记不透明度）。

### `shape`

| 组件 | 字段 |
| --- | --- |
| 按钮 | `radius`（0–64，或 `"pill"` 胶囊）· `weight`（300–700 的整数）· `borderWidth`（0–4，边框透明也占宽就写它的宽度） |
| 输入框、复选框、单选框 | `radius` · `borderWidth`（半像素的发丝线写 `0.5`，引擎按 1px 画） |
| 开关 | `{}`（轨道永远是胶囊） |
| 下拉选择器、标签 | `radius` · `borderWidth` |
| 卡片 | `radius` · `borderWidth`（卡片头部的下边框也用它）· `titleWeight`（300–700 的整数，标题字重） |
| 表格 | `radius`（表格外框）· `borderWidth`（行线宽）· `headWeight`（300–700 的整数，表头字重）· `columnBorder`（0–4，列线宽：只有行线的库写 0，单元格左右有边框的写 1） |
| 对话框 | `radius` · `borderWidth`（面板边框；**头部下边框也用它**，面板没有边框而头部有分隔线的库写 1）· `titleWeight`（300–700 的整数，标题字重） |

圆角 ≥ 控件高度的一半就写 `"pill"`。

### `variants`：变体、槽位与角色

| 组件 | 变体 | 槽位 |
| --- | --- | --- |
| 按钮 | `primary` · `default` · `outline` · `text` · `danger` | `fill` · `text` · `border` · `shadow` |
| 输入框 | `default` · `error` · `disabled` | `fill` · `text` · `border` · `placeholder` · `shadow` |
| 复选框 | `unchecked` · `checked` · `indeterminate` | `fill` · `border` · `mark`（对勾 / 横杠的颜色） |
| 单选框 | `unchecked` · `checked` | `fill` · `border` · `mark`（圆点的颜色） |
| 开关 | `off` · `on` | `fill`（轨道）· `knob`（滑块填充）· `knobShadow` |
| 下拉选择器 | `default` · `disabled`（触发器）· `panel`（下拉面板）· `option`（选项）· `optionSelected`（已选的选项） | `fill` · `text` · `border` · `placeholder` · `shadow`；`panel` 用 `fill` / `border` / `shadow`，`option` / `optionSelected` 用 `fill` / `text`；选项的悬停写在 `option.states.hover` |
| 标签 | `default` · `success` · `warning` · `error` | `fill` · `text` · `border`（实心 / 淡底 / 描边三种风格靠角色表达）；没有状态 |
| 卡片 | `self`（卡片本体）· `head`（头部） | `fill` · `border` · `shadow`（`head` 的 `border` 是头部下边框）；没有状态 |
| 表格 | `head`（表头）· `cell`（单元格）· `row`（行） | `head` / `cell` 用 `fill` · `text` · `border`（`border` 是下边框，即行线）；`row` 只写 `fill`，可带 `hover`（行悬停时的填充）；填充写「实际看到的」那一层（单元格透明、底色在行或表格上时写那一层）；没有焦点与禁用 |
| 对话框 | `panel`（面板）· `head`（头部） | `panel` 用 `fill` · `border` · `shadow`；`head` 用 `text`（标题颜色）· `border`（头部下边框）；没有状态 |

**槽位的值是「角色」，不是色值。** 角色是项目已有的颜色令牌的名字，只能从下面的词表里取（词表外的值校验报错）：

| 用在 | 可取的角色 |
| --- | --- |
| `fill`、`knob` | `transparent` · `accent` · `accent-soft` · `accent-ui` · `success` · `warning` · `danger` · `info` · `success-soft` · `warning-soft` · `danger-soft` · `info-soft` · `surface-1` · `surface-2` · `surface-3` · `border-strong` · `text-3` |
| `border` | `none` · `border` · `border-strong` · `accent` · `danger` · `success` · `warning` |
| `text`、`placeholder`、`mark` | `on-accent` · `text-1` · `text-2` · `text-3` · `accent-text` · `danger` · `success` · `warning` · `info` |
| `shadow`、`knobShadow` | `none` · `sm` · `md` |

### `states`：悬停、按下、聚焦怎么变

每个变体可带 `states`；每个状态是 `{ "light": {…}, "dark": {…} }`，**只写有变化的槽位**。可用的状态：按钮、复选框、单选框 `hover` / `active`；输入框、下拉选择器的触发器 `hover` / `focus`；开关 `hover`；表格的 `row` 变体 `hover`；标签、卡片、对话框没有状态。动作取值：

| 动作 | 含义 |
| --- | --- |
| `null` | 不变 |
| `"up"` / `"down"` | **绝对明度**上亮一档 / 暗一档。有色阶的角色（主色、危险……）取同一色阶的上一档 / 下一档；中性角色沿「强调程度」的角色链走一格（亮色里 `surface-1` → `surface-2` → `surface-3` 是变暗，暗色里是变亮）。有色阶的角色走到头（近黑的主色再暗一档）自动改走相反方向，中性角色走到头没有效果 |
| `"role:<角色>"` | 换成另一个角色，角色取自该槽位的词表（例如默认按钮悬停时边框变主色：`"border": "role:accent"`） |
| `"shadow:<档>"` | 仅阴影槽位：升 / 降到某一档（`none` / `sm` / `md`） |

亮暗两套各写一份；库没有暗色就把亮色的动作抄一份：同色系沿用，中性色把 `up` / `down` 对调（亮色里「变暗」的灰，暗色里是「变亮」，强调程度不变）。

### `focus`、`disabled`

```json
"focus": { "kind": "outline", "width": 2, "offset": 2, "alpha": 0.6 },
"disabled": { "kind": "opacity" }
```

- `focus.kind`：`outline`（外描边，`offset` 是离控件的距离，负数往里缩）或 `shadow`（外发光，`offset` 写 0）；`width` 0–8；`offset` −4 到 8；`alpha` 0–1 = 环色相对项目焦点环色的混合比（1 = 实色）。库没有焦点环（移动端）写 `null`。**引擎会把对背景不到 3:1 的环自动加深并在说明里告诉用户**，所以 `alpha` 写库的真实强度就行，不用自己凑。
- `disabled.kind`：`opacity`（库把整个控件降透明度）或 `recolor`（库换了一套灰）。

### `gaps`

```json
"gaps": [ { "path": "variants.text", "reason": "这个库的按钮没有文字按钮" } ]
```

库没有、或你没法可靠量出来的东西写在这里，`path` 与 `reason` 都是非空字符串。`apply` 会把它们展示给用户，对应的槽位 / 变体跟随推导。**整个组件都没法当预设**（例如勾选图标是 SVG）：这个组件只写 `{ "gaps": [{ "path": "checkbox", "reason": "……" }] }`，引擎回落到推导并转述原因。

## 怎么从现有样式里量、怎么归类

1. **几何直接量**：高度、横向内边距、字号、圆角、边框宽、方块边长、轨道与滑块尺寸，取「默认档」的值；有尺寸档的按档量。别把 hover 时才出现的偏移量进去。
2. **颜色不写色值，归到项目的角色**：对照 `design-system/tokens.css`（或 `DESIGN-SYSTEM.md` 的颜色表）。页面底色 = `surface-1`；稍灰的底 = `surface-2` / `surface-3`；常规边框 = `border`，更深的边框 / 灰色轨道 = `border-strong`；主色实心 = `accent`；很淡的主色底 = `accent-soft`；红 / 绿 / 黄 / 蓝 = `danger` / `success` / `warning` / `info`；主色实心上的白字 = `on-accent`。**半透明的颜色先叠在页面底色上再看**（例如 `rgba(0,0,0,0.25)` 叠在白色上是浅灰）。灰得比 `border-strong` 更深、又没到 `text-3` 的，归不了类就不写，进 `gaps`。
3. **带一点色调的灰仍然是灰**：蓝灰色的文字（`#4e5969` 这类）是中性文字，不要因为它偏蓝就写成主色。
4. **状态**：拿默认态与悬停 / 按下 / 聚焦态逐个槽位比：同一色系变亮 / 变暗 = `up` / `down`；变成了另一个角色 = `role:…`；没变 = 不写。注意「文字没变、只是压在了不同底色上」不是文字的变化。
5. **边框画在别处**：有的库用内阴影（`box-shadow: inset 0 0 0 1px …`）画边框、用伪元素画对勾 / 圆点 / 滑块，量的时候取那个真正可见的东西，别取外层的透明元素。
6. **看不见的边框 = `none`**：边框颜色和底色几乎一样（淡红底配淡红边）就写 `none`，边框宽度仍写在 `shape.borderWidth` 里。
7. **`shape.borderWidth` 是组件级的一个值，写各变体里最宽的那个**：有的变体有边框、有的没有时（例如主要按钮没有边框、线框按钮有 1px），写 1；没有边框的变体用 `border: "none"`（透明）表达。别因为第一个变体（主要按钮）没有边框就写成 0，否则线框变体会被画成没有边框。

## 常见校验错误

| 报错 | 怎么改 |
| --- | --- |
| `pack.name：要等于文件名` | 改文件名或改 `pack.name`，两者一致 |
| `…：词表之外的键（允许：…）` | 删掉或改成允许的键（严格白名单，拼错也算） |
| `sizes.xs：词表之外的键（允许：sm / md / lg）` | 把 `xs` / `xl` 并进相邻的档，记在 `merged` 里 |
| `fill 的角色要在 … 里` | 角色名按上面的词表改；颜色写不成角色就不写这个槽位并进 `gaps` |
| `动作要是 null / up / down / role:<…>` | 动作只能是这几种，`role:` 后面的角色要在该槽位的词表里 |
| `height 要随档位严格递增` | 小 < 中 < 大，同值的档并成一档 |
| `超过 200 KB` | 包太大了：多半写进了不该写的东西，只留数值与角色 |

## 被改过之后

`apply` 之后 `components.json` 会记下这个包的 sha256。包被改过，`components check` 与审计规则 `components/sync` 都会提醒你重新推导；没被选中的包不会被记录，改它不影响产物。校验没通过的包：**被选中就不能套用**（退出码 2），没被选中只在 `recommend` 的提醒里说「已忽略」。
