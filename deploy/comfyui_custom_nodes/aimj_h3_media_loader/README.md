# H3 Remote Reference Media Loader

This custom node is required only when the public H3 page uses reference video or
reference audio. It downloads the public Vercel Blob URL into ComfyUI's input
directory, decodes video frames and audio with `ffmpeg`, and exposes the types
expected by `MiniMaxH3ReferenceToVideo`.

Install this directory on the machine that runs ComfyUI, not just the AIMJ web
server:

```bash
cd /path/to/ComfyUI
cp -r /path/to/AIMJ/deploy/comfyui_custom_nodes/aimj_h3_media_loader custom_nodes/
command -v ffmpeg
python -c "import cv2, torch; print('media loader dependencies ready')"
```

Restart ComfyUI after copying it. On startup, ComfyUI should list
`AIMJ_LoadRemoteReferenceVideo` and `AIMJ_LoadRemoteReferenceAudio` without an
import error. The public H3 page sends up to three videos and three standalone
audio files to these nodes automatically; no manual workflow rewiring is needed.

The node accepts public HTTPS URLs only, rejects private network targets, caches
downloads below `input/aimj_h3_media/`, and limits one media file to 200MB. A
reference video supplies both `<Video N>` frames and its embedded `<Audio N>`;
an uploaded audio file supplies `<Audio N>` independently.
