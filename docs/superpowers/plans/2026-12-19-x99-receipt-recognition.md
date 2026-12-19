# 识图恢复、智能日期与入账返回实施计划

> 2026-12-19 阶段记录，范围截至账本服务 1.1.3 和 Android 1.2.8（17）。未勾选项记录当时的验收进度，后续版本见[更新日志](../../CHANGELOG.md)。

**目标**　恢复图片记账，让用户看得懂日期依据，提交成功就回到概览，失败时能保留原图和已核对内容。

**方案**　先定位识图失败的环节，独立验证手机安装包。随后按图保留日期线索，由服务端逐笔判断，最后统一核对页、设置页和四个主页面的反馈。

**技术栈**　Android、Capacitor 7、React 19、TypeScript、FastAPI、SQLite、Docker Compose。

**依据**　[协作规则](../../../AGENTS.md) · [设计规范](../../../web/DESIGN.md) · [接口约定](../../API.md) · [Magpie 部署说明](../../MAGPIE.md)

## 实施结果

- Magpie 网关可用，WorkBuddy 请求在返回账单内容前耗尽了 4096 token 的输出额度。仅为这条 DeepSeek V4.1 Flash 识图线路提高上限至 16384，使用合成图片复测通过。
- 在隔离数据库中用合成小票验证日期。12 月 19 日上传 12 月 18 日截图，图中写着“昨天”，得到 12 月 17 日的候选。
- 前端 209 项、后端 161 项测试通过。后端有一次本地识别模拟请求超时，将回环地址加入测试进程的免代理列表后，单项和全套均通过。浏览器覆盖 320、393、430 像素宽度，验证了提交后回概览、失败保留、部分提交后找回未完成项，以及独立测试连接与识图。
- 已验证同签名覆盖升级、下拉刷新、今日收入与支出明细、系统返回、月份弹窗、搜索软键盘和相册打开后取消。建卡、取消待办和识图入账均用隔离账本测试。拍照、系统分享及选图后入账在本阶段尚未完成真机走查。

## 追加需求与验收

- [x] 失败、空结果和待核对任务增加本机单组、批量取消。已验证退出确认时保留任务，取消后重新打开不会再出现，未完成的上传草稿会清理，已入账记录不受影响。跳过排队和识别中的任务。
- [x] 按上传、排队、AI 识别和重连的真实状态显示等待时间。结果返回后只提示可能重复和需核对的字段。浏览器使用模拟断网与延迟验证。
- [x] 先从图片提取本人收付款账户线索，按币种、账户类型及尾号区分已有账户。缺少唯一匹配时在原候选内确认新建或复用。当时版本使用虚构小票得到信用卡候选，后续版本已支持确认入账时自动创建。隔离账本验证创建失败后可重试、同名保护、两笔复用同一张卡、独立提交入账。
- [x] 月度汇总下展示本地今日收入、支出，点金额查看明细。测试覆盖跨日、退款和币种。隔离账本实测今日两笔合计 31.60 元，昨天 75.31 元只计入月度支出，月度合计 106.91 元。
- [x] 最近入账按服务端的首次入账时间取最新四笔。补记旧账、同一天连续记账、修改重载、全部流水分组均通过浏览器验证。只读核对最近四笔的排序与数据库一致。

## 实施前的基线

- 基线为 `8dec34d`。两个测试包的版本均为 1.2.5（14），但使用的主脚本不同。早期安装包提交后进入全部流水，修复后应返回概览。验收前需核对包名、签名和实际脚本。
- 本地识图探针、凭证归属和查重等 20 项后端测试通过，前端导航、日期、原生接口等 33 项测试通过。后端使用临时数据库和模拟供应商，现有导航测试主要覆盖主页面滑动。

## 全局约束

- 使用已有授权连接，地址和凭据不写进仓库。只记录脱敏错误类型和必要状态。仅使用合成图片与隔离测试账本，禁止重放真实账单。核对最终模型路由，未经用户明确指定不调用 MiniMax M4。
- 保留原版、数据、签名与连接设置。只在已授权真机的「简账新版」验收，不使用 MuMu。已有账目、金额、币种和用户手改日期保持原值。
- 每项单独验证。代码改动先复现再修复，按需同步文档。服务恢复、升级部署和安装包发布分别记录，不将发布并入排障。

## 优先复核的五种情况

1. 能列模型但不能识图，或列表失败而图片接口可用。分别保留两个结果。
2. 同版号安装包实际代码不同。以设备脚本和真实操作为准。
3. 重试、追加图片或手动补录后按返回。已完成的识别任务不能再出现。
4. 次日再上传带有“昨天”的截图。以截图当天为参照，跨年依然正确。
5. 不同日期的图合在一次识别里，或离线后重传。逐笔核对来源，无法归属时提示用户。

## 一、优先恢复识图

**检查位置**　`compose.yaml`、`runtime/healthcheck.py`、`runtime/supervisor.py`、`server/config.py`、`server/ai.py`、`server/magpie.py`。先确认实际部署方式。

- [x] 经用户指定的外网管理入口核对服务器身份、运行版本、容器健康状态、识别任务阶段与近期脱敏错误。区分未上传、排队未执行、调用失败和返回内容解析失败。
- [x] 用现有只读设置接口 `GET /api/settings` 确认实际使用直连还是 Magpie。检查时避免点 App 内会先保存设置的测试按钮。若走直连，跳过网关排查。
- [x] 若走 Magpie，核对网关与管理服务的运行状态、配置目录挂载、供应商授权状态、模型路由及图像能力。结合迁网时间核对旧内网依赖、出网代理、域名解析和超时。默认部署把账本和 Magpie 放在同一容器，先确认现状再决定是否需要重启。
- [x] 单独记录 `GET /api/health`、`GET /api/ai/models` 和 `POST /api/ai/test` 传入 `{"vision":true}` 的结果。最后一项会先请求模型列表，若此处中断，标记视觉能力待测。核实路由后用同一已授权模型及合成图单独验证图片请求。
- [x] 只修复有证据的故障点。变更前保存可回退的配置，单次只改一项。禁止清卷、重建账本或擅自切换供应商。若需要重新登录供应商，明确指出需由账号所有者完成的步骤。
- [x] 复测合成数字图，再通过隔离账本的 `POST /api/books/{book_id}/recognize` 上传一张虚构小票。轮询 `GET /api/books/{book_id}/tasks/{task_id}`，要求 `done` 且候选金额、日期、图片归属都正确。停在核对页，确认未自动入账。

**验收**　记录故障出现在哪一层、修复前后同一测试的结果及回退方式。若仅需修复运行配置，不引入应用代码变化。若是代码缺陷，在 `server/tests/test_regressions.py` 固化相同失败响应，先验证失败再改相应模块，复跑 `python -m pytest server/tests/test_regressions.py server/tests/test_bundled_magpie.py -q`。

## 二、确认入账后直接回概览

**检查位置**　`web/src/AppContext.tsx`、`web/src/App.tsx`、`web/src/screens/RecognitionScreen.tsx`、`web/src/components/RecordForm.tsx`、`web/src/components/ui.tsx`、`web/android/app/build.gradle`。现有 `navigate('home')` 已清空应用内历史，`goBack()` 会取上一条历史。

- [ ] 用 `adb devices` 和 `adb -s <设备序列号>` 定位真机新版，核对 APK 主脚本和签名。若设备是旧包，先用相同签名的已有修复版验证。若设备已是新包，先复现，避免重复改同一处跳转。
- [ ] 对相册加号、拍照、系统分享、概览待处理分别测试直接提交、编辑后提交和失败后手动补录。补测追加图片、再次识别、只提交部分、只给旧账补图，以及从已处理页主动查看流水后返回。
- [x] 只记录操作、页面名、弹窗层数与历史深度。区分“保存候选”和“提交入账”。前者仅保存草稿，后者成功即回概览，下一次返回不能重开核对页。补图流程在仍有未处理项时保留核对入口。
- [x] 若新包可复现，在 `web/src/tests/recognitionNavigation.test.ts` 先固化失败路径，断言成功落点为 `home`、历史为空、未提交项可恢复，失败留在原页。仅修改触发问题的分支。若问题只在旧包，保留现有导航实现，在下次打包时递增构建号并在 `web/src/screens/AboutScreen.tsx` 展示可核对的构建标识。
- [ ] 在 `web/` 运行 `npm test -- src/tests/mainNavigation.test.ts src/tests/recognitionNavigation.test.ts`（新测试建立后）。真机验证系统手势、返回键、输入法、放弃修改确认和重复点击，确保一笔只记一次。主动进入全部流水再返回仍到概览。

## 三、按每张图片推断交易日

现有 `recognize` 表单只传文件、说明和已上传图片地址。模型没有手机当地日期，分享导入和离线恢复都会重建文件。Android 可通过[系统相册的拍摄时间](https://developer.android.com/reference/android/provider/MediaStore.PickerMediaColumns#DATE_TAKEN)和[照片原始时间](https://developer.android.com/reference/androidx/exifinterface/media/ExifInterface#TAG_DATETIME_ORIGINAL)提供线索。[文件修改时间](https://developer.mozilla.org/en-US/docs/Web/API/File/lastModified)缺失时可能返回当前时间，只能作为弱线索。

### 3.1 选图和重试

**涉及文件**　`web/android/app/src/main/java/cn/jianzhang/app/` 下的 `MainActivity.java`、`ReceiptSharePlugin.java`，以及 `web/src/` 下的 `components/BottomNav.tsx`、`components/RecordForm.tsx`、`screens/RecognitionScreen.tsx`、`api/native.ts`、`api/offline.ts`、`api/client.ts`、`AppContext.tsx`、`types.ts`。新增 `web/src/utils/receiptDates.ts`。

- [x] 在 `web/src/tests/receiptDates.test.ts`、`native.test.ts`、`api.test.ts` 覆盖分享后重建文件、次日离线恢复、追加图片和空元数据。先确认当前请求缺失日期线索。
- [x] 对系统选图和分享，在复制前尝试从所选 URI 获取拍摄日期，照片可读时取 EXIF 原始本地日。相册入口目前为 WebView 文件选择器，要实测可用字段，缺失时通过原生桥接系统多选。拍照入口以实际拍摄日为参照。浏览器和旧系统保留现有文件入口。只处理用户选中的图片。
- [x] 新增可选表单字段 `date_context`，序列化为 JSON。只新增日期与来源，不额外上传定位、路径或完整元数据。沿用“已有图片在前、新图在后”的顺序，缺值保留 `null`，不挪动编号。

```ts
type ImageDay = { day: string, source: 'exif' | 'media' | 'capture' | 'filename' | 'modified' }
type DateContext = { local_day: string, image_days: (ImageDay | null)[] }
```

- [x] `local_day` 固定为首次创建任务时手机当地的 `YYYY-MM-DD`。离线草稿和服务端重试沿用原值。追加图片时按已验证的旧图地址继承各自的日期。截图文件名只接受明确可校验的日期格式。缓存复制时间、服务端落盘时间和重试时间均不作为拍摄时间。
- [ ] 在 `web/` 运行 `npm test -- src/tests/receiptDates.test.ts src/tests/native.test.ts src/tests/api.test.ts`，核对跨日重试前后日期一致，已有图和新图未串位。真机补测无 EXIF 的 PNG 截图、相机照片和多选取消。

### 3.2 服务端判断与核对

**涉及文件**　`server/db.py`、`server/ledger.py`、`server/ai.py`、新增 `server/receipt_dates.py`、`web/src/screens/RecognitionScreen.tsx`、`web/src/utils/receiptImages.ts`、`web/src/types.ts` 及 `docs/API.md`。

- [x] 在新增的 `server/tests/test_receipt_dates.py` 先写下表用例，以模拟模型固定返回值。运行 `python -m pytest server/tests/test_receipt_dates.py -q`，确认旧逻辑无法按来源推断。

| 输入 | 应看到的结果 |
| --- | --- |
| 12 月 18 日截图，图上付款时间为 12 月 15 日 | 用 15 日，忽略无关的订单创建时间 |
| 12 月 18 日截图写“昨天”，19 日上传 | 用 17 日，跨年同理 |
| 没写交易日，只有可靠的拍摄日 | 建议拍摄日，标明“按照片日期” |
| 两张图分别来自不同日期，分属两笔 | 各用各的日期，按来源图编号匹配 |
| 同一笔关联多日、来源不明或只有修改时间 | 标记“日期待核对”，避免直接套用第一张图 |
| 无日期线索，手机当地已过午夜，服务器仍是前一天 | 暂填手机当天并提示核对，旧客户端缺少依据时保留待选 |

- [x] 为 `recognition_tasks` 增加可空的 `date_context_json`，兼容现有任务与旧备份。读写校验日期、来源和图数，异常线索降级为未知。重试沿用任务快照。同步更新可选请求字段与任务响应说明。
- [x] 提示模型提取图中原始日期文字、相对日期和对应 `image_indices`，区分支付、退款、下单等事件。服务端在凭证归属校验完成后、查重之前调用 `resolve_receipt_date(raw: dict, indices: list[int], context: dict) -> tuple[str, str, bool]`，返回候选日期、来源、是否待核对。无明确依据的模型补全年份不能覆盖可靠的图片信息。
- [x] 在候选增加可选 `date_source`，沿用 `uncertain` 中的 `date`。确认页点日期可修改，手工选择后清除日期疑问，后续调整凭证不覆盖手改值。不同日期的候选合并时再次核对。只在候选保留推断信息，提交账目时剔除辅助字段。
- [x] 运行 `python -m pytest server/tests/test_receipt_dates.py server/tests/test_receipt_images.py server/tests/test_ai_duplicates.py -q`。覆盖旧 App 对新服务、新 App 对旧服务、恢复旧备份和查重日期一致性。确认历史流水无改写。

## 四、界面优化与交付验收

**依据与范围**　用 `ui-ux-pro-max` 复核移动端返回、错误恢复和点击区域，以 `web/DESIGN.md` 和真机画面为准。保留暖白底、黑色主按钮、原有滚动位置和底栏玻璃参数。

- [ ] 先在同一台真机和同一测试账本记录改前画面。在 `web/src/screens/AiScreen.tsx`、`ServerScreen.tsx` 区分“账本已连接”“模型列表可读”“图片测试通过”。保留上次测试失败原因和可执行操作。切换配置后清除旧结果，不在进入页面时自动调用模型。
- [x] 在 `RecognitionScreen.tsx` 和 `web/src/styles/recognition-refresh.css` 优先呈现金额、日期与需要核对的项。保留原图、重试和手动记账入口。失败说明就近显示，短提示按内容收宽，长提示换行，底部提交按钮不挡最后一笔。
- [x] 走查 `HomeScreen.tsx` 的待处理入口、`ReportScreen.tsx` 的图表标签与底部遮挡、`AccountsScreen.tsx` 的长金额和信用卡信息、`SettingsScreen.tsx` 的连接状态。只针对复现的问题调整。共用弹窗继续复用 `web/src/components/ui.tsx` 和 `web/src/styles/popups.css`。
- [ ] 在 `web/` 运行 `npm test`、`npm run build`，在根目录运行 `python -m pytest server/tests -q`。按 `scripts/build-android.ps1` 离线构建，核对新版包名和签名，保留原版与数据。验证默认及放大字体、软键盘、返回手势、拖动、滚动和连续提交。前后对照截图只放在 `artifacts/`。
- [x] 更新 `web/DESIGN.md` 和受影响的接口说明。交付时分别列出服务恢复证据、实测安装包标识、日期样例、回退结果与未验证项。按项目规则分项审查变更，提交时使用中文说明，排除私有配置、截图和安装包。
