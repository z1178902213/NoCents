# 智账的桌面图标与资料头像

| 女生 | 男生 |
| --- | --- |
| <img src="launcher-female.png" width="128" alt="女生桌面图标"> | <img src="launcher-male.png" width="128" alt="男生桌面图标"> |
| 栗色长发、琥珀眼、奶黄色背景 | 蓝黑短发、青灰眼、薄荷色背景 |

角色延续 MiniMax M4 的发型和配色，采用 Step 5 的正脸微笑构图，由 ImageGen 绘制。现代动漫风格，使用自然的椭圆脸、细线条、柔和明暗和日常便装。桌面图标底部的半透明灰条占图高 18%，白色「智账」采用[得意黑 Smiley Sans 2.0.1](https://github.com/atelier-anchor/smiley-sans/releases/tag/v2.0.1)，字高为图高的 14%，两字净间距为图宽的 5.8%。资料头像直接取无字原图。

## 生成资源

[字标图层](wordmark.png) 由得意黑原字体排版导出，尺寸为 887 × 160 像素，文字中心位于图标高度的 89.4%。项目不分发字体文件，构建时也无需安装字体。

在装有 FFmpeg 的 Windows 环境运行 `powershell -ExecutionPolicy Bypass -File scripts/build-launcher-icons.ps1`。该脚本从 [无字原图](clean.png) 排版并导出两套 Android 密度资源、网页图标和头像。
