# 叮咛短剧 · AIMJ

**把剧本拆成可编辑、可单独重拍的镜头。** 叮咛短剧是一个 AI 短剧和漫剧制作工作台，涵盖剧本拆解、角色与场景设定、分镜生成、配音和镜头下载。它把素材、提示词和生成结果放在同一个项目里，不要求整部短剧一次生成。

[进入 Auto 创作工作台](https://lihaitao.top/auto) · [访问叮咛短剧官网](https://lihaitao.top/) · [本地运行](#本地运行)

## 从哪里开始？

| 入口 | 适合什么场景 | 可以做什么 |
| --- | --- | --- |
| [官网 `/`](https://lihaitao.top/) | 管理短剧项目，按集推进制作 | 注册或登录，创建短剧项目与剧集，管理资产与剧本库。剧集编辑页按「剧本 → 角色 → 场景 → 分镜 → 制作 → 作品」组织。 |
| [Auto 工作台 `/auto`](https://lihaitao.top/auto) | 已有剧本，想快速拆镜头、做样片 | 直接进入工作台，导入或粘贴剧本，识别角色、场景和道具，编辑分镜，再逐镜或批量生成视频。 |

## Auto 创作流程

1. **导入剧本**：粘贴文本或上传文档，选择仿真人或动漫方向，生成可编辑的资产清单与分镜。
2. **准备参考素材**：上传或生成角色图、场景图和道具图。单人角色可以生成四视图；同一份素材可以关联到多个镜头。
3. **调整分镜并生成视频**：修改镜头内容、时长、运镜提示和资产绑定；可选用同场上一镜尾帧辅助衔接。按镜头生成或重拍，也可以批量提交、查看进度和下载结果。
4. **处理声音**：配置语音服务后，可为角色绑定音色并生成对白；配置口型同步服务后，可进一步同步口型。

另外，`/auto` 的「工具」页提供实验性的[图片生成白模视频](docs/WHITEBLOCK_BLENDER_WORKER.md)：可输出白模预览视频和可编辑的 Blender 工程。它基于场景模板，不是任意图片的精确三维重建。

> **关于一致性：** 项目会复用角色、场景、道具和参考帧，但这些素材是给模型的生成条件，不是对成片的硬性保证。双人同框、切机位、跨场重现和道具交接仍建议逐镜复核；生成失败或画面不合适时，可以单独重拍。

## 本地运行

需要 Node.js **20.6 或以上**与 npm。仓库提供的是网站及模型服务的接入代码，不包含模型权重、线上账号或可用的 API 密钥。

```bash
npm ci
cp .env.example .env.local
npm run dev
```

Windows PowerShell 下，用 `Copy-Item .env.example .env.local` 代替 `cp`。启动后访问 [localhost:3000](http://localhost:3000) 或 [localhost:3000/auto](http://localhost:3000/auto)。未配置数据库与模型服务时，可以查看界面，但不能跑完整的注册、剧本分析和视频生成流程。

### 按需配置服务

环境变量见 [`.env.example`](.env.example)。只配置要用的能力，不需要同时开通所有供应商。

| 要使用的能力 | 需要配置 |
| --- | --- |
| 首页账号、Auto 服务端项目保存与分析队列 | PostgreSQL：`DATABASE_URL`，按连接环境配置 `DATABASE_SSL`。设置独立的 `AUTH_SECRET`，再执行 `npm run db:init`。自管站点需要管理员时，设置自己的 `ADMIN_EMAIL`。 |
| 剧本与分镜分析 | DeepSeek 或 OpenAI 兼容文本服务，配置对应的 `DEEPSEEK_*` 或 `OPENAI_*`，并启动下方的分析 worker。 |
| Auto 角色、场景和道具出图 | Zealman 图像工作流，配置 `MINIMAX_H3_ZEALMAN_URL` 与相应的文生图或角色四视图工作流。也可上传自己的参考素材。 |
| Auto 视频生成 | 按页面所选后端配置 [MiniMax H3 / ComfyUI](docs/minimax-h3-web.md)、AutoDL.Art ComfyUI 或 Seedance（火山方舟）。仓库中的工作流配置不替代已部署的模型和运行环境。 |
| 配音、合成与口型 | 配置 `AUTO_TTS_*` 或对应的 Zealman 工作流；FFmpeg 用于本地音视频合成。口型同步网关按需用 `AUTO_LIPSYNC_*` 配置。 |

Auto 默认按浏览器分配工作区；公共演示站可显式配置 `NEXT_PUBLIC_AUTO_WORKSPACE_KEY`。共享工作区会暴露给访客，**不要存放私人剧本或素材**；工作区标识不能替代登录和权限控制。

数据库和文本模型配置完成后，保持 Web 服务运行，再开一个终端启动分析 worker：

```bash
node --env-file=.env.local scripts/auto-analysis-worker.mjs
```

worker 默认连接本机 `3000` 端口，端口不同时可设置 `AUTO_ANALYSIS_WORKER_URL`。正式部署时为 Web 服务和 worker 设置相同的 `AUTO_ANALYSIS_WORKER_TOKEN`，并限制后台与生成接口的访问。密钥只放在服务端，不要提交 `.env.local` 或把密钥放到 `NEXT_PUBLIC_*`。

### 后台视频队列、超分和成片导出

Auto 的后台视频队列使用 PostgreSQL 保存批次状态，浏览器关闭后仍由 worker 继续处理。Web 服务和 worker 需要配置同一个 `AUTO_VIDEO_WORKER_TOKEN`，然后启动完整的 PM2 配置。

`pm2 start ecosystem.config.cjs`

其中包含 `aimj-auto-video-worker`。后台队列还需要可用的 PostgreSQL，worker 会按镜头顺序提交任务，并在服务重启后继续查询已经提交的任务。

Auto 的「工具」页提供 FlashVSR 超分。`快速预览` 使用 FFmpeg Lanczos 放大，不经过 AI 模型，默认 2x 并限制到 4K。AI 超分会按视频分段提交到 ComfyUI，真实耗时仍取决于工作流、分辨率、显存和模型推理速度。

成片导出与技术质检需要服务端安装 FFmpeg 和 ffprobe，并设置 `AUTO_MEDIA_ENABLED=true`。成片读取外部视频时，只允许站内视频代理、Vercel Blob 或列在 `AUTO_MEDIA_HOSTS` 中的 HTTPS 主机。AI 抽帧质检默认关闭，配置 `AUTO_REVIEW_API_URL`、`AUTO_REVIEW_API_KEY` 和 `AUTO_REVIEW_MODEL` 后，在制作面板中主动勾选才会调用视觉服务。

## 技术栈与开发文档

- **Web**：Next.js App Router、React、TypeScript、Tailwind CSS。
- **数据**：浏览器本地存储（IndexedDB / localStorage）与 PostgreSQL；不同流程的保存位置不同。
- **媒体**：FFmpeg、第三方模型 API，以及可选的 ComfyUI / Blender 工作节点。

| 文档 | 内容 |
| --- | --- |
| [核心页面架构](docs/architecture/core-pages.md) | Auto 与剧集编辑页入口、数据边界、任务生命周期 |
| [Ubuntu 部署指南](docs/DEPLOY_UBUNTU_22_04.md) | PostgreSQL、PM2、Nginx 与生产部署 |
| [MiniMax H3 接入](docs/minimax-h3-web.md) | 自备 ComfyUI 或 Zealman 时如何接入视频工作流 |
| [Blender 白模 worker](docs/WHITEBLOCK_BLENDER_WORKER.md) | 不依赖模型服务的 Mock 验证、CPU 冒烟测试与 GPU 部署 |

```bash
npm test        # 运行测试
npm run build   # 生产构建
```

## 反馈与许可

欢迎在 GitHub Issues 提交问题或建议。反馈生成问题时，请注明使用的入口、模型后端、操作步骤和脱敏后的报错；不要附上密钥、私人剧本或未获授权的素材。

本项目自有代码采用 [PolyForm Noncommercial 1.0.0](LICENSE)：允许个人非商业自用、学习，以及按许可条款修改和分发；商用需另行取得授权。这是**源码公开、限制商用**的许可，并非 OSI 定义的开源许可。第三方组件和素材仍按各自的许可证或授权说明处理。
