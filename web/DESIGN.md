---
name: 简账
description: 按用户提供的 Ro HTML 实现的暖白、黑色胶囊移动账本
colors:
  text: "#141414"
  muted: "#6e6d6a"
  page: "#f7f7f5"
  card: "#ffffff"
  line: "#ebebe8"
  accent: "#141414"
  accent-soft: "#efece6"
  primary-bg: "#141414"
  primary-text: "#ffffff"
  dark: "#18181a"
typography:
  display:
    fontFamily: '"PingFang SC", "Hiragino Sans GB", "HarmonyOS Sans SC", "Noto Sans SC", -apple-system, BlinkMacSystemFont, sans-serif'
    fontSize: "40px"
    fontWeight: 700
    lineHeight: 1
    letterSpacing: "-0.03em"
  headline:
    fontFamily: '"PingFang SC", "Hiragino Sans GB", "HarmonyOS Sans SC", "Noto Sans SC", -apple-system, BlinkMacSystemFont, sans-serif'
    fontSize: "24px"
    fontWeight: 700
    lineHeight: 1.5
  amount:
    fontFamily: '"PingFang SC", "Hiragino Sans GB", "HarmonyOS Sans SC", "Noto Sans SC", -apple-system, BlinkMacSystemFont, sans-serif'
    fontSize: "15px"
    fontWeight: 700
    lineHeight: 1.5
  body:
    fontFamily: '"PingFang SC", "Hiragino Sans GB", "HarmonyOS Sans SC", "Noto Sans SC", -apple-system, BlinkMacSystemFont, sans-serif'
    fontSize: "14px"
    fontWeight: 400
    lineHeight: 1.5
rounded:
  card: "24px"
  inset: "18px"
  sheet: "32px"
  pill: "999px"
spacing:
  gutter: "16px"
  card: "16px"
  stack: "14px"
  small: "8px"
components:
  button-primary:
    backgroundColor: "{colors.primary-bg}"
    textColor: "{colors.primary-text}"
    height: "48px"
    rounded: "{rounded.pill}"
  bottom-nav:
    backgroundColor: "{colors.card}"
    minHeight: "64px"
---

# Design System: 简账

## Visual authority

视觉方向来自用户提供的 Ro 参考稿，当前以本设计规范和已实现的组件为准。概览、统计、资产、我的、流水查询、AI 核对及详情抽屉沿用其顺序、暖白底、深黑卡片、字体层级和胶囊形态。

产品保留真实业务。原型外的工作室控制台、模拟手机边框与状态栏、模拟相册、假保存操作和演练账目均不进入 App。对照服务器和合成数据只放在开发脚本中。

实现来源：`src/tokens.css`、`src/theme/themes.ts`、`src/styles/ro.css`、`src/styles/ro-settings.css`、`src/styles/ro-analytics.css`。三份 Ro 样式最后加载。旧辅助页面继续使用既有组件，通用控件应用新的圆角和字体。

## Colors and themes

画布 `#F7F7F5`，内容白色，主文字 `#141414`，辅助文字 `#6E6D6A`，细线 `#EBEBE8`。深色待确认与信用卡为 `#18181A`。首页浅色渐变依次为 `#E6F3F0`、`#ECEAF7`、`#F6EFE9`。

默认主题为“杂志暖白”（id `ro`），保留原九种主题和用户已有主题选择。主题只更换强调色、主按钮和选中状态；画布、卡片和深色信息卡保持一致。金额正负号、退款/划转文字承担业务语义，不能只依赖颜色。

## Typography and display sizes

采用参考稿的中文系统字体栈，不下载外部字体。五档根字号为 12、13、14、15、16px，标准 14px。参考像素通过 `n / 14 rem` 映射，随设置缩放。主要操作保留 48px 的点击区；附件、列表控制等次要操作至少 44px，原型中的紧凑分段保留其紧凑外观。

标准档：概览标题 26px、月支出 40px、货币 22px；主页面标题 24px；流水标题 14px、金额 15px、辅助信息 11px、标签 10px；候选标题 16px、金额 15px；主按钮 13–15px。

长金额完整显示并换行，不能用省略号隐去金额。长名称和辅助行允许省略，点开详情可读完整内容。未读到数据用“—”，不能用 0 假装加载完成。

## Layout and navigation

App 容器最大 560px，手机内容左右 16px，卡片内边距 16px、卡间距 14px。标准对照为 412×881（不含原型模拟状态栏），浏览器布局检查覆盖 320/412/549px；本轮 MuMu 实测 WebView 为 485×1043 CSS px、DPR 2.625，系统截图为 1272×2800px。不得修改模拟器分辨率或密度来掩盖布局问题。

四个主页面由底栏标明位置，内容从当前账本或统计数据开始。中央加号直接打开系统多选相册。首页“记一笔”菜单提供相册、拍照、手工和账户划转。手工表单中可切换收入等类型。底栏使用液态玻璃风格：半透明染色、背景模糊、边缘高光和滑动选中衬底；参数集中在 `src/styles/nav-glass.css` 顶部，样式最后加载。系统要求减少透明度或提高对比度时使用实底，减少动态效果时停止滑动动画。金额、凭证与表单使用实底。

四个主页面按概览、统计、资产、我的相邻推拉，不循环，中央加号只执行记账。页面与高亮共用连续手势进度，未达到阈值时回弹；点击切换比手势松手后的吸附更快。高亮是带浅灰轮廓和阴影的圆角矩形，固定在各标签中心，以原位置缩小、目标位置增大的方式切换；不做水滴连接、收腰或合拢。直接点击远处页面时只改变原位置和目标位置的高亮，页面仍有切换动画。修改高亮不得改变原有胶囊导航外框及用户调定的玻璃参数。加号上移后由一整块向上拱起的玻璃外壳包住。保留各页独立滚动位置。弹窗、编辑控件、图表、横向滚动和双指缩放优先处理各自手势。减少动态效果时，保留手指直接控制的反馈，松手和点击立即定位。

流水查询由概览搜索和“全部流水与筛选”进入，为有返回键的次级页面。详情在当前页上方以底部抽屉打开，背景不可交互，关闭后回到原筛选状态。Android 返回优先收键盘、再关闭最上层抽屉，主页面返回概览。

## Surfaces

- 概览：账本/搜索/记一笔、月份与预算胶囊、月净支出、存在时的黑色待核对卡、收入和结余/预算卡、按币种的外币余额、最近六笔文字流水。已提交账目和待确认候选明确分开。
- 统计页在金额摘要中提供唯一的日期入口。时段选择、前后翻期和自定义范围在同一抽屉完成。每日净支出用折线，可拖动或用方向键选择日期，再点开当日明细。缺少记录的日期以虚线跨过，净退款在零线下方。分类、标签和账户排行用横条，也可查看数值列表和对应流水。
- 资产：信用账户深卡，余额/欠款/可用额度分别显示；普通账户按币种成组。点击账户名称或整行进入编辑，删除仍二次确认，划转/还款仍为真实记账表单。期初 0 是有效值，不伪装成未设置。
- 设置页首屏显示当前账本与常用操作。服务器和 AI 设置从单行入口打开，连接状态紧随服务器名称。Magpie 高级管理从 AI 设置进入。
- 流水：标题与返回/清除、搜索、类型胶囊、账户/分类/标签、日期范围、单张白卡中的文字行。不同币种不合并金额。
- 核对：顶部图片/候选计数，白卡黑色选中边框、圆形勾选、金额胶囊、附件胶囊、日期/账户/分类、标签和局部操作。补充说明默认收起。重复候选可补图到旧账或明确保留两笔；任何新账目均需勾选并提交。
- 详情：底部抽屉、摘要、日期/账户/商家/备注、真实附件、编辑/退款/删除。退款默认金额扣除已登记退款，全部退完后禁用继续退款。

## Feedback, images and motion

成功、失败、保存、校验、测试、导入导出和备份的操作结果统一在顶部消息框显示。成功 4 秒、错误 8 秒，可手动关闭；错误为 alert，普通结果为 status。持续任务与报告仍在页面中保留。

流水用小缩略图，核对和详情页提供较大的凭证预览。查看器支持放大、左右滑动及按钮切换。选图完成即显示本地预览，离线或上传失败时提供重试。隐藏上传控件移出键盘 Tab 顺序。

使用既有短暂抽屉过渡、按钮反馈及预算 transform 变化。`prefers-reduced-motion` 关闭持续或非必要动画，键盘焦点立即显示。

## Product invariants

金额字符串与精确运算不变；退款冲减支出，划转和还款不计消费；独立账本、独立币种，不加成员和夜间模式。保留每日原生提醒、Magpie 管理、Excel 导入导出与备份恢复。

截图和 UI 回归只使用合成 API 响应，不能把原型数字写进正式产品，也不调用真实模型处理用户账单。自动测试保留在源码目录；历史截图和过程验收目录已清理，发布说明见 `../docs/CHANGELOG.md`。
