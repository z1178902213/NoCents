# 简账 Implementation Plan

> 执行方式：用户已授权并行开发、安装APK到MuMu测试、使用本机Docker，无需再次确认。保留原型，直接完成产品。

**Goal:** 基于现有HTML布局完成更成熟的移动界面、可安装安卓APK、单Docker后端和真实Magpie兼容接入。

**Architecture:** React/Vite界面通过Capacitor打包安卓，相册多选与系统分享接入原生桥。FastAPI维护SQLite与图片，后台识别调用已配置的多模态API。正式数据在后端，本机仅缓存配置与待处理附件。

**Tech Stack:** React、TypeScript、Vite、Lucide、Capacitor Android；Python/FastAPI、SQLite、Decimal、openpyxl；Docker。采用这套前端替代原建议Compose，复用浏览器与APK的同一界面并减少重复实现。

**Spec:** `docs/superpowers/specs/2026-12-01-ai-account-design.md`；原型 `简账-交互原型.html`；接口 `docs/API.md`。

## Global Constraints

- 灰底白卡、九种强调色、无夜间模式、正文16px起，无成员，无跨账本汇总。
- 记一笔直接相册多选，选完自动识别，结果卡片可一次提交。
- 金额用Decimal，标签不双计，转账和还款不算消费，退款冲减支出。
- 不修改原始Excel、原HTML或用户已有Magpie配置，不读取或展示凭证。
- 不添加复杂权限、分布式同步或商业化框架；只处理常见错误。
- 未授权真实外发账单前，模型联调使用虚构收据；真实凭证由用户自己选图后发送。
- 不提交Git、不发布外部服务。

## Review Focus

- 网络超时后再次提交不重复入账。
- 付款截图与商品图分组、多笔候选选择和未知字段确认。
- 切换账本时仍在识别的任务不串账。
- 金额、退款、跨币种和账户余额准确。
- 安卓文件选择、分享导入和服务器地址实际可用。

## 工作分工与检查

- [ ] 后端：`server/` 实现账本/账户/记录、精确统计、图片任务、AI、导入导出和备份。先写金额、隔离和幂等用例，运行失败，再实现并跑全部后端测试。
- [ ] 界面：`web/` 实现原型中的首页/明细/分析/设置与所有必要弹层，加入图片缩略图、主题和真实API，示例模式与正式数据分开。构建与浏览器交互验证。
- [ ] 接入：查证Magpie当前接口，再实现 `server/magpie.py` 和对应App设置；无管理能力时明确呈现限制，不伪造授权成功。
- [ ] 安卓：`web/android/` 实现相册与分享接收，构建APK，安装MuMu并截图检查实际界面。
- [ ] 部署：`Dockerfile`、`compose.yaml`，单服务包含前端与后端、持久卷。使用现有WSL Docker启动并检查数据持久化。
- [ ] 联调：真实API的手工记账、分类、转账、退款、独立账本与Excel预览；模拟模型校验图片到提交完整流程，真实Magpie以虚构图片测试。
- [ ] 交付：APK、运行地址、截图、启动与配置说明、明确实际验证情况。
