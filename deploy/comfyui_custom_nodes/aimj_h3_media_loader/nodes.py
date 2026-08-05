import hashlib
import ipaddress
import os
import socket
import subprocess
import urllib.parse
import urllib.request

import cv2
import torch

import folder_paths


MAX_DOWNLOAD_BYTES = 200 * 1024 * 1024
MAX_VIDEO_FRAMES = 192


def _validate_url(value):
    parsed = urllib.parse.urlparse(value)
    if parsed.scheme != "https" or not parsed.hostname:
        raise ValueError("Reference media must use a public HTTPS URL")
    host = parsed.hostname.lower()
    if host == "localhost" or host.endswith(".localhost"):
        raise ValueError("Local URLs are not allowed")
    for result in socket.getaddrinfo(host, None):
        address = ipaddress.ip_address(result[4][0])
        if address.is_private or address.is_loopback or address.is_link_local or address.is_reserved:
            raise ValueError("Private network URLs are not allowed")
    return parsed


def _download(url, category):
    parsed = _validate_url(url)
    suffix = os.path.splitext(parsed.path)[1].lower() or ".bin"
    media_dir = os.path.join(folder_paths.get_input_directory(), "aimj_h3_media", category)
    os.makedirs(media_dir, exist_ok=True)
    filename = hashlib.sha256(url.encode("utf-8")).hexdigest() + suffix
    destination = os.path.join(media_dir, filename)
    if os.path.isfile(destination) and os.path.getsize(destination) > 0:
        return destination

    request = urllib.request.Request(url, headers={"User-Agent": "AIMJ-H3-MediaLoader/1.0"})
    temporary = destination + ".part"
    try:
        with urllib.request.urlopen(request, timeout=60) as response, open(temporary, "wb") as output:
            content_length = response.headers.get("Content-Length")
            if content_length and int(content_length) > MAX_DOWNLOAD_BYTES:
                raise ValueError("Reference media is larger than 200MB")
            total = 0
            while True:
                chunk = response.read(1024 * 1024)
                if not chunk:
                    break
                total += len(chunk)
                if total > MAX_DOWNLOAD_BYTES:
                    raise ValueError("Reference media is larger than 200MB")
                output.write(chunk)
        os.replace(temporary, destination)
    finally:
        if os.path.exists(temporary):
            os.remove(temporary)
    return destination


def _load_audio(filename):
    command = ["ffmpeg", "-v", "error", "-i", filename, "-f", "f32le", "-ac", "2", "-ar", "44100", "pipe:1"]
    process = subprocess.run(command, capture_output=True, check=False)
    if process.returncode != 0 or not process.stdout:
        message = process.stderr.decode("utf-8", "replace").strip() or "ffmpeg could not decode the audio"
        raise RuntimeError(message)
    samples = torch.frombuffer(bytearray(process.stdout), dtype=torch.float32).clone()
    samples = samples[: (samples.numel() // 2) * 2]
    if not samples.numel():
        raise RuntimeError("The media does not contain decodable audio")
    waveform = samples.reshape(-1, 2).transpose(0, 1).unsqueeze(0)
    return {"waveform": waveform, "sample_rate": 44100}


def _load_video_frames(filename):
    capture = cv2.VideoCapture(filename)
    if not capture.isOpened():
        raise RuntimeError("OpenCV could not decode the reference video")
    total = int(capture.get(cv2.CAP_PROP_FRAME_COUNT))
    if total <= 0:
        capture.release()
        raise RuntimeError("The reference video has no frames")
    frame_count = min(total, MAX_VIDEO_FRAMES)
    indices = [round(index * (total - 1) / max(frame_count - 1, 1)) for index in range(frame_count)]
    frames = []
    for index in indices:
        capture.set(cv2.CAP_PROP_POS_FRAMES, index)
        ok, frame = capture.read()
        if not ok:
            continue
        frames.append(torch.from_numpy(cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)).float().div(255.0))
    capture.release()
    if not frames:
        raise RuntimeError("The reference video has no readable frames")
    return torch.stack(frames)


class AIMJLoadRemoteReferenceVideo:
    CATEGORY = "AIMJ/H3"
    RETURN_TYPES = ("IMAGE", "AUDIO")
    RETURN_NAMES = ("frames", "audio")
    FUNCTION = "load"

    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {"url": ("STRING", {"default": "", "multiline": False})}}

    def load(self, url):
        filename = _download(url, "video")
        return (_load_video_frames(filename), _load_audio(filename))


class AIMJLoadRemoteReferenceAudio:
    CATEGORY = "AIMJ/H3"
    RETURN_TYPES = ("AUDIO",)
    RETURN_NAMES = ("audio",)
    FUNCTION = "load"

    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {"url": ("STRING", {"default": "", "multiline": False})}}

    def load(self, url):
        return (_load_audio(_download(url, "audio")),)


NODE_CLASS_MAPPINGS = {
    "AIMJ_LoadRemoteReferenceVideo": AIMJLoadRemoteReferenceVideo,
    "AIMJ_LoadRemoteReferenceAudio": AIMJLoadRemoteReferenceAudio,
}

NODE_DISPLAY_NAME_MAPPINGS = {
    "AIMJ_LoadRemoteReferenceVideo": "AIMJ Load Remote Reference Video",
    "AIMJ_LoadRemoteReferenceAudio": "AIMJ Load Remote Reference Audio",
}
