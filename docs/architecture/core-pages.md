# 核心页面架构

## 页面入口

- `components/AutoStudio.tsx` 保留 Auto 工作台的默认导出，负责组合页面状态、事件处理和视图。
- `app/project/[projectId]/episode/[episodeId]/page.tsx` 保留 episode 路由页面默认导出，负责步骤切换、数据库状态和制作流程。

## Auto 工作台

- `lib/auto-studio/types.ts`：Auto 页面专用类型，包括项目、角色、场景、道具、镜头和异步任务。
- `lib/auto-studio/constants.ts`：图片风格和页面默认配置。
- `lib/auto-studio/normalization.ts`：持久化数据的字段校验、旧字段兼容、镜头匹配和错误归一化。
- `lib/auto-studio/media.ts`：旧图片代理地址迁移。预览和下载都复用这里的实现。
- `lib/auto-studio/tasks/video.ts`：Auto 视频模型的提交和结果查询地址映射。
- `lib/auto-studio/tasks/audio.ts`：TTS 和口型同步的请求与轮询适配。
- `lib/auto-studio/tasks/polling.ts`：可取消、可超时并保证清理定时器的通用轮询等待；当前供 TTS 和口型同步查询使用。
- `components/auto-studio/MediaPreview.tsx`：图片、视频加载状态和旧图片迁移触发 UI。
- `components/auto-studio/Sidebar.tsx`：Auto 项目切换、主导航和当前项目计数。

## 数据与任务边界

- Auto 项目仍保存于 `aimj:auto-projects` 和 `aimj:auto-projects:active`，公开工作区仍使用 `aimj:auto-workspace-key`。
- episode 镜头资源仍按 episode 动态生成的 `localStorage` key 保存。
- `lib/episode-editor/helpers.ts`：镜头资源迁移、模型兼容、提示词辅助和媒体上传。
- `lib/episode-editor/tasks/video.ts`：episode 视频供应商的接口地址映射。
- `lib/episode-editor/constants.ts`：六个步骤、步骤元数据、编辑选项和草稿类型。
- `components/episode-editor/EpisodeStepViews.tsx`：剧本、角色、场景、分镜和作品步骤的展示组件；业务操作通过回调仍由页面编排。
- `components/episode-editor/EpisodeHeader.tsx`：步骤导航和页面摘要。
- 所有任务仍通过现有 `/api/auto/*`、`/api/public/*` 和供应商 API route 提交与查询。
- 任务状态必须保留任务 ID、开始时间、供应商和结果 URL，页面刷新后才能继续恢复。
- 规范化函数只能补充缺失字段或兼容旧字段，不能删除未知字段或改变已有媒体地址。

## 修改规则

1. 先在对应领域模块定位纯函数、类型或供应商映射，再修改页面入口。
2. 不修改 localStorage key、API 路径、请求字段和轮询时序，除非同时更新兼容测试。
3. 任务轮询必须有取消、过期、网络失败和组件卸载清理路径。
4. UI 拆分时保留现有 class、文案和事件回调；页面组件只负责组装状态。
5. 每个功能变更应配套测试，并单独执行类型检查和生产构建。

## 任务生命周期

- 分析任务：创建后把任务 ID 和开始时间写入 Auto 项目，刷新时从项目恢复并继续查询；完成、失败或取消都会清理任务字段。
- 图片任务：提交后把任务 ID 写入角色、场景或道具，结果查询成功后持久化媒体地址，失败时保留可重试状态。
- 视频任务：镜头保存任务 ID、供应商和开始时间；轮询间隔、停止令牌、24 小时恢复窗口、队列显示和尾帧处理仍由 Auto 页面协调。
- 音频任务：TTS 与口型同步的轮询复用 `pollUntil`，终态错误向上抛出，超时使用既有 `AUDIO_POLL_TIMEOUT` 语义，定时器在终态或取消时清理。
