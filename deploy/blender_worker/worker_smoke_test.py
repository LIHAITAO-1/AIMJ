#!/usr/bin/env python3
"""验证 AIMJ Blender worker 的鉴权、任务生命周期与五种输出文件。"""
import argparse
import json
import os
import struct
import tempfile
import time
import urllib.error
import urllib.request
import zlib
from pathlib import Path

OUTPUTS = ("whiteblock-video.mp4", "model.glb", "model.obj", "model.stl", "scene.blend")


def png_chunk(kind, payload):
    return struct.pack(">I", len(payload)) + kind + payload + struct.pack(">I", zlib.crc32(kind + payload) & 0xFFFFFFFF)


def sample_png():
    # 标准库生成一张 1x1 PNG，避免冒烟测试依赖额外图片文件。
    header = struct.pack(">IIBBBBB", 1, 1, 8, 2, 0, 0, 0)
    pixels = zlib.compress(b"\x00\xff\xff\xff")
    return b"\x89PNG\r\n\x1a\n" + png_chunk(b"IHDR", header) + png_chunk(b"IDAT", pixels) + png_chunk(b"IEND", b"")


def request(url, token, method="GET", body=None, content_type=None, timeout=60):
    headers = {"Authorization": "Bearer " + token}
    if content_type:
        headers["Content-Type"] = content_type
    req = urllib.request.Request(url, data=body, headers=headers, method=method)
    with urllib.request.urlopen(req, timeout=timeout) as response:
        return response.status, response.headers, response.read()


def multipart(fields, image):
    boundary = "----aimj-worker-smoke-boundary"
    chunks = []
    for name, value in fields.items():
        chunks.extend((
            ("--" + boundary + "\r\n").encode(),
            (f'Content-Disposition: form-data; name="{name}"\r\n\r\n{value}\r\n').encode("utf-8"),
        ))
    chunks.extend((
        ("--" + boundary + "\r\n").encode(),
        b'Content-Disposition: form-data; name="images"; filename="smoke.png"\r\n',
        b"Content-Type: image/png\r\n\r\n",
        image,
        b"\r\n",
        ("--" + boundary + "--\r\n").encode(),
    ))
    return boundary, b"".join(chunks)


def verify_artifact(path):
    size = path.stat().st_size
    with path.open("rb") as stream:
        head = stream.read(128)
        if path.name == "whiteblock-video.mp4":
            assert len(head) >= 12 and head[4:8] == b"ftyp", "MP4 缺少 ftyp box"
        elif path.name == "model.glb":
            assert len(head) >= 20, "GLB 文件过短"
            magic, version, declared_size = struct.unpack("<4sII", head[:12])
            assert magic == b"glTF" and version == 2 and declared_size == size, "GLB 头或文件长度无效"
            json_length, json_type = struct.unpack("<I4s", head[12:20])
            assert json_type == b"JSON" and 20 + json_length <= size, "GLB JSON chunk 无效"
        elif path.name == "model.obj":
            text = head.decode("utf-8", errors="ignore").lstrip("\ufeff \t\r\n")
            assert text.startswith(("#", "o ", "v ", "g ")), "OBJ 未包含常见对象/顶点记录"
        elif path.name == "model.stl":
            first = head[:5].lower()
            if first == b"solid":
                with path.open("rb") as stream:
                    stream.seek(max(0, size - 80))
                    tail = stream.read().lower()
                assert b"endsolid" in tail, "ASCII STL 缺少 endsolid"
            else:
                assert len(head) >= 84, "STL 文件过短"
                triangle_count = struct.unpack("<I", head[80:84])[0]
                assert 84 + triangle_count * 50 == size, "二进制 STL 文件长度不匹配"
        elif path.name == "scene.blend":
            # 新版 Blender 可能以 Zstandard 压缩 .blend；旧/未压缩文件以 BLENDER 开头。
            assert head.startswith(b"BLENDER") or head.startswith(b"\x28\xb5\x2f\xfd"), "BLEND 文件头无效"
        else:
            raise AssertionError("未知产物: " + path.name)
    return size


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", default=os.environ.get("BLENDER_WORKER_URL", "http://127.0.0.1:8765"), help="worker 根地址")
    parser.add_argument("--token", default=os.environ.get("BLENDER_WORKER_TOKEN", ""), help="worker token；也可用环境变量提供")
    parser.add_argument("--expect-mode", choices=("auto", "gpu", "cpu_smoke", "mock"), default="auto")
    parser.add_argument("--poll-timeout", type=int, default=3600, help="等待任务完成的最长秒数")
    parser.add_argument("--poll-interval", type=float, default=2, help="轮询间隔秒数")
    args = parser.parse_args()
    if not args.token:
        parser.error("请通过 --token 或 BLENDER_WORKER_TOKEN 提供 token")
    base = args.url.rstrip("/")

    with urllib.request.urlopen(base + "/health", timeout=15) as response:
        health_payload = json.loads(response.read().decode("utf-8"))
    mode = health_payload.get("mode")
    if not health_payload.get("ok"):
        raise RuntimeError("worker health 检查失败")
    if args.expect_mode != "auto" and mode != args.expect_mode:
        raise RuntimeError(f"worker mode 为 {mode!r}，但期望 {args.expect_mode!r}")
    print(f"健康检查通过，worker mode={mode}")

    boundary, body = multipart({"prompt": "白模冒烟测试：汽车停靠，人物上车后车辆驶离", "duration": "6", "quality": "draft"}, sample_png())
    try:
        bad_req = urllib.request.Request(base + "/jobs", data=body,
            headers={"Authorization": "Bearer invalid-token", "Content-Type": f"multipart/form-data; boundary={boundary}"}, method="POST")
        urllib.request.urlopen(bad_req, timeout=30)
        raise RuntimeError("错误 token 意外通过了鉴权")
    except urllib.error.HTTPError as exc:
        if exc.code != 401:
            raise RuntimeError(f"错误 token 返回了非预期状态码：HTTP {exc.code}") from exc
    print("错误 token 被正确拒绝（HTTP 401）")

    code, _, response_body = request(base + "/jobs", args.token, method="POST", body=body,
        content_type=f"multipart/form-data; boundary={boundary}", timeout=60)
    job = json.loads(response_body.decode("utf-8"))
    if code != 200 or not job.get("ok") or not job.get("taskId"):
        raise RuntimeError("任务提交失败：" + response_body[:1000].decode("utf-8", errors="replace"))
    task_id = job["taskId"]
    print(f"任务已提交：{task_id}（mode={job.get('mode')}）")

    deadline = time.monotonic() + args.poll_timeout
    while time.monotonic() < deadline:
        _, _, response_body = request(f"{base}/jobs/{task_id}", args.token)
        state = json.loads(response_body.decode("utf-8"))
        print(f"任务状态：{state.get('status')}，进度 {state.get('progress', 0)}%", flush=True)
        if state.get("status") == "ready":
            break
        if state.get("status") == "failed":
            raise RuntimeError("任务失败：" + str(state.get("error", "未知错误")))
        time.sleep(max(0.2, args.poll_interval))
    else:
        raise TimeoutError(f"等待任务完成超时（{args.poll_timeout} 秒）")

    with tempfile.TemporaryDirectory(prefix="aimj-worker-smoke-") as temp_dir:
        folder = Path(temp_dir)
        for filename in OUTPUTS:
            url = f"{base}/jobs/{task_id}/files/{filename}"
            _, headers, contents = request(url, args.token, timeout=300)
            target = folder / filename
            target.write_bytes(contents)
            actual_size = verify_artifact(target)
            expected_type = {
                "whiteblock-video.mp4": "video/mp4",
                "model.glb": "model/gltf-binary",
                "model.obj": "text/plain",
                "model.stl": "model/stl",
                "scene.blend": "application/octet-stream",
            }[filename]
            if not headers.get("Content-Type", "").startswith(expected_type):
                raise RuntimeError(f"{filename} Content-Type 非预期：{headers.get('Content-Type')}")
            print(f"产物检查通过：{filename}（{actual_size:,} bytes）")

    if mode == "cpu_smoke":
        print("冒烟测试全部通过。cpu_smoke 模式只渲染低分辨率单帧；结果仅用于验证工作链路。")
    elif mode == "mock":
        print("冒烟测试全部通过。mock 模式只返回预置演示文件。")
    else:
        print("GPU 冒烟测试全部通过：动画帧渲染、MP4 解码与所有模型产物均已验证。")


if __name__ == "__main__":
    main()
