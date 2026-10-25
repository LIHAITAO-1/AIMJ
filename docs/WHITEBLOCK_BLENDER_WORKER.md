# AIMJ Blender 白模 GPU 工作节点

工具入口：`/auto` →「工具」→「图片生成白模视频」。页面最多接收 8 张 PNG/JPG/WEBP/BMP 图片（单张 12MB、总计 48MB）、6000 字提示词；完成后显示 MP4 与可下载的 GLB/OBJ/STL/BLEND，GLB 支持网页旋转预览。

## 当前能力边界
`scene_template.py` 是程序化白模模板：根据提示词中的场景关键词搭建简化的几何体/车辆/人物/站台，带车门开合、人物上车、车辆驶离及三段机位切换；输入图片嵌入可编辑 `.blend` 工程作为参考图。**它不是单图 AI 三维重建/摄影测量，当前几何不会精确复刻图片。**如需高精度从图像重建，需要额外接入专门的 image-to-3D 推理模型。

## GPU 节点
在已启用 RTX 5090 的 Ubuntu 实例上配置。当前 GPU 环境已验证 Blender **5.2.3 LTS** 可检测 RTX 5090 的 CUDA/OptiX 设备并渲染白模；还需系统 FFmpeg 对 PNG 帧进行 MP4 编码。

```bash
sudo apt-get update
sudo apt-get install -y curl xz-utils ffmpeg libgl1 libsm6 libxrender1 libxext6 libxi6 libxxf86vm1 libxfixes3 libxkbcommon0
# 将官方 Linux Blender 5.2.3 LTS 解压到 /opt/aimj-blender，确保可执行文件是 /opt/aimj-blender/blender
mkdir -p /opt/aimj-blender-worker /srv/aimj-blender-worker
# 将 deploy/blender_worker/ 下的 worker.py、scene_template.py、requirements.txt 上传到 /opt/aimj-blender-worker/
/root/miniconda3/bin/python -m venv /opt/aimj-blender-worker/.venv
/opt/aimj-blender-worker/.venv/bin/pip install -r /opt/aimj-blender-worker/requirements.txt
```

### 本地回环测试
先用以下命令验证 worker（端口仅绑定本机回环，不对公网开放）：

```bash
export BLENDER_WORKER_TOKEN="$(openssl rand -hex 32)"
export BLENDER_BIN=/opt/aimj-blender/blender
export BLENDER_TEMPLATE=/opt/aimj-blender-worker/scene_template.py
export BLENDER_WORKER_DATA=/srv/aimj-blender-worker
export FFMPEG_BIN=/usr/bin/ffmpeg
cd /opt/aimj-blender-worker
/opt/aimj-blender-worker/.venv/bin/uvicorn worker:app --host 127.0.0.1 --port 8765
```

### systemd 常驻服务
仓库提供 `deploy/blender_worker/aimj-blender-worker.service`。将它复制到 `/etc/systemd/system/`；创建权限为 600 的 `/etc/aimj-blender-worker.env`，配置 `BLENDER_WORKER_TOKEN`、`BLENDER_BIN`、`BLENDER_TEMPLATE`、`BLENDER_WORKER_DATA`、`FFMPEG_BIN`。然后执行：

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now aimj-blender-worker
sudo systemctl status aimj-blender-worker
```

systemd 示例监听 `0.0.0.0:8765`，**不要裸露 HTTP 端口**。仅在平台/云服务条款允许的情况下，经带 HTTPS 的服务入口或 TLS 反向代理暴露。AutoDL 映射服务的访问域名和是否允许供网站用户调用，需要在控制台/条款中确认；不要把平台专属服务地址转发给不允许的第三方。共享 token 只放服务端，绝不放 `NEXT_PUBLIC_*`。

## AIMJ 网站服务器配置
在部署 AIMJ 的服务端 `.env.local`（不要提交仓库）设置：

```env
BLENDER_WORKER_URL=https://你的GPU工作节点HTTPS地址
BLENDER_WORKER_TOKEN=与GPU节点环境文件中完全一致的随机密钥
```

然后重启 Next.js。提交 API `/api/auto/whiteblock` 只允许已登录且有效的 AIMJ 账户，文件和状态都通过 AIMJ 服务端代理，不会向浏览器暴露 worker token。

## 质量与格式
- 快速预览：854×480、8 samples。
- 标准成片：1280×720、16 samples。
- 视频：24 fps，6/8/10/12 秒可选。
- 模型：GLB（网页预览）、OBJ、STL、Blender `.blend`。

单张 RTX 卡串行渲染，最多允许两个待处理/运行任务。任务状态目前保存在 worker 内存，worker 重启后未完成任务状态会丢失；正式运营建议加数据库/队列与按账户配额。
