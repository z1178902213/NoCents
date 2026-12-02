---
name: 简账
description: 以金额和真实消费照片为中心的紧凑移动记账界面
colors:
  text: "#20242b"
  muted: "#5c6675"
  page: "#f4f5f7"
  card: "#ffffff"
  accent: "#2864a8"
  accent-soft: "#e5effb"
  primary-bg: "#2f6bcd"
  primary-text: "#ffffff"
  line: "#e7e9ed"
  income: "#19734f"
  expense: "#b54046"
  tone-food: "#a44d19"
  tone-food-soft: "#fff0df"
  tone-transport: "#176e7a"
  tone-transport-soft: "#def3f1"
  tone-shopping: "#7453a0"
  tone-shopping-soft: "#eee8f8"
  tone-home: "#976515"
  tone-home-soft: "#fbf0ce"
  tone-health: "#27715d"
  tone-health-soft: "#dff1e7"
  tone-leisure: "#a14268"
  tone-leisure-soft: "#f9e5ec"
typography:
  display:
    fontFamily: 'Roboto, "Segoe UI", system-ui, sans-serif'
    fontSize: "52px"
    fontWeight: 700
    lineHeight: 1.1
    letterSpacing: "-0.03em"
  headline:
    fontFamily: 'Roboto, "PingFang SC", "Noto Sans SC", "Microsoft YaHei", system-ui, sans-serif'
    fontSize: "30px"
    fontWeight: 700
    lineHeight: 1.25
  amount:
    fontFamily: 'Roboto, "Segoe UI", system-ui, sans-serif'
    fontSize: "26px"
    fontWeight: 700
    lineHeight: 1.25
  title:
    fontFamily: 'Roboto, "PingFang SC", "Noto Sans SC", "Microsoft YaHei", system-ui, sans-serif'
    fontSize: "21px"
    fontWeight: 600
    lineHeight: 1.4
  body:
    fontFamily: 'Roboto, "PingFang SC", "Noto Sans SC", "Microsoft YaHei", system-ui, sans-serif'
    fontSize: "19px"
    fontWeight: 400
    lineHeight: 1.5
rounded:
  card: "16px"
  overview: "16px"
  list: "16px"
  photo: "12px"
  control: "12px"
  pill: "999px"
spacing:
  3xs: "2px"
  2xs: "4px"
  xs: "8px"
  sm: "12px"
  md: "16px"
  lg: "24px"
  xl: "32px"
components:
  button-primary:
    backgroundColor: "{colors.primary-bg}"
    textColor: "{colors.primary-text}"
    height: "48px"
    rounded: "{rounded.control}"
    padding: "12px 16px"
  record-row:
    backgroundColor: "{colors.card}"
    textColor: "{colors.text}"
    padding: "10px 12px"
  bottom-nav:
    backgroundColor: "{colors.card}"
    height: "80px"
---

# Design System: 简账

## Overview

以日常购买清单和价格牌的清晰度组织界面。金额是第一层，消费名称和真实照片是第二层，分类、账户和日期是第三层。保持熟悉的四项底部导航，不以装饰图形或演示交易填充空账本。

实际来源是 React/Capacitor 成品、手机尺寸截图与 MuMu 验收。不是云端生成稿。源码以 src/tokens.css、src/theme/themes.ts 和三个页面样式文件为准。

## Colors

灰色背景和白色内容表面固定。九主题只替换强调色、柔和底色、主按钮文字和边框；定义见 src/theme/themes.ts。分类配色按名称语义稳定映射，不按记录排序分配。

收入和退款使用绿色及正号。普通消费行与识别候选的支出金额均用深色及负号。错误和删除使用危险色。图表使用当前强调色，未选柱透明度 0.8；负净支出向零轴下方绘制，并带负值文字。

## Typography

用户认可手机布局后，又要求整体稍大一档。正文、账目辅助文字和导航为 19px。月支出 52px，超过九字符的月金额使用 36px 并允许换行；记录金额 26px、标题 21px；识别候选标题 23px、金额 30px。原有间距保持紧凑。金额采用等宽数字，不使用滚动计数动画。

长金额记录改为上下两行，不截断金额，也不把标题挤成极窄的一列。

## Layout

容器最大 560px。手机左右边距通常 16px，380px 以下使用 12px。首页顺序：账本、紧凑月收支、存在时的待确认入口、按日分组的最近账目、七日净支出、账户、已配置的预算。此前以 412×708 的实际 Android 可用屏幕验收首屏。用户随后调整为 1440×2560 分辨率、549×952 可用 WebView，最后一档放大保留这一设置，并同时检查更窄的手机宽度。

底部只有一条导航：四个目的地加中央「记一笔」，高约 80px 加安全区。中央动作在四个主页均直接打开多选相册。手工记账、拍照、转账和收入由首页右上菜单承接。内容留出 96px 加安全区的底部滚动空间。记录整行可点，最小 96px；照片 76px，分类块 68px。名称和金额组成一行，分类与账户使用下方整行空间；长金额单独换行。

## Elevation & Depth

使用表面色、细分隔线和留白形成层次。普通内容与底部主动作没有大阴影。Sheet 保留遮罩和轻量位移动画；菜单和 Toast 沿用已有层级。

## Shapes

月总览、普通内容、成组流水和设置列表统一 16px 圆角。照片 12px 圆角。中央记账图标采用填色圆角方形，其他导航用清楚的图标和文字，不另叠一层胶囊底。

## Components

- 消费行：有附件时显示真实缩略图，否则显示分类图标；名称与金额主次明确。首页与明细使用同一排序。按日合计按币种分别显示，首页截取最近六笔时仍计算完整日合计。完整照片、标签和编辑操作由详情承接。
- 七日图：点日期切换净支出，点金额进入当天明细；数值表按钮提供七日精确金额与退款口径。当前月份截至今天，历史月份截至月底。
- 识别确认：92px 来源图与候选附件均完整缩放，不裁剪收据，点图可展开大图并切换前后图片；复用详情图片查看器。补充说明默认折叠；候选默认勾选，点击编辑，明确提交后入账。保留失败重试、合并及重复补图。
- 空态：真实零值和直接的新建账本入口；不提供体验示例入口。
- 操作消息：成功、失败、保存、连接测试、导入导出和备份结果统一在屏幕顶部浮出。距安全区 12px，正文 19px，关闭按钮 44px；成功提示 4 秒后收起，错误保留 8 秒。错误使用 alert 语义，其他结果使用 status。长消息可滚动，持续任务状态与导入报告仍留在对应页面。
- 每日提醒：默认关闭，建议 21:00，使用手机本地时间。设置页正文 19px、开关触控范围至少 44px，紧凑分组。原生系统通知用两行显示绿色收入和红色支出，保留金额精度，币种分列；无记录或网络失败使用简短提醒。操作保存与权限结果仍走顶部消息框。
- 动效：日金额切换 180ms、图柱状态 260ms；处理状态可显示扫描提示。prefers-reduced-motion 下无持续动画。键盘焦点即时可见。

## Do's and Don'ts

- 用真实账目和附件呈现内容，不伪造交易填满界面。
- 保持金额精度、账本隔离、退款和转账口径。
- 图表必须能查看数字，颜色不能独自表达状态。
- 保持照片、名称、金额的稳定对齐；支持小屏和长金额。
- 不添加营销 Hero、自动播放装饰、夜间模式或成员功能。
- 不恢复体验演示入口，不以成段解释代替清楚的操作。
