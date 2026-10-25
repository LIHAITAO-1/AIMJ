import hmac, json, os, re, shutil, subprocess, threading, time, uuid
from pathlib import Path
from typing import Annotated
from fastapi import FastAPI, File, Form, Header, HTTPException, UploadFile
from fastapi.responses import FileResponse
from PIL import Image
Image.MAX_IMAGE_PIXELS=40_000_000

ROOT=Path(os.environ.get('BLENDER_WORKER_DATA','/srv/aimj-blender-worker')).resolve()
ROOT.mkdir(parents=True,exist_ok=True)
BLENDER=os.environ.get('BLENDER_BIN','/usr/local/bin/blender')
FFMPEG=os.environ.get('FFMPEG_BIN','/usr/bin/ffmpeg')
TEMPLATE=Path(os.environ.get('BLENDER_TEMPLATE',str(Path(__file__).with_name('scene_template.py')))).resolve()
TOKEN=os.environ.get('BLENDER_WORKER_TOKEN','')
MAX_IMAGES=8; MAX_IMAGE_BYTES=12*1024*1024; MAX_TOTAL_BYTES=48*1024*1024
jobs={}; lock=threading.Lock(); gpu_lock=threading.Lock()
app=FastAPI(title='AIMJ Blender Worker',docs_url=None,redoc_url=None)

def authorize(value):
    if not TOKEN or not hmac.compare_digest(value or '',f'Bearer {TOKEN}'):
        raise HTTPException(401,'Invalid worker authorization')

def run_job(task_id, prompt, image_paths, duration, quality):
    folder=ROOT/task_id; manifest={'prompt':prompt,'images':image_paths,'frames':duration*24,'fps':24,'quality':quality,'seed':int(task_id[:8],16)}
    (folder/'job.json').write_text(json.dumps(manifest,ensure_ascii=False),encoding='utf-8')
    try:
        cmd=[BLENDER,'-b','--python',str(TEMPLATE),'--',str(folder),str(folder/'job.json')]
        acquired=False
        gpu_lock.acquire(); acquired=True
        with lock: jobs[task_id]['status']='processing'; jobs[task_id]['progress']=3
        proc=subprocess.Popen(cmd,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,text=True,bufsize=1)
        log=[]; started=time.time()
        for line in proc.stdout:
            log.append(line.rstrip())
            if len(log)>160: log.pop(0)
            match=re.search(r'Fra:\s*(\d+)',line) or re.search(r'frame_(\d+)\.png',line)
            if match:
                pct=min(97,5+int(match.group(1))*90/manifest['frames'])
                with lock: jobs[task_id]['progress']=int(pct)
        code=proc.wait(timeout=max(900,duration*240))
        gpu_lock.release(); acquired=False
        (folder/'blender.log').write_text('\n'.join(log),encoding='utf-8')
        if code: raise RuntimeError('\n'.join(log[-20:]) or f'Blender exited with {code}')
        frames_dir=folder/'frames'
        encoded=subprocess.run([FFMPEG,'-y','-framerate','24','-start_number','1','-i',str(frames_dir/'frame_%04d.png'),'-c:v','libx264','-preset','medium','-crf','20','-pix_fmt','yuv420p',str(folder/'whiteblock-video.mp4')],capture_output=True,text=True,timeout=max(600,duration*180))
        if encoded.returncode: raise RuntimeError((encoded.stderr or encoded.stdout)[-2500:] or 'FFmpeg video encoding failed')
        shutil.rmtree(frames_dir,ignore_errors=True)
        expected=['whiteblock-video.mp4','model.glb','model.obj','model.stl','scene.blend']
        missing=[name for name in expected if not (folder/name).is_file() or (folder/name).stat().st_size==0]
        if missing: raise RuntimeError('Render missing outputs: '+', '.join(missing))
        with lock: jobs[task_id].update(status='ready',progress=100,files=expected,elapsed=round(time.time()-started,1))
    except Exception as exc:
        if locals().get('acquired',False):
            gpu_lock.release()
        with lock: jobs[task_id].update(status='failed',error=str(exc)[-3500:],progress=0)

@app.get('/health')
def health(): return {'ok':True,'service':'aimj-blender-worker'}

@app.post('/jobs')
async def submit_job(prompt: Annotated[str,Form()], images: Annotated[list[UploadFile],File()], duration: Annotated[int,Form()]=8, quality: Annotated[str,Form()]='standard', authorization: str=Header(default='')):
    authorize(authorization)
    prompt=prompt.strip()
    if not prompt or len(prompt)>6000: raise HTTPException(400,'Prompt must be 1–6000 characters')
    if not 1<=len(images)<=MAX_IMAGES: raise HTTPException(400,f'Upload 1–{MAX_IMAGES} reference images')
    if duration not in (6,8,10,12): raise HTTPException(400,'Duration must be 6, 8, 10 or 12 seconds')
    if quality not in ('draft','standard'): raise HTTPException(400,'Invalid quality')
    task_id=uuid.uuid4().hex
    expired=[]
    with lock:
        for old_id,old_job in list(jobs.items()):
            if old_job['status'] in {'ready','failed'} and time.time()-old_job.get('created',time.time())>86400:
                jobs.pop(old_id,None); expired.append(old_id)
        active=sum(1 for item in jobs.values() if item['status'] in {'queued','processing'})
        if active >= 2: raise HTTPException(429,'GPU 工作节点繁忙，请稍后再提交')
        jobs[task_id]={'status':'queued','progress':0,'created':time.time(),'files':[]}
    for old_id in expired: shutil.rmtree(ROOT/old_id,ignore_errors=True)
    folder=ROOT/task_id; folder.mkdir(mode=0o700)
    paths=[]; total=0
    try:
        for i, upload in enumerate(images,1):
            content=await upload.read(MAX_IMAGE_BYTES+1)
            if not content or len(content)>MAX_IMAGE_BYTES: raise HTTPException(413,'Each image must be no larger than 12 MB')
            total+=len(content)
            if total>MAX_TOTAL_BYTES: raise HTTPException(413,'Total image upload exceeds 48 MB')
            src=folder/f'input-{i}'
            src.write_bytes(content)
            try:
                with Image.open(src) as image: image.verify()
            except Exception: raise HTTPException(400,f'Image {i} is not a valid image')
            ext=(Path(upload.filename or '').suffix.lower())
            if ext not in ('.png','.jpg','.jpeg','.webp','.bmp'): ext='.img'
            named=folder/f'reference-{i}{ext}'; src.rename(named); paths.append(str(named))
        threading.Thread(target=run_job,args=(task_id,prompt,paths,duration,quality),daemon=True).start()
        return {'ok':True,'taskId':task_id,'status':'queued'}
    except Exception:
        with lock: jobs.pop(task_id,None)
        shutil.rmtree(folder,ignore_errors=True); raise

@app.get('/jobs/{task_id}')
def get_job(task_id: str, authorization: str=Header(default='')):
    authorize(authorization)
    if not re.fullmatch(r'[a-f0-9]{32}',task_id): raise HTTPException(400,'Invalid task id')
    with lock: job=jobs.get(task_id)
    if not job: raise HTTPException(404,'Job not found (worker may have restarted)')
    return {'ok':True,'taskId':task_id,**job}

@app.get('/jobs/{task_id}/files/{filename}')
def get_file(task_id: str,filename: str, authorization: str=Header(default='')):
    authorize(authorization)
    if not re.fullmatch(r'[a-f0-9]{32}',task_id): raise HTTPException(400,'Invalid task id')
    if filename not in {'whiteblock-video.mp4','model.glb','model.obj','model.stl','scene.blend'}: raise HTTPException(404,'File not found')
    with lock: job=jobs.get(task_id)
    if not job or job.get('status')!='ready' or filename not in job.get('files',[]): raise HTTPException(404,'File not ready')
    path=ROOT/task_id/filename
    media={'mp4':'video/mp4','glb':'model/gltf-binary','obj':'text/plain','stl':'model/stl','blend':'application/octet-stream'}[filename.rsplit('.',1)[-1]]
    return FileResponse(path,media_type=media,filename=filename)
