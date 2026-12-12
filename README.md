# 智账 · NoCents

个人使用的 AI 图片记账工具，后端部署版本 **1.1.0**，兼容现有安卓 App **1.0.7**。简账后端与 Magpie 已打包到同一个 Docker 镜像，启动后只运行一个容器。

## 安装

从 [Gitea 最新 Release](https://gitea.witchercheung.cn/witcher/ai_account/releases/latest) 下载安卓安装包和 SHA-256 校验文件。当前版本本地交付文件为 `artifacts/JianZhang-1.0.7.apk` 和对应 `.sha256`，构建产物不提交到源码仓库。

安装包沿用个人调试签名，可覆盖安装同签名旧版。账本与图片保存在服务器数据目录，更新 App 或重建容器不会清空数据。

## 记账与往来

手动记账或核对 AI 图片时，可在每笔支出上打开「垫付」或「借款支付」，收到借款则在收入上打开「借款」。对方和备注选填。资产页按币种显示垫付与借款余额，点开即可分次结清。普通借入和垫付不影响日常收支，借款支付只计一次个人消费。

「我的」支持本机头像、记账等级和 75 枚分级徽章。统计页可查看餐饮支出及有估算数据的餐食热量。安卓端可在应用内显示记账搭档并切换桌面图标。

## 黄金账户

在资产页新建账户，类型选择「黄金」，按克填写持仓。服务端有持仓时每 10 分钟采集[上海黄金交易所 Au99.99 延时行情](https://www.sge.com.cn/sjzx/yshqbg)，请允许后台访问该 HTTPS 站点。只请求公开行情，不发送账户名称、持仓或流水。报价是估值参考，银行实际买入价和赎回价可能不同。

北京时间每天零点以此前最后一次可用报价结算前一天，盈亏只保存在黄金账户。修改克数不产生现金流水，清仓可将克数设为 0。无报价或断价时会提示，缺少完整依据的日期不补造盈亏。完整备份包含黄金账户及其每日明细。

## Docker 部署

1. 将 `.env.example` 复制为 `.env`，设置 `ACCESS_KEY` 和随机的 `MAGPIE_WEB_KEY`。
2. 迁移已有 Magpie 时，设置原来的 `MAGPIE_CONFIG_DIR`、Web 密钥与网关调用密钥。必须保留完整配置目录，避免两个 Magpie 同时写入。
3. 启动：

```sh
docker compose up -d --build
```

浏览器打开 `http://服务器地址:8317`。安卓端在「我的 → 账本同步服务器」填写手机可访问的地址和访问密钥。Docker 将 8317 映射到所有本机接口，FRP 可转发到 `127.0.0.1:8317`。

数据位置：简账为 `./data`，Magpie 默认为 `./magpie-data`，可用环境变量改为现有目录。不要删除这两个目录来升级软件。

从旧的双容器部署升级时，先停止旧 Magpie，保留整个配置目录，并移除旧 Compose 中的独立 `magpie` 服务和 `depends_on`。新容器同时挂载 `/data` 与 `/config`，内部通过 `127.0.0.1` 调用网关。启动管理程序统一转发停止信号；任一服务异常退出会使整个容器退出，由 Docker 重启。完整容器健康检查同时验证账本、网关和配置网页。

## 使用

- 新建账本后，在「资产」设置账户、币种、信用额度和期初余额。
- 在「我的 → AI 图像识别服务 → 内置 Magpie」直接从自动读取的列表选择模型，不需要填写内部网关地址。
- 点击「配置供应商」打开当前服务器下的 Magpie Web，配置普通 API、订阅或插件。完成后返回简账刷新模型列表并保存选择。
- 底部中央加号打开系统相册，多选付款截图或商品照片。识别候选可编辑、合并、去重和关联原账单，明确提交后才入账。
- 概览右上角的「手动记账」直接打开表单，支持支出、收入、退款和转账。跨币种转账填写实际到账金额。编辑与上传失败后保留草稿和已上传凭证。
- 统计上方时段控制汇总和排行。每日支出趋势可独立选择本周、本月、最近30天或最近半年（180天）。轻触或横滑柱线组合图查看每日金额，点击金额打开当天流水。各账本、各币种分别管理。
- 支持五档字号、十种主题、原图放大和翻页、Excel 导入、CSV/XLSX 导出、ZIP 备份与恢复。
- 安卓每日提醒支持通知权限、精确闹钟、时间设置和测试通知；点击通知回到概览。

同一笔消费上的多个标签不会重复增加总支出。退款冲减支出，自己的账户划转和信用卡还款不计消费。未加载的金额显示「—」。

## 本地开发与验证

后端使用 Python 3.13，前端使用 Node.js 22：

```sh
python -m venv .venv
# 激活虚拟环境后
pip install -r server/requirements-dev.txt
python -m pytest server/tests -q
uvicorn server.main:app --host 127.0.0.1 --port 8317
```

另开终端：

```sh
cd web
npm ci
npm test
npm run dev
```

生产网页构建：`npm --prefix web run build`。使用已有独立测试服务验证普通记账接口时，可运行 `python scripts/smoke_api.py --url http://127.0.0.1:8317`；该脚本会创建并清理专用测试账本。

### 底部液态玻璃调参

参数集中在 [`web/src/styles/nav-glass.css`](web/src/styles/nav-glass.css) 顶部的 `:root`，每项均有中文注释。调低 `--nav-glass-opacity` 会更透明；调高 `--nav-glass-blur` 会更磨砂；`--nav-glass-sheen` 控制表面柔光，`--nav-glass-rim` 控制边缘高光，`--nav-glass-active-opacity` 控制选中项衬底，`--nav-glass-motion` 控制切换动画。透明度取值为 0–1，模糊使用 `px`，动画使用 `ms`。

主页面按「概览 → 统计 → 资产 → 我的」左右推拉，短拖回弹，中央加号只负责记账。点击切页使用 `--nav-glass-motion`（220ms），水滴吸附使用 `--nav-drop-motion`（相邻页 360ms，远跳稍长），松手切页使用 `--nav-swipe-motion`（380ms）。`--nav-add-lift` 控制加号上移及外框拱起高度，`--nav-active-border` 与 `--nav-active-shadow` 控制高亮的浅灰边缘和阴影。图表、横向滚动控件、表单、弹窗及双指缩放优先处理各自手势。四个主页面分别保留滚动位置，滚到顶端后可以从卡片、列表或图表上向下拉动刷新，空账本也能使用。

停稳的高亮是圆角矩形，圆角使用 `--nav-active-radius`，胶囊外框保持不变。`--nav-active-width` 和 `--nav-active-height` 独立控制高亮宽高，默认 `100%` 沿用自动大小，也可填写 `64px`、`48px` 等。切换时前端先伸向目标，尾部随后收拢，经过加号时沿其下缘移动。连续改点从当前轮廓转向。手指拖动时水滴中心和页面进度同步。轮廓算法见 [navDroplet.ts](web/src/utils/navDroplet.ts)。

例如更通透可设为 `opacity: .16`、`blur: 16px`、`sheen: .2`（分别修改对应完整变量名）。网页用 `npm --prefix web run dev` 实时预览；安卓编译前需重新执行下方的 `npm run build` 和 `npx cap sync android`，再构建 APK。该效果使用 WebView 的背景模糊和高光合成；不支持背景模糊或开启系统减少透明度时使用实色底。

## 安卓构建

准备 Android SDK 35 和 Java 21：

Windows 本机工具和依赖已准备好时，可在项目根目录运行 `powershell -File .\scripts\build-android.ps1`。该脚本自动构建网页、同步到安卓并离线生成 APK，支持 `-JavaHome` 与 `-SdkRoot` 指定现有工具目录。默认从 `JAVA_HOME` 或用户 `.jdks` 寻找 JDK 21，SDK 使用 `ANDROID_HOME` 或 `%LOCALAPPDATA%\Android\Sdk`，Gradle 只使用本机已有版本；使用 SDK 内的 AAPT2，关闭 SDK 自动下载。工具或依赖缺失时停止并报错，不会自动安装或下载。当前工程需要 SDK Platform 35 与 Build Tools 34.0.0。

本机迁移的 Gradle 依赖可通过 `%LOCALAPPDATA%\JianZhang\gradle-readonly-cache` 复用；原项目调试签名可放在 `%LOCALAPPDATA%\JianZhang\signing\debug.keystore`，避免 Windows 默认签名与此前 WSL 安装包不同。这些机器配置、依赖与密钥均不进入源码仓库。

```sh
cd web
npm ci
npm run build
npx cap sync android
cd android
./gradlew assembleDebug
```

输出位于 `web/android/app/build/outputs/apk/debug/app-debug.apk`。WSL 工具链也可使用 `scripts/build-android-wsl.py`，会按工程版本生成安装包和 SHA-256。源码保留 Gradle Wrapper、原生图片分享和每日提醒实现；编译缓存、下载工具和同步生成的网页资源可重新生成。

## 文档与目录

- [完整更新说明](docs/CHANGELOG.md)
- [API 约定](docs/API.md) · [Magpie 配置与部署](docs/MAGPIE.md)
- [产品说明](web/PRODUCT.md) · [界面设计规范](web/DESIGN.md)
- `web/`：移动界面和安卓工程；`server/`：服务与自动测试；`scripts/`：可复用构建和维护脚本。

仓库不包含真实账本、访问凭据、Magpie 登录信息、旧安装包、历史截图和临时验收目录。
