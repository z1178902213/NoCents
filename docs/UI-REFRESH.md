# 简账手机界面更新

2026-12-02。界面按实际安卓手机可用屏幕重排，保留图片记账、独立账本、账户、统计、导入导出和 Magpie 功能。安装方式仍为 React/Capacitor Android APK。

[安装包](../artifacts/JianZhang.apk) | [验收记录](VERIFICATION.md) | [设计系统](../web/DESIGN.md)

## 手机排版

- 底部只有一条导航：四个目的地加中央「记一笔」。首页、明细、分析和设置均可直接打开系统多选相册。
- 首页按「账本、月收支、按日分组的最近账目、七日图、账户与预算」排列。月总览约 171px，图表不占据首屏账目位置。
- 在用户认可布局后，再按要求稍微放大一档：记录名称 21px、金额 26px、分类和账户 19px、照片 76px。月支出 52px；候选名称 23px、金额 30px。原有间距不跟着扩大，长金额换行、不截断。
- 首页和明细采用同一排序；首页展示最近六笔，但每日合计使用完整记录。多币种分别列出小计，不混加、不省略其他币种。
- 识别来源图和候选图采用 92px 完整缩略图，点图可查看大图、前后切换。切换和关闭查看器不会销毁本地草稿图片。
- 设置列表和触控目标同步放大。灰白底和九种主题强调色保留。

此前的 **412×708** Android 验收中，首页能完整显示三笔账目和消费照片。随后用户将模拟器改为 **1440×2560** 分辨率，当前可用 WebView 为 **549×952**；最终检查沿用这一设置，可完整看到 5 笔账目和 2 张照片，同时保留 320/360/390px 浏览器窄屏回归。

| 实际安卓首页 | 实际安卓明细 |
|---|---|
| ![手机首页](../artifacts/screenshots/ui-refresh/android-home-phone.png) | ![手机明细](../artifacts/screenshots/ui-refresh/android-records-phone.png) |

[安卓设置](../artifacts/screenshots/ui-refresh/android-settings-phone.png)、[系统相册](../artifacts/screenshots/ui-refresh/android-picker-phone.png)、[改版前的实际安卓首页](../artifacts/screenshots/ui-refresh/android-home-before-phone.png)。这些图片由原始 Android 截屏等比缩小，没有裁剪或拼装手机外框。

## 顶部消息

操作成功、失败、保存、连接与模型测试、导出、备份、导入失败和授权操作反馈，统一使用屏幕顶部浮出的消息框。即使页面已经滚动到下面，结果仍出现在可见区域。

消息距安全区 12px，文字 19px，关闭按钮 44px。成功 4 秒后收起，失败保留 8 秒，均可手动关闭。后台轮询同一错误不会反复弹出。导入报告、待处理任务、连接状态和字段校验保留在原页面。

[成功提示](../artifacts/screenshots/ui-refresh/message-success-390.png)、[失败提示](../artifacts/screenshots/ui-refresh/message-error-390.png)、[识别确认](../artifacts/screenshots/ui-refresh/recognition-390.png)、[收据大图](../artifacts/screenshots/ui-refresh/receipt-inspection-390.png)。

## 每日系统提醒

在「设置 → 每日记账提醒」开启并选择时间，默认关闭、建议 21:00。需要允许系统通知和精确闹钟；「测试提醒」会在约 5 秒后发送，使用同样的当天金额读取逻辑。

通知到点读取当前账本、手机本地日期的数据。有记录时以绿色显示「今日收入 +金额」、红色显示「今日支出 −金额」；退款冲减支出，净退款显示正号，不同币种分别列出，保留金额实际精度。没有记录时显示「今天还没记账，记一笔吧」。服务器不可达时仅显示通用记账提醒，不使用旧金额。

通知采用 Android 原生布局保留红绿颜色，点击返回首页。提醒时间修改、关闭、开机和时区变化会调整系统定时任务；精确闹钟权限重新允许后恢复安排。手机被系统强制停止或厂商限制后台运行时，仍受 Android 的限制。

[实际通知中心](../artifacts/screenshots/ui-refresh/android-reminder-money-phone.png) · [提醒设置](../artifacts/screenshots/ui-refresh/android-reminder-settings-phone.png)

## 核对方式

- 真实 Android：四个主页面的系统相册、返回键、按日筛选与恢复整月、七日数值表，另检查首屏账目数量、照片和字号。
- 浏览器：320/360/390px 长金额、按日合计不受六笔预览截断影响、混合币种分别统计、首页与明细排序一致、收据大图及草稿图片复用、顶部消息位置与关闭行为。
- 九主题：保持灰白底，主操作文字对比度至少 4.5:1、非选中图柱至少 3:1。
- 真实模型：从设置页中央记账入口上传合成收据和原型商品图，自动形成一张 500 元候选，编辑后明确提交才产生一笔记录。

截图中的账目、商品图和收据均来自隔离的验收材料，不是用户真实消费。混合币种、长金额和顶部消息测试使用浏览器响应夹具，不修改真实模型配置、不调用额外模型、不写入正式账本。

## 设计工具与复验

设计参考使用 Impeccable、UI/UX Pro Max、Design Mobile Apps 和 Hallmark 的指导，结合实际 Android 截图。没有配置 Sleek 云端授权，也没有上传用户账单到设计服务。用户已明确认可当前手机布局，自动检测不代替实际视觉判断。

脚本位于 scripts/：setup_ui_refresh.cjs 建立隔离账本；review_ui_refresh.cjs 检查页面和日期跳转；review_ui_edges.cjs 检查金额、退款与完整日合计；review_mobile_fixes.cjs 检查币种、排序和图片查看；review_top_messages.cjs 检查顶部消息；review_ui_themes.cjs 检查九主题；review_android_ui.cjs 驱动 MuMu；finish_ui_refresh.cjs 只清理 manifest 指定的合成账本，保留用户后来调整的模拟器分辨率、density 与旋转设置。

完整构建、安装包校验和清理结果以 [验收记录](VERIFICATION.md) 为准。
