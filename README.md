<p align="center">
  <img src="web/public/zhizhang.png" width="92" alt="智账图标">
</p>
<h1 align="center">智账 · NoCents</h1>
<p align="center"><strong>给懒人的 AI 记账本</strong></p>
<p align="center">选几张付款截图，AI 帮你填好账单。核对一次，一起入账。</p>
<p align="center">
  <a href="https://github.com/z1178902213/NoCents/releases/latest"><strong>下载 Android APK</strong></a> ·
  <a href="#自己部署">自己部署</a> ·
  <a href="docs/DEVELOPMENT.md">开发与构建</a> ·
  <a href="LICENSE">MIT</a>
</p>

## 从付款截图到月末复盘

早上的咖啡、下班路上的打车费、周末买的鞋，可以攒到晚上一次记。点底部 **＋**，选中付款截图、小票或商品照片。AI 会整理出金额、日期、分类和账户，原图跟着对应的账单走。你可以改错、合并、去重，也可以先放着，晚点再确认。

| 一次核对多笔 | 看本月还剩多少 | 找出花钱最多的那天 |
| :---: | :---: | :---: |
| ![识别结果中两笔消费分别关联各自的图片](docs/images/review.png) | ![概览中的净收入、月预算和最近入账](docs/images/overview.png) | ![支出趋势、分类排行和餐饮足迹](docs/images/statistics.png) |

- **报销和 AA**　替公司买东西，勾选「垫付」。银行卡照常扣钱，个人支出不增加。报销打到另一张卡，也能分次收回。
- **预算和统计**　点月份就能换月。在趋势图上滑动，查看当天花了多少，再点金额看流水。餐食有热量估算时，还能看看每元买到了多少千卡。
- **记账搭档**　选个喜欢的搭档和说话风格，让它提醒你记账。拖到屏幕边上就能收起，也可以在「我的」里关掉。
- **数据带得走**　支持 Excel 导入、CSV / XLSX 导出和完整备份恢复。账本、凭证保存在你部署的服务器上。

| 账户与信用额度 | 记账搭档 | 记账天数与成就 |
| :---: | :---: | :---: |
| ![钱包、银行卡和信用卡的可用额度](docs/images/assets.png) | ![从边缘探头展开的记账搭档](docs/images/partner.png) | ![记账等级、连续天数和分级徽章](docs/images/badges.png) |

以上界面使用演示数据。智账支持 Android 和浏览器，使用前需要连接自己的服务。

在「我的 → 主题与外观 → 界面风格」可选清透、柔雾、素笺和原版。默认的清透把今日收支拆成两张并排小卡，显示近七天的趋势。柔雾把今日收支放在同一张月度卡内，素笺采用紧凑的纸面排版。风格保存在本机，和主题色、应用图标独立。1.5.2 起，主页面、全部流水、图片记账、设置子页和应用内弹窗共用这套风格。

## 自己部署

准备一台能运行 Docker Compose 的电脑或服务器。一个容器包含网页、记账服务和 Magpie 模型网关。

```sh
git clone https://github.com/z1178902213/NoCents.git
cd NoCents
cp .env.example .env
```

编辑 `.env`，把 `ACCESS_KEY`（账本访问密钥）和 `MAGPIE_WEB_KEY`（网关管理密钥）换成两个不同的随机值。可以分别运行一次 `openssl rand -hex 32` 生成。其他项首次部署可保留默认值。

```sh
docker compose up -d --build
docker compose ps
```

在服务器上打开 [http://localhost:8317](http://localhost:8317)。手机访问时，把 `localhost` 换成手机能访问的服务器地址。默认端口为 `8317`，请限制在可信网络内，公网访问请配置 HTTPS 和访问控制。

## 记第一笔

1. **连接服务**　安装 [最新版 APK](https://github.com/z1178902213/NoCents/releases/latest)，在「我的 → 同步服务器」填入服务地址和 `ACCESS_KEY`。也可以直接用浏览器打开网页。
2. **建好账本**　在概览新建账本，在「资产」添加常用钱包或银行卡。现在就能手动记账。
3. **选识别模型**　在「我的 → AI 图片识别」选择「直接模型 API」，填写兼容接口地址、API 密钥和支持图片的模型。使用「内置 Magpie」时，点「登录 / 添加供应商」直达 Magpie 的供应商页，按页面提示添加 ChatGPT、WorkBuddy 等。返回后列表自动刷新，选择模型并保存。可用型号和识图能力以实际授权和图片测试为准。
4. **选图确认**　点底部 **＋** 选图，核对后点「提交入账」。使用外部模型时，待识别的图片会发送给所选供应商，请留意截图中的敏感信息和服务费用。

**网络代理**　在「我的 → AI 图片识别 → 内置 Magpie」点「网络代理」旁的「设置与测试」，打开服务器的 Magpie 网络设置。请用 HTTPS 连接服务器后再填写密码。详见[代理设置](docs/MAGPIE.md#网络代理)。

**多模型融合**　使用 Magpie 时可选一个主模型和一到两个辅助模型，保存后对这台服务的新任务生效。每个模型都会收到相同的图片、补充文字、分类、标签和账户上下文，可能分别计费。推荐先点「测试」，用服务器生成的示例图检查每个模型。融合会比对各模型识别到的交易，金额或日期等不一致时请对照原图核对。若使用自动路由或路由组，不同入口可能实际调用同一模型。

升级前备份 `.env`、`data/` 和 `magpie-data/`（自定义路径以 `MAGPIE_CONFIG_DIR` 为准）。拉取新代码后再次运行 `docker compose up -d --build` 即可。

## 参与开发

前端使用 React、TypeScript 和 Capacitor，后端使用 FastAPI 和 SQLite。欢迎提交 Issue 或 Pull Request。[开发指南](docs/DEVELOPMENT.md)包含本地运行、测试和 Android 打包步骤。

本项目采用 [MIT 许可证](LICENSE)。第三方依赖和品牌标识的权利归各自权利人所有。
