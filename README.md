# 简账

一个个人使用的图片记账工具：选几张付款截图和商品照片，AI 整理成账目卡片，检查后一次提交。

安卓 App 与浏览器使用同一套界面，后端一个 Docker 服务。浅灰背景、白色卡片、九种强调色；无成员、无夜间模式，各账本完全独立。

## 直接安装

[下载安卓 APK](artifacts/JianZhang.apk) · [SHA-256 校验文件](artifacts/JianZhang.apk.sha256) · [本机验收记录](docs/VERIFICATION.md)

安装包约 4.5 MiB，Android 6.0 及以上可安装，使用个人调试签名。已安装到本机 MuMu 并完成相册多选、真实图片识别、一次提交、系统图库分享、重复补图、返回键和文件导出测试。

本机浏览器可直接打开 <http://127.0.0.1:8317>。MuMu 已配置服务器连接和本机 Magpie 的 WorkBuddy 模型。自己的手机需在「设置 → 服务器」填写手机能访问的服务器地址；手机里的 `127.0.0.1` 指手机自身。

## 使用

1. 在项目根目录启动服务：

   ```sh
   docker compose up -d --build
   ```

2. 浏览器打开 `http://服务器地址:8317`，或者安装安卓 APK，在 App 的「设置 → 服务器」填写同一地址。
3. 新建账本，按需要设置账户和期初余额。
4. 在「设置 → AI接入」配置支持图片的模型，运行连接和图片测试。
5. 点「记一笔」直接多选图片。选完自动识别，结果卡片可修改、合并和一次提交。

数据保存在项目的 `data/` 目录。重建或重启容器不会清除它。首次启动不会把演示数据或原 Excel 自动导入正式账本。

空首页直接创建自己的账本，不再提供“体验示例”入口。图片识别使用已配置的真实模型；本次界面验收的临时账本已清理。

2026-12-02 手机布局重排：底部单条导航中央直接选图，首页月收支后立即显示按日分组的账目，趋势图在记录之后。用户认可后再稍微放大一档：记录名称 21px、金额 26px、辅助文字 19px、照片 76px；识别图片可点开查看大图。成功、失败、保存和测试结果统一在屏幕顶部浮出。[查看新版截图与验收说明](docs/UI-REFRESH.md)。

在「设置 → 每日记账提醒」可以开启每日系统通知、选择时间或发送测试提醒，默认关闭、建议 21:00。到点读取当前账本的当天收支，用绿色显示收入、红色显示支出；不同币种分列，退款冲减支出。没记录时提醒记一笔，网络不可达时显示通用提醒。需允许系统通知及精确闹钟，点击通知回到首页。

## Magpie

App 支持直接模型 API 和 Magpie 兼容网关。网关已经部署时，在「AI接入」选择 Magpie，填写地址和模型即可。

- 地址示例：`http://网关地址:3425`，模型列表从真实网关读取。
- 模型名称保留网关完整名称，例如 `workbuddy/hy4flash-free`。是否支持图片以实际测试为准。
- 普通模型调用与路由管理使用不同权限。管理功能需要 Magpie 管理密钥，没有管理密钥仍可使用已配置的模型。
- 已在本机通过 WorkBuddy 完成真实双图识别。当前 Magpie 插件的新增 WorkBuddy 授权没有开放给公共管理 API，因此 App 会明确显示暂不支持；先在 Magpie 中授权，再回到 App 选模型即可。兼容旧版公开登录接口，但未把它当作当前插件的可用授权通道。
- 路由和授权请求通过后端转发，不让浏览器直接调用 Magpie 管理接口。

具体适配和版本说明见 [Magpie 接入说明](docs/MAGPIE.md)。

**地址的含义：**服务器容器里的 `127.0.0.1` 指容器自己。Magpie 如果运行在另一台机器，填那台机器实际可达的地址。Windows 桌面 Magpie 仅监听本机时，WSL Docker 可使用项目提供的本机桥接脚本，绑定 Windows 的 WSL 虚拟网卡地址：

```sh
python scripts/magpie-local-bridge.py --bind <WSL虚拟网卡IP>
```

此时 App 中的 Magpie 地址填 `http://该IP:3426`。这是 Windows 本机测试的辅助进程，服务器部署时有可直接访问的网关就不需要它。

本机使用 WSL 内的 Docker。若没有常驻的 Ubuntu 终端，WSL 可能自动退出；可另开一个终端保持运行：`wsl -d Ubuntu -- sleep infinity`。本次验收已启动保持进程。正式 Linux 服务器不需要这一步。

## 记账口径

- 一笔500元的消费有多个标签，总支出仍是500元。
- 主分类用于金额分配，标签可以交叉统计，不能把多个标签小计直接相加。
- 自己账户间转账、信用卡还款不算消费；手续费单独记支出。
- 退款在到账日期冲减支出，不算普通收入。
- 账户余额、信用剩余额度、预算剩余分开显示。信用额度依据账面记录计算，不是银行实时数据。
- 不同币种分开记录，不把人民币和USDT直接相加。
- 后端使用 Decimal 计算金额，手机展示计算结果。

## Excel 与备份

在「设置 → Excel 导入」中选择文件，预览当前工作表后再导入。先按需建立账户和分类；未匹配的名称会在预览中提示。成员和体重列不会导入财务数据。月表与同批汇总表需要择一来源，避免重复记账。

已在本机检查原工作簿：六张含金额的工作表可预览；另六张有日期等数据，但没有可读取的金额列，会明确提示缺少映射；历史表为空模板。不会为缺失金额编造数字，也不会自动导入原账目。余额等非导入列的公式不影响普通记录；实际金额或日期为公式时，该行会跳过并提示，不执行 Excel 公式。

导出支持 Excel、CSV。完整备份包含数据库与图片；连接密钥不作为普通备份内容。恢复会替换当前数据，执行前先保存现有备份。

## 本地开发

后端使用 Python 3.13，前端使用 Node.js 22：

```sh
python -m venv .venv
# 激活虚拟环境后
pip install -r server/requirements.txt
uvicorn server.main:app --host 127.0.0.1 --port 8317
```

另开终端：

```sh
cd web
npm ci
npm run dev
```

在前端服务器设置中填写后端地址，或使用 Vite 开发代理。配置项：

| 变量 | 默认值 | 用途 |
|---|---|---|
| `DATA_DIR` | 项目 data 目录 | 数据库、图片和配置 |
| `WEB_DIST` | 可选 | 打包后的网页目录 |
| `ACCESS_KEY` | 空 | 可选的单个服务访问密钥 |
| `TZ` | Asia/Shanghai | 服务时区 |

## 构建安卓 APK

标准 Android SDK 35 和 Java 21 环境下：

```sh
cd web
npm ci
npm run build
npx cap sync android
cd android
./gradlew assembleDebug
```

APK 输出在 `web/android/app/build/outputs/apk/debug/app-debug.apk`，是用于个人安装的调试签名版本。图片分享通过原生 `ReceiptShare` 插件接入，支持一次分享多张图片。

本项目本机 WSL 的独立工具链可通过以下命令构建，并复制到 `artifacts/JianZhang.apk`：

```sh
python3 scripts/build-android-wsl.py
```

Windows Git Bash 调用 WSL 绝对路径时需要关闭 MSYS 参数改写；PowerShell 不需要：

```sh
MSYS_NO_PATHCONV=1 wsl.exe -d Ubuntu -u root -- python3 -I /mnt/d/Projects/AI_Account/scripts/build-android-wsl.py
```

MuMu 测试可用 `adb reverse tcp:8317 tcp:8317` 连接本机后端，App 中填 `http://127.0.0.1:8317`。真机部署时改成手机能访问的服务器地址。

## 检查

后端测试依赖与命令以 `server/` 中的测试说明为准，常规运行：

```sh
python -m pytest server/tests -q
cd web
npm test
npm run build
```

运行中的服务可以执行实际金额与隔离检查：

```sh
python scripts/smoke_api.py --url http://127.0.0.1:8317
```

此检查会新建专用测试账本并在结束后删除，不使用个人真实账目。模型验证只使用自行生成的测试收据，不自动上传原始 Excel 或真实账单。

## 文件

- `web/`：移动界面与安卓工程。
- `server/`：账本、AI、统计、Excel、备份和Magpie适配。
- `scripts/`：构建、本机桥接和实际流程检查。
- [产品设计](docs/superpowers/specs/2026-12-01-ai-account-design.md) · [接口约定](docs/API.md)。
- 原始 `简账-交互原型.html` 和 `我的记账.xlsx` 保留，不被程序改写。
