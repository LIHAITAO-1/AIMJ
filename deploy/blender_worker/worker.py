import hmac
import json
import os
import re
import shutil
import subprocess
import threading
import time
import uuid
from collections import deque
from pathlib import Path
from typing import Annotated

from fastapi import FastAPI, File, Form, Header, HTTPException, UploadFile
from fastapi.responses import FileResponse, JSONResponse
from PIL import Image, ImageStat

Image.MAX_IMAGE_PIXELS = 40_000_000
ROOT = Path(os.environ.get("BLENDER_WORKER_DATA", "/srv/aimj-blender-worker")).resolve()
ROOT.mkdir(parents=True, exist_ok=True)
BLENDER = os.environ.get("BLENDER_BIN", "/usr/local/bin/blender")
FFMPEG = os.environ.get("FFMPEG_BIN", "/usr/bin/ffmpeg")
TEMPLATE = Path(os.environ.get("BLENDER_TEMPLATE", str(Path(__file__).with_name("scene_template.py")))).resolve()
FIXTURES = Path(os.environ.get("BLENDER_MOCK_FIXTURES", str(Path(__file__).with_name("fixtures")))).resolve()
TOKEN = os.environ.get("BLENDER_WORKER_TOKEN", "")
MODE = os.environ.get("BLENDER_WORKER_MODE", "gpu").strip().lower()
MAX_IMAGES = 8
MAX_IMAGE_BYTES = 12 * 1024 * 1024
MAX_TOTAL_BYTES = 48 * 1024 * 1024
OUTPUT_FILES = ["whiteblock-video.mp4", "model.glb", "model.obj", "model.stl", "scene.blend"]
jobs: dict[str, dict] = {}
lock = threading.Lock()
render_lock = threading.Lock()
app = FastAPI(title="AIMJ Blender Worker", docs_url=None, redoc_url=None)


def authorize(value: str) -> None:
    if not TOKEN or not hmac.compare_digest(value or "", f"Bearer {TOKEN}"):
        raise HTTPException(401, "Invalid worker authorization")


def update_progress(task_id: str, progress: int) -> None:
    with lock:
        if task_id in jobs:
            jobs[task_id]["progress"] = min(98, max(0, progress))


def copy_mock_outputs(folder: Path) -> None:
    missing = [name for name in OUTPUT_FILES if not (FIXTURES / name).is_file()]
    if missing:
        raise RuntimeError("Mock fixture files are missing: " + ", ".join(missing))
    for name in OUTPUT_FILES:
        shutil.copy2(FIXTURES / name, folder / name)


def run_blender(task_id: str, folder: Path, manifest: dict, timeout: int) -> list[str]:
    command = [BLENDER, "-b", "--python", str(TEMPLATE), "--", str(folder), str(folder / "job.json")]
    log: deque[str] = deque(maxlen=240)
    proc = subprocess.Popen(command, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, bufsize=1)

    def collect_output() -> None:
        if proc.stdout is None:
            return
        for line in proc.stdout:
            line = line.rstrip()
            log.append(line)
            match = re.search(r"Fra:\s*(\d+)", line) or re.search(r"frame_(\d+)\.png", line)
            if match and manifest["frames"] > 0:
                update_progress(task_id, 8 + int(int(match.group(1)) / manifest["frames"] * 78))

    reader = threading.Thread(target=collect_output, daemon=True)
    reader.start()
    try:
        code = proc.wait(timeout=timeout)
    except subprocess.TimeoutExpired:
        proc.kill()
        proc.wait()
        raise TimeoutError(f"Blender timed out after {timeout} seconds")
    finally:
        reader.join(timeout=10)
    if proc.stdout:
        proc.stdout.close()
    (folder / "blender.log").write_text("\n".join(log), encoding="utf-8")
    if code:
        raise RuntimeError("\n".join(log)[-3500:] or f"Blender exited with {code}")
    return list(log)


def validate_rendered_frames(folder: Path, expected_frames: int) -> list[Path]:
    frames_dir = folder / "frames"
    frame_paths = [frames_dir / f"frame_{index:04d}.png" for index in range(1, expected_frames + 1)]
    missing = [path.name for path in frame_paths if not path.is_file() or path.stat().st_size == 0]
    if missing:
        raise RuntimeError("Blender 未生成全部动画帧，缺少：" + ", ".join(missing[:12]))

    for path in frame_paths:
        try:
            with Image.open(path) as image:
                image.verify()
            with Image.open(path) as image:
                gray = image.convert("L")
                mean = ImageStat.Stat(gray).mean[0]
                deviation = ImageStat.Stat(gray).stddev[0]
                if mean < 8 or deviation < 1.5:
                    raise RuntimeError(f"渲染帧为空白或近乎全黑：{path.name}（亮度 {mean:.1f}，对比度 {deviation:.1f}）")
        except RuntimeError:
            raise
        except Exception as exc:
            raise RuntimeError(f"渲染帧无法读取：{path.name}: {exc}") from exc
    return frame_paths


def verify_encoded_video(path: Path, expected_frames: int, timeout: int) -> None:
    ffprobe = os.environ.get("FFPROBE_BIN", str(Path(FFMPEG).with_name("ffprobe")))
    if Path(ffprobe).is_file():
        result = subprocess.run(
            [ffprobe, "-v", "error", "-count_frames", "-select_streams", "v:0",
             "-show_entries", "stream=nb_read_frames,width,height,duration",
             "-of", "json", str(path)],
            capture_output=True, text=True, timeout=min(timeout, 120),
        )
        if result.returncode:
            raise RuntimeError("生成的视频无法解析：" + (result.stderr or result.stdout)[-2000:])
        try:
            streams = json.loads(result.stdout).get("streams", [])
            stream = streams[0]
            actual_frames = int(stream.get("nb_read_frames", 0))
            if actual_frames != expected_frames or int(stream.get("width", 0)) < 1 or int(stream.get("height", 0)) < 1:
                raise ValueError(f"视频帧数/分辨率不正确，期望 {expected_frames} 帧，实际 {actual_frames} 帧")
            if float(stream.get("duration", 0)) <= 0:
                raise ValueError("视频时长为零")
        except (ValueError, IndexError, TypeError, KeyError) as exc:
            raise RuntimeError(f"生成的视频没有有效画面：{exc}") from exc
        return

    result = subprocess.run(
        [FFMPEG, "-v", "error", "-i", str(path), "-f", "null", "-"],
        capture_output=True, text=True, timeout=min(timeout, 180),
    )
    if result.returncode:
        raise RuntimeError("生成的视频解码失败：" + (result.stderr or result.stdout)[-2000:])


def encode_video(folder: Path, frames: int, duration: int, timeout: int) -> None:
    frames_dir = folder / "frames"
    validate_rendered_frames(folder, frames)
    first_frame = frames_dir / "frame_0001.png"
    if frames == 1:
        command = [FFMPEG, "-y", "-loop", "1", "-framerate", "24", "-i", str(first_frame), "-t", "2"]
    else:
        command = [FFMPEG, "-y", "-framerate", "24", "-start_number", "1", "-i", str(frames_dir / "frame_%04d.png")]
    command += ["-frames:v", str(48 if frames == 1 else frames), "-an", "-c:v", "libx264", "-preset", "medium", "-crf", "20", "-pix_fmt", "yuv420p", "-movflags", "+faststart", str(folder / "whiteblock-video.mp4")]
    result = subprocess.run(command, capture_output=True, text=True, timeout=timeout)
    if result.returncode:
        raise RuntimeError((result.stderr or result.stdout)[-3500:] or "FFmpeg video encoding failed")
    video = folder / "whiteblock-video.mp4"
    if not video.is_file() or video.stat().st_size < 1024:
        raise RuntimeError("FFmpeg 生成的视频文件为空或不完整")
    verify_encoded_video(video, 48 if frames == 1 else frames, timeout)
    shutil.rmtree(frames_dir, ignore_errors=True)


def run_job(task_id: str, prompt: str, image_paths: list[str], duration: int, quality: str) -> None:
    folder = ROOT / task_id
    render_mode = MODE
    smoke = render_mode == "cpu_smoke"
    frame_count = 1 if smoke else duration * 24
    manifest = {"prompt": prompt, "images": image_paths, "frames": frame_count, "fps": 24,
                "quality": "draft" if smoke else quality, "render_mode": render_mode,
                "seed": int(task_id[:8], 16)}
    (folder / "job.json").write_text(json.dumps(manifest, ensure_ascii=False), encoding="utf-8")
    started = time.time()
    try:
        if render_mode == "mock":
            update_progress(task_id, 25)
            time.sleep(max(0, int(os.environ.get("BLENDER_MOCK_DURATION_MS", "900"))) / 1000)
            copy_mock_outputs(folder)
        elif render_mode in {"gpu", "cpu_smoke"}:
            with render_lock:
                with lock:
                    jobs[task_id].update(status="processing", progress=5, mode=render_mode)
                timeout = max(900, duration * (60 if smoke else 240))
                run_blender(task_id, folder, manifest, timeout)
                update_progress(task_id, 88)
                encode_video(folder, frame_count, duration, max(600, duration * 180))
        else:
            raise RuntimeError("BLENDER_WORKER_MODE must be gpu, cpu_smoke or mock")
        missing = [name for name in OUTPUT_FILES if not (folder / name).is_file() or (folder / name).stat().st_size == 0]
        if missing:
            raise RuntimeError("Generated files are missing: " + ", ".join(missing))
        with lock:
            jobs[task_id].update(status="ready", progress=100, files=OUTPUT_FILES, mode=render_mode,
                                 elapsed=round(time.time() - started, 1))
    except Exception as exc:
        with lock:
            jobs[task_id].update(status="failed", error=str(exc)[-3500:], progress=0, mode=render_mode)


@app.get("/health")
def health():
    return {"ok": True, "service": "aimj-blender-worker", "mode": MODE}


@app.post("/jobs")
async def submit_job(prompt: Annotated[str, Form()], images: Annotated[list[UploadFile], File()],
                    duration: Annotated[int, Form()] = 8, quality: Annotated[str, Form()] = "standard",
                    authorization: str = Header(default="")):
    authorize(authorization)
    prompt = prompt.strip()
    if not prompt or len(prompt) > 6000:
        raise HTTPException(400, "Prompt must be 1-6000 characters")
    if not 1 <= len(images) <= MAX_IMAGES:
        raise HTTPException(400, f"Upload 1-{MAX_IMAGES} reference images")
    if duration not in (6, 8, 10, 12):
        raise HTTPException(400, "Duration must be 6, 8, 10 or 12 seconds")
    if quality not in ("draft", "standard"):
        raise HTTPException(400, "Invalid quality")
    if MODE not in {"gpu", "cpu_smoke", "mock"}:
        raise HTTPException(503, "Worker mode is not configured")

    task_id = uuid.uuid4().hex
    expired = []
    with lock:
        for old_id, old_job in list(jobs.items()):
            if old_job["status"] in {"ready", "failed"} and time.time() - old_job.get("created", time.time()) > 86400:
                jobs.pop(old_id, None)
                expired.append(old_id)
        active = sum(1 for item in jobs.values() if item["status"] in {"queued", "processing"})
        if active >= 2:
            raise HTTPException(429, "GPU worker is busy; try again shortly")
        jobs[task_id] = {"status": "queued", "progress": 0, "created": time.time(), "files": [], "mode": MODE}
    for old_id in expired:
        shutil.rmtree(ROOT / old_id, ignore_errors=True)

    folder = ROOT / task_id
    folder.mkdir(mode=0o700)
    image_paths: list[str] = []
    total = 0
    try:
        for index, upload in enumerate(images, 1):
            content = await upload.read(MAX_IMAGE_BYTES + 1)
            if not content or len(content) > MAX_IMAGE_BYTES:
                raise HTTPException(413, "Each image must be no larger than 12 MB")
            total += len(content)
            if total > MAX_TOTAL_BYTES:
                raise HTTPException(413, "Total image upload exceeds 48 MB")
            src = folder / f"input-{index}"
            src.write_bytes(content)
            try:
                with Image.open(src) as image:
                    image.verify()
            except Exception as exc:
                raise HTTPException(400, f"Image {index} is not a valid image") from exc
            ext = Path(upload.filename or "").suffix.lower()
            if ext not in (".png", ".jpg", ".jpeg", ".webp", ".bmp"):
                ext = ".img"
            named = folder / f"reference-{index}{ext}"
            src.rename(named)
            image_paths.append(str(named))
        threading.Thread(target=run_job, args=(task_id, prompt, image_paths, duration, quality), daemon=True).start()
        return {"ok": True, "taskId": task_id, "status": "queued", "mode": MODE}
    except Exception:
        with lock:
            jobs.pop(task_id, None)
        shutil.rmtree(folder, ignore_errors=True)
        raise


@app.get("/jobs/{task_id}")
def get_job(task_id: str, authorization: str = Header(default="")):
    authorize(authorization)
    if not re.fullmatch(r"[a-f0-9]{32}", task_id):
        raise HTTPException(400, "Invalid task id")
    with lock:
        job = jobs.get(task_id)
        if job is None:
            raise HTTPException(404, "Job not found; the worker may have restarted")
        return JSONResponse({"ok": True, "taskId": task_id, **job})


@app.get("/jobs/{task_id}/files/{filename}")
def get_file(task_id: str, filename: str, authorization: str = Header(default="")):
    authorize(authorization)
    if not re.fullmatch(r"[a-f0-9]{32}", task_id):
        raise HTTPException(400, "Invalid task id")
    if filename not in set(OUTPUT_FILES):
        raise HTTPException(404, "File not found")
    with lock:
        job = jobs.get(task_id)
    if not job or job.get("status") != "ready" or filename not in job.get("files", []):
        raise HTTPException(404, "File not ready")
    media = {"mp4": "video/mp4", "glb": "model/gltf-binary", "obj": "text/plain", "stl": "model/stl", "blend": "application/octet-stream"}[filename.rsplit(".", 1)[-1]]
    return FileResponse(ROOT / task_id / filename, media_type=media, filename=filename)
