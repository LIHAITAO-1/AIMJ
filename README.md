# 漫剧工坊 (AIMJ)

从 0 到 1 的漫剧制作网页应用：根据小说章节快速完成剧本、人物、场景、音色与视频的一站式工作流。

## 功能概览

- **剧本**：上传 Word/PDF 或粘贴小说内容 → 生成 2000–5000 字漫剧剧本，支持局部编辑与保存
- **人物**：选择漫画风格，按剧本人物生成/上传头像、全身、衣着等多视角形象，同一人物跨章节一致
- **场景**：按剧本生成场景图，同一场景保持一致性
- **音色**：为人物配置专属音色，同一人物音色一致
- **视频**：根据剧本+人物+场景+音色生成运镜脚本与视频（配音、旁白、音效），支持将过程文件与视频保存到本地

## 账户与数据

- 支持注册、登录、注销
- 默认打开当前账户的漫剧列表；新建漫剧即新故事，人物与设定在该漫剧内一致
- 数据与文件当前保存在浏览器本地（IndexedDB + 本地文件）；后续可扩展服务端存储

## 管理员

- 管理员可进入「管理后台」配置多种大模型选型，用于：剧本生成、图像生成（人物/场景）、音频/视频生成等

## 本地运行

```bash
# 安装依赖（需已安装 Node.js）
npm install

# 配置环境变量
cp .env.example .env.local

# 开发
npm run dev
```

浏览器访问 http://localhost:3000

## 技术栈

- Next.js 14 (App Router)、TypeScript、Tailwind CSS
- Dexie (IndexedDB) 做本地持久化
- mammoth 解析 Word，pdfjs-dist 解析 PDF

## 后续接入说明

## 即梦视频 API（已接入调用层）

项目已新增服务端接口 `POST /api/jimeng/video`，支持 4 种模式：

1. 文生视频（text2video）
2. 图生视频-首帧（image2video-first）
3. 图生视频-首尾帧（image2video-first-last）
4. 图生视频-运镜（image2video-camera）

### 配置步骤

1. 复制 `.env.example` 为 `.env.local`
2. 填入你的 `VOLC_ACCESS_KEY_ID`、`VOLC_SECRET_ACCESS_KEY`
3. 通过即梦文档确认并填写各模式 `req_key`（`JIMENG_REQ_KEY_*`）
4. `JIMENG_ACTION_SUBMIT / JIMENG_ACTION_GET_RESULT` 与 `Version` 已默认给出，可用页面“连通性测试”验证
5. `JIMENG_HOST / JIMENG_REGION / JIMENG_SERVICE` 按接口文档填写

签名采用火山引擎 OpenAPI HMAC-SHA256 规则（服务端签名，不在前端暴露密钥）。

## 其他能力后续建议

以下能力仍可继续增强：

1. **剧本生成**：在「剧本」步骤点击「生成漫剧剧本」时，调用管理后台配置的文本大模型 API，约束输出 2000–5000 字并带场景/对白结构。
2. **人物/场景图像**：在「人物」「场景」步骤的生成逻辑中，调用配置的图像大模型（含风格 prompt、一致性 seed/ref 等）。
3. **音色与配音**：在「音色」与「视频」步骤中，对接 TTS/克隆音色 API，按人物绑定 voiceId。
4. **运镜与成片**：根据分镜脚本调用视频生成 API，合成配音、旁白与音效后导出视频；「保存到本地」可打包为 ZIP 或单文件下载。

## Auto 视频配音与口型同步

Auto 分镜生成完成后，会自动提取同场上一镜尾帧作为下一镜参考，并保留当前镜头的场景图和角色图。包含对白的镜头会继续执行 TTS、音频合成和口型同步：

1. 在 `.env.local` 配置 `AUTO_TTS_API_URL`、`AUTO_TTS_MODEL`、`AUTO_TTS_VOICE`。TTS 接口使用 OpenAI `/audio/speech` 兼容请求格式。
2. 服务器需要安装 `ffmpeg`，用于把对白音频合成到视频；也可以通过 `FFMPEG_PATH` 指定可执行文件路径。
3. 配置 `AUTO_LIPSYNC_API_URL` 可接入 MuseTalk、Wav2Lip 等 HTTP 口型同步网关。网关接收 `{ video_url, audio_url }`，返回 `video_url`、`videoUrl` 或 `url`。

没有配置 TTS 时，视频仍然可以正常生成，但不会伪造配音结果；没有配置口型同步时，会回退为 FFmpeg 音频合成，并在分镜结果中标记“未配置口型同步”。

首次使用如需管理员：可在注册后于浏览器开发者工具 → Application → IndexedDB → AIMJ_Manju_DB → users 中，将对应用户的 `isAdmin` 改为 `true`。
