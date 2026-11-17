# AIMJ 图片生成白模视频：Mock、CPU 冒烟与 GPU 部署

工具入口：`/auto` →「工具」→「图片生成白模视频」。页面接收 1–8 张 PNG/JPG/WEBP/BMP（单张最多 12MB、总计最多 48MB）和不超过 6000 字的提示词；完成后提供 MP4、GLB（网页旋转预览）、OBJ、STL、Blender `.blend`。

## 当前能力边界

`scene_template.py` 是程序化白模模板：按提示词中的场景关键词搭建车辆、人物、站台、建筑立面、树木和道路设施；车辆含底盘、车身分件、车窗、轮毂、灯具、格栅和车门，人物包含头部、面部、躯干与四肢。动画包含车门开合、人物上车、车辆驶离及三段机位；输入图片会嵌入可编辑 `.blend` 工程作为参考。模型仍是可编辑的程序化白模，不是单图 AI 三维重建，无法精确复刻任意图片。

Worker 会检查 Blender 是否生成完整且非空白的每一帧，再由 FFmpeg 编码；若 ffprobe 可用，还会校验视频帧数、分辨率和时长。检查失败的任务会标记为 failed，不再把空视频当成成功结果。

测试阶段白模接口尚未添加登录/账户鉴权。正式向外开放前应恢复身份校验并增加配额/队列保护；Mock 模式仅供联调，返回预置样例文件。

## 第一阶段：网站 Mock（不需要 GPU 或工作节点）

在 AIMJ 网站服务端 `.env.local` 设置：

```env
BLENDER_WORKER_MODE=mock
# 可选：模拟任务耗时，单位毫秒；默认 6500
BLENDER_MOCK_DURATION_MS=6500
```

重启 Next.js 后可从网页完整验证：图片上传、提示词和参数校验、任务创建与轮询、MP4 播放/下载、GLB 旋转预览以及 OBJ/STL/BLEND 下载。Mock 直接使用仓库中的 `deploy/blender_worker/fixtures/` 文件，**不会依据本次上传图片或提示词重新生成内容**；页面会明确标注演示结果。

网站 Mock 与下面的 worker Mock 是两套独立模式。网站 Mock 不访问 Blender worker，也不需要配置 `BLENDER_WORKER_URL` 或 `BLENDER_WORKER_TOKEN`。

## 第二阶段：worker 冒烟验证

Worker 环境变量 `BLENDER_WORKER_MODE` 支持：

| 模式 | 用途 | 是否需要 Blender / GPU | 输出 |
| --- | --- | --- | --- |
| `mock` | 检查 worker HTTP/API、鉴权、任务状态和产物服务 | 都不需要；需放置 fixtures | 预置演示文件，不按输入生成 |
| `cpu_smoke` | 验证 Blender 启动、场景构建、模型导出和 MP4 编码 | 需要 Blender 与 FFmpeg，不需要 GPU | 低分辨率单帧渲染；模型仍由场景模板导出，视频是短静帧，不代表正式成片质量/时长 |
| `gpu` | 正式渲染验证 | 需要 Blender、FFmpeg 和可用的 CUDA/OptiX GPU | 按请求时长和质量渲染真实动画 |

### Worker 安装（Ubuntu）

```bash
sudo apt-get update
sudo apt-get install -y curl xz-utils ffmpeg libgl1 libsm6 libxrender1 libxext6 libxi6 libxxf86vm1 libxfixes3 libxkbcommon0
# 将官方 Linux Blender 解压到 /opt/aimj-blender，确保可执行文件为 /opt/aimj-blender/blender
mkdir -p /opt/aimj-blender-worker /srv/aimj-blender-worker
# 将 deploy/blender_worker/ 整个目录上传到 /opt/aimj-blender-worker/（含 worker.py、scene_template.py、requirements.txt、fixtures/）
/root/miniconda3/bin/python -m venv /opt/aimj-blender-worker/.venv
/opt/aimj-blender-worker/.venv/bin/pip install -r /opt/aimj-blender-worker/requirements.txt
```

### 本机回环测试与冒烟脚本

先用 `cpu_smoke` 验证 CPU 流程，HTTP 只绑定回环地址：

```bash
export BLENDER_WORKER_TOKEN="$(openssl rand -hex 32)"
export BLENDER_WORKER_MODE=cpu_smoke
export BLENDER_BIN=/opt/aimj-blender/blender
export BLENDER_TEMPLATE=/opt/aimj-blender-worker/scene_template.py
export BLENDER_WORKER_DATA=/srv/aimj-blender-worker
export FFMPEG_BIN=/usr/bin/ffmpeg
cd /opt/aimj-blender-worker
/opt/aimj-blender-worker/.venv/bin/uvicorn worker:app --host 127.0.0.1 --port 8765
```

在另一个终端运行仓库的 `deploy/blender_worker/worker_smoke_test.py`。脚本检查健康状态、错误 token 是否被拒绝、上传/任务轮询、五种产物的下载及文件签名：

```bash
export BLENDER_WORKER_TOKEN="与启动 worker 时相同的 token"
python deploy/blender_worker/worker_smoke_test.py --url http://127.0.0.1:8765 --expect-mode cpu_smoke
```

此测试会实际启动一次 CPU 渲染。无需 GPU 的纯 API 验证可把 worker 模式设为 `mock`，并使用 `--expect-mode mock`；正式 GPU 验收需先将 worker 模式设为 `gpu`，再用 `--expect-mode gpu`。不要把 `cpu_smoke` 的静帧结果当成 GPU 正式成片验收。

### systemd 常驻服务

仓库提供 `deploy/blender_worker/aimj-blender-worker.service`。复制到 `/etc/systemd/system/`；创建权限为 600 的 `/etc/aimj-blender-worker.env`，配置 `BLENDER_WORKER_TOKEN`、`BLENDER_WORKER_MODE`、`BLENDER_BIN`、`BLENDER_TEMPLATE`、`BLENDER_WORKER_DATA` 和 `FFMPEG_BIN`。GPU 正式运行时设置 `BLENDER_WORKER_MODE=gpu`；验证 CPU 时临时设为 `cpu_smoke`。然后执行：

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now aimj-blender-worker
sudo systemctl status aimj-blender-worker
```

服务示例监听 `0.0.0.0:8765`，**不要直接将无 TLS 的 HTTP 端口暴露到公网**。只在平台条款允许时，通过 HTTPS 服务入口或 TLS 反向代理暴露；共享 token 只放在服务端，不能使用 `NEXT_PUBLIC_*`。

## AIMJ 网站连接远程 worker

完成 worker 冒烟验证后，在 AIMJ 网站服务端 `.env.local` 设置：

```env
BLENDER_WORKER_MODE=remote
BLENDER_WORKER_URL=https://你的GPU工作节点HTTPS地址
BLENDER_WORKER_TOKEN=与worker环境文件中完全一致的随机密钥
```

重启 Next.js。网站后端代理 worker 状态和产物，不会将 worker token 返回浏览器。若只需测试网站 UI 流程，保持网站端 `BLENDER_WORKER_MODE=mock` 即可，不要切到 `remote`。

## 正式 GPU 质量档位

- 快速预览：854×480、8 samples。
- 标准成片：1280×720、16 samples。
- 视频：24 fps，6/8/10/12 秒可选。
- 模型：GLB、OBJ、STL、Blender `.blend`。

Worker 当前串行渲染，最多接受两个待处理/运行任务；任务状态保存在内存中，worker 重启后未完成任务会丢失。正式运营前应增加持久队列、账户配额和任务回收机制。
