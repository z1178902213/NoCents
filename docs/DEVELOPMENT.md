# 开发智账

准备 Python 3.13、Node.js 22 和 Git。在仓库根目录打开两个终端。开发时使用独立的空数据目录，避免将本机数据放入提交。

## 启动 API

```sh
python -m venv .venv
source .venv/bin/activate
python -m pip install -r server/requirements-dev.txt
python -m pytest server/tests -q
DATA_DIR=./.test-data/dev python -m uvicorn server.main:app --host 127.0.0.1 --port 8317
```

Windows PowerShell 用 `.\.venv\Scripts\Activate.ps1` 激活虚拟环境。启动前单独执行 `$env:DATA_DIR = './.test-data/dev'`，再运行上面从 `python -m uvicorn` 开始的命令。开发服务的环境变量由当前终端提供，Compose 的 `.env` 不会自动生效。

## 启动前端

```sh
cd web
npm ci
npm test
npm run dev -- --host 127.0.0.1
```

访问 [本地开发页](http://127.0.0.1:5173)。Vite 默认将 `/api` 转发至 `http://127.0.0.1:8317`。可以用 `VITE_API_PROXY` 改目标。纯本地开发不会启动内置 Magpie，测试识别时可以选择直接模型 API，也可以使用 [Docker 部署](../README.md#自己部署) 启动完整服务。

## 修改功能

- 页面在 `web/src/screens/`，可复用表单和弹窗在 `web/src/components/`，计算逻辑和测试分别在 `web/src/utils/`、`web/src/tests/`。
- 修改接口时同步检查 [API 约定](API.md)、`web/src/types.ts` 和 `web/src/api/client.ts`。在 `server/tests/` 添加回归用例。
- 提交前在仓库根目录跑后端测试，在 `web/` 执行 `npm test` 和 `npm run build`。涉及交互时按[界面规范](../web/DESIGN.md)检查小屏、键盘、返回和手势。

## Android 构建

安装 JDK 21、Android SDK Platform 35 和 Build Tools 34.0.0，配置 `JAVA_HOME` 和 `ANDROID_HOME`。在仓库根目录运行以下命令。

```sh
cd web
npm ci
npm run build
npx cap sync android
cd android
sh gradlew :app:assembleDebug
```

Windows 将最后一行换为 `.\gradlew.bat :app:assembleDebug`。安装包在 `web/android/app/build/outputs/apk/debug/app-debug.apk`。每次修改网页后重新构建并同步，再运行 Gradle。Windows 本机依赖已缓存时也可在仓库根目录运行 `powershell -File .\scripts\build-android.ps1`。

发布时运行 `sh gradlew :app:assembleRelease`，使用自己的发布密钥签名 `app/build/outputs/apk/release/app-release-unsigned.apk`，再用 Android SDK 的 `apksigner verify --verbose` 验证。妥善备份密钥，后续覆盖升级需要相同包名和签名。不要把签名材料、个人配置、账本或 APK 提交到源码仓库。

## 服务升级验证

账本进程按 UID 1000 运行。构建镜像时检查该用户能加载服务并读取网页，保留挂载数据和配置的原权限。升级前备份并校验数据库、附件、环境变量和 Magpie 配置。用数据库副本验证迁移，再用隔离数据目录和完整启动入口检查健康状态、页面和脚本资源。切换后核对原有数据和挂载，异常时恢复原服务配置。

## GitHub 应用更新

发布主仓库为 `z1178902213/NoCents`，应用只读取 [最新稳定版 API](https://docs.github.com/en/rest/releases/releases#get-the-latest-release)。遵循 [发布约定](../AGENTS.md#应用内更新与发布) 编写直接展示在手机上的简短更新说明。两个渠道的版本名和构建号相同，版本信息同步到 `web/src/utils/appUpdates.ts`。开发者自建分支需要对应修改客户端与原生更新器中的仓库常量，并使用自己的签名。

| 渠道 | 构建命令 | 包名 | 附件 |
| --- | --- | --- | --- |
| 智账 | `sh gradlew :app:assembleRelease` | `cn.jianzhang.app` | `NoCents-版本.apk` |
| 智账新版 | `sh gradlew -PreceiptQa=true :app:assembleRelease` | `cn.jianzhang.app.receiptqa` | `NoCents-版本-receiptqa.apk` |

两次构建的输出路径相同，每次构建完成后分别复制、对齐并使用对应渠道的原签名密钥签名。用 `apksigner verify --print-certs` 与上版比对证书，再生成同名 `.apk.sha256` 文件。每个校验文件一行，格式为 64 位小写十六进制摘要、两个空格、APK 文件名。更新器优先采用 GitHub 附件的 SHA-256 摘要，旧接口缺少摘要时读取校验附件。没有可验证的匹配包时保留原应用。

发布后复查两个渠道都能从最新稳定版下载。真机覆盖时保持同一渠道，核对通知使用权、联网检查、取消下载、安装确认和更新后的数据保留。
