# 简账

个人使用的 AI 图片记账工具，后端部署版本 **1.0.8**，兼容现有安卓 App **1.0.7**。简账后端与 Magpie 已打包到同一个 Docker 镜像，启动后只运行一个容器。

## 安装

从 [Gitea 最新 Release](https://gitea.witchercheung.cn/witcher/ai_account/releases/latest) 下载安卓安装包和 SHA-256 校验文件。当前版本本地交付文件为 `artifacts/JianZhang-1.0.7.apk` 和对应 `.sha256`，构建产物不提交到源码仓库。

安装包沿用个人调试签名，可覆盖安装同签名旧版。账本与图片保存在服务器数据目录，更新 App 或重建容器不会清空数据。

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
- 手工录入支持支出、收入、退款和转账；跨币种转账填写实际到账金额。编辑与上传失败后保留草稿和已上传凭证。
- 统计提供统一时段选择、可拖动折线、精确数值列表和分类/标签/账户下钻。各账本、各币种分别管理。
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

## 安卓构建

准备 Android SDK 35 和 Java 21：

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
