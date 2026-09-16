# MiniMax H3 网站接入

网站通过 Next.js 服务端代理调用 AutoDL Zealman 控制面板 API，不需要在浏览器暴露 ComfyUI 端口。

## Zealman v9.26 接入（推荐）

在 Zealman 面板的“API生成”中确认 H3 工作流已经导入并保存，然后配置：

```env
MINIMAX_H3_ZEALMAN_URL=https://你的Zealman面板地址:8443
MINIMAX_H3_ZEALMAN_WORKFLOW_TEXT2VIDEO=U03-minimax_h3_light2v-文生视频加速版API-V2
MINIMAX_H3_ZEALMAN_WORKFLOW_IMAGE2VIDEO=U02-minimax_h3_图生视频基础版-V2
MINIMAX_H3_ZEALMAN_WORKFLOW_IMAGE2VIDEO_FIRST_LAST=U02-minimax_h3_图生视频基础版-V2
MINIMAX_H3_ZEALMAN_WORKFLOW_IMAGE2VIDEO_CAMERA=U02-minimax_h3_图生视频基础版-V2
MINIMAX_H3_ZEALMAN_WORKFLOW_REFERENCE2VIDEO=U06-9图版API-V5
# 可选：Auto 设置中选择“导演台”时使用。名称必须与 Zealman 工作流 ID 完全一致。
MINIMAX_H3_ZEALMAN_WORKFLOW_DIRECTOR=U10-DaSiWa-MiniMaxH3-MythicAlchemy-v16导演台
```

导演台是独立的可选 H3 工作流。未配置 `MINIMAX_H3_ZEALMAN_WORKFLOW_DIRECTOR` 时，Auto 默认仍使用标准 H3；在 Auto 的“生成配置”中选择“导演台”后才会提交到该工作流。

服务端会调用 `/api/workflow/generate`，用 `/api/workflow/result` 轮询，并把结果继续通过网站自己的 `/api/public/h3/video/file` 播放。H3 重模型任务完成后会调用面板的显存清理接口。

`MINIMAX_H3_COMFYUI_URL` 仍保留用于旧版直连 ComfyUI 的回退方案；配置 Zealman URL 后优先走 Zealman API。

1. 在 AutoDL ComfyUI 中分别打开 H3 工作流，使用菜单保存 **API 格式** JSON。至少导出文生视频工作流；要使用图生视频和首尾帧，再导出对应工作流。
2. 把 JSON 文件放到运行网站的服务器，例如 `deploy/workflows/`。
   如果文件在本地电脑，可先复制到网站服务器：

```bash
scp MiniMax-H3-text-to-video-api.json user@叮咛短剧服务器:/var/www/AIMJ/deploy/workflows/
```

   目标目录不存在时先执行 `mkdir -p /var/www/AIMJ/deploy/workflows`。注意：AutoDL 上保存的普通 ComfyUI 工作流不是 API Format，必须重新使用“导出 API 格式”保存。
3. 在网站服务端 `.env` 配置：

```env
MINIMAX_H3_COMFYUI_URL=https://你的AutoDL-8188公网映射地址
MINIMAX_H3_WORKFLOW_TEXT2VIDEO=deploy/workflows/MiniMax-H3-text-to-video-api.json
MINIMAX_H3_WORKFLOW_IMAGE2VIDEO=deploy/workflows/MiniMax-H3-image-to-video-api.json
MINIMAX_H3_WORKFLOW_REFERENCE2VIDEO=deploy/workflows/MiniMax-H3-reference-to-video-api.json
```

如果网站和 AutoDL 不在同一内网，建议使用带认证的 HTTPS 反向代理或 SSH 隧道。不要把原始 ComfyUI 端口直接开放给公网。

配置完成后重启 Next.js，在项目的“制作 / 视频”面板选择 `MiniMax H3 (本地 RTX 4090)`。任务会进入 ComfyUI 队列，网站自动轮询并通过自己的媒体代理播放结果。

工作流 API JSON 中需要保留 H3 prompt 节点（`prompt` 或 `text` 输入）以及图生视频需要的 `LoadImage` 节点。若工作流包含 `width`、`height`、`num_frames`、`fps` 或 `seed` 输入，网站会自动写入镜头参数；H3 时长统一限制为官方支持的 4-15 秒，具体输出尺寸仍以工作流节点限制为准。
