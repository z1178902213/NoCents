# 智账的记账搭档

| 女生 | 男生 |
| --- | --- |
| <img src="launcher-female.png" width="128" alt="女生桌面图标"> | <img src="launcher-male.png" width="128" alt="男生桌面图标"> |
| 栗色长发、琥珀眼、奶黄色背景 | 蓝黑短发、青灰眼、薄荷色背景 |

角色延续 MiniMax M4 的发型和配色，采用 Step 5 的正脸微笑构图，由 ImageGen 绘制。现代动漫风格，使用自然的椭圆脸、细线条、柔和明暗和日常便装。桌面图标底部的半透明灰条占图高 18%，白色「智账」采用[得意黑 Smiley Sans 2.0.1](https://github.com/atelier-anchor/smiley-sans/releases/tag/v2.0.1)，字高为图高的 14%，两字净间距为图宽的 5.8%。资料头像直接取无字原图。

## 六种性格的动作

每栏从左到右依次为日常、说话、贴边。搭档显示气泡或打开聊天时使用说话图，气泡收起后恢复日常姿势。贴右侧时直接使用探头图，贴左侧时水平翻转。

| 性格 | 女生 | 男生 |
| --- | --- | --- |
| 温柔 | <img src="../../web/public/companions/gentle/female-idle.webp" width="68" alt="温柔女生日常"> <img src="../../web/public/companions/gentle/female-talk.webp" width="68" alt="温柔女生说话"> <img src="../../web/public/companions/gentle/female-peek.webp" width="48" alt="温柔女生贴边"> | <img src="../../web/public/companions/gentle/male-idle.webp" width="68" alt="温柔男生日常"> <img src="../../web/public/companions/gentle/male-talk.webp" width="68" alt="温柔男生说话"> <img src="../../web/public/companions/gentle/male-peek.webp" width="48" alt="温柔男生贴边"> |
| 严格 | <img src="../../web/public/companions/strict/female-idle.webp" width="68" alt="严格女生日常"> <img src="../../web/public/companions/strict/female-talk.webp" width="68" alt="严格女生说话"> <img src="../../web/public/companions/strict/female-peek.webp" width="48" alt="严格女生贴边"> | <img src="../../web/public/companions/strict/male-idle.webp" width="68" alt="严格男生日常"> <img src="../../web/public/companions/strict/male-talk.webp" width="68" alt="严格男生说话"> <img src="../../web/public/companions/strict/male-peek.webp" width="48" alt="严格男生贴边"> |
| 傲娇 | <img src="../../web/public/companions/tease/female-idle.webp" width="68" alt="傲娇女生日常"> <img src="../../web/public/companions/tease/female-talk.webp" width="68" alt="傲娇女生说话"> <img src="../../web/public/companions/tease/female-peek.webp" width="48" alt="傲娇女生贴边"> | <img src="../../web/public/companions/tease/male-idle.webp" width="68" alt="傲娇男生日常"> <img src="../../web/public/companions/tease/male-talk.webp" width="68" alt="傲娇男生说话"> <img src="../../web/public/companions/tease/male-peek.webp" width="48" alt="傲娇男生贴边"> |
| 腹黑 | <img src="../../web/public/companions/sly/female-idle.webp" width="68" alt="腹黑女生日常"> <img src="../../web/public/companions/sly/female-talk.webp" width="68" alt="腹黑女生说话"> <img src="../../web/public/companions/sly/female-peek.webp" width="48" alt="腹黑女生贴边"> | <img src="../../web/public/companions/sly/male-idle.webp" width="68" alt="腹黑男生日常"> <img src="../../web/public/companions/sly/male-talk.webp" width="68" alt="腹黑男生说话"> <img src="../../web/public/companions/sly/male-peek.webp" width="48" alt="腹黑男生贴边"> |
| 元气 | <img src="../../web/public/companions/bright/female-idle.webp" width="68" alt="元气女生日常"> <img src="../../web/public/companions/bright/female-talk.webp" width="68" alt="元气女生说话"> <img src="../../web/public/companions/bright/female-peek.webp" width="48" alt="元气女生贴边"> | <img src="../../web/public/companions/bright/male-idle.webp" width="68" alt="元气男生日常"> <img src="../../web/public/companions/bright/male-talk.webp" width="68" alt="元气男生说话"> <img src="../../web/public/companions/bright/male-peek.webp" width="48" alt="元气男生贴边"> |
| 高冷 | <img src="../../web/public/companions/cool/female-idle.webp" width="68" alt="高冷女生日常"> <img src="../../web/public/companions/cool/female-talk.webp" width="68" alt="高冷女生说话"> <img src="../../web/public/companions/cool/female-peek.webp" width="48" alt="高冷女生贴边"> | <img src="../../web/public/companions/cool/male-idle.webp" width="68" alt="高冷男生日常"> <img src="../../web/public/companions/cool/male-talk.webp" width="68" alt="高冷男生说话"> <img src="../../web/public/companions/cool/male-peek.webp" width="48" alt="高冷男生贴边"> |

## 生成资源

[字标图层](wordmark.png) 由得意黑原字体排版导出，尺寸为 887 × 160 像素，文字中心位于图标高度的 89.4%。项目不分发字体文件，构建时也无需安装字体。

在装有 FFmpeg 的 Windows 环境运行 `powershell -ExecutionPolicy Bypass -File scripts/build-launcher-icons.ps1`。该脚本从 [无字原图](clean.png) 排版并导出两套 Android 密度资源、网页图标和头像，随后调用 `scripts/build-companion-poses.ps1`。只更新搭档插画时可以单独运行后者。

[动作原稿](poses/)中的六张全身图按性格命名，从左到右分别为女生日常、女生说话、男生日常、男生说话。三张贴边图每张两行两列，左女右男，按表格顺序每两种性格共用一张原稿。导出结果位于 `web/public/companions/<性格>/`，每组共六张透明 WebP，应用内离线使用。更换原稿时保持原画幅和站位，或同步调整裁切参数。
