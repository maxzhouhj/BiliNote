# 项目目录与主要代码逻辑

更新日期：2026-12-02。

## 目标与当前状态

BiliNote 将平台视频或本地音视频转换成结构化笔记：下载/字幕提取 → 转写 → LLM 总结 → 截图与链接处理 → 持久化 → 前端展示。另有笔记问答、浏览器扩展和 Tauri 桌面包装。

本文件是首版导航，不代表所有平台、转写引擎、问答或打包路径都已做端到端验证。笔记服务与线程池入口已读取源码核对；其余模块用于定位，改动前仍须读取目标实现。

## 目录和入口

以下路径均相对于仓库根目录 `D:\Project\BiliNote`。

| 路径 | 职责与主要入口 |
| --- | --- |
| [backend/main.py](../../backend/main.py) | FastAPI 服务入口 |
| [backend/app/routers/note.py](../../backend/app/routers/note.py) | 上传、生成请求、任务执行包装、状态查询、删除 |
| [backend/app/services/note.py](../../backend/app/services/note.py) | `NoteGenerator.generate()` 编排笔记流水线 |
| [backend/app/services/task_serial_executor.py](../../backend/app/services/task_serial_executor.py) | `ConcurrentTaskExecutor` 线程池，保留旧串行导出名以兼容 |
| [下载器](../../backend/app/downloaders/) | 平台音视频下载、字幕处理；公共接口与平台实现分开 |
| [转写器](../../backend/app/transcriber/) | 转写接口与各引擎实现、提供器选择 |
| [GPT 模块](../../backend/app/gpt/) | 模型工厂、提示词和长文本请求分块 |
| [数据库模块](../../backend/app/db/) | 数据模型及 DAO；数据库真实位置受配置和运行目录影响 |
| [工具模块](../../backend/app/utils/) | 路径、截图、导出、视频处理等 |
| [BillNote_frontend/src](../../BillNote_frontend/src/) | React/TypeScript 页面、请求服务、状态与组件 |
| [BillNote_extension/src](../../BillNote_extension/src/) | Vue 浏览器扩展，通过后端 API 发起任务 |
| [scripts](../../scripts/) | Windows 启动器、进程管理、验证及 Cookie 转换工具 |
| [compose.server.yml](../../compose.server.yml)、[deploy/server](../../deploy/server/) | 单机服务器部署：Compose 拓扑、后端/前端镜像、nginx 反代与启动脚本 |
| [doc](../../doc/) | 专项使用与调试文档 |
| [.agent](../) | 特性索引、实现说明及历史排查记录；不是运行时配置目录 |

## 主要代码逻辑

### 1. 笔记生成

1. 前端 [NoteForm](../../BillNote_frontend/src/pages/HomePage/components/NoteForm.tsx) 收集链接、平台、模型、截图等参数。
2. [笔记路由](../../backend/app/routers/note.py) 的 `POST /generate_note` 接受请求；`VideoRequest` 定义参数；`run_note_task()` 包装任务执行。插件预取字幕由 `_persist_prefetched_transcript()` 保存。
3. [任务执行器](../../backend/app/services/task_serial_executor.py) 使用 `ThreadPoolExecutor`；默认并发数为 `TASK_MAX_WORKERS=3`。文件名和 `SerialTaskExecutor` 别名不代表当前仍串行。
4. [NoteGenerator](../../backend/app/services/note.py) 根据平台选下载器，根据配置初始化转写器，并串联下载、转写、GPT 总结、截图/链接替换和结果持久化。已有音频、转写等缓存影响实际执行路径。
5. `GET /task_status/{task_id}` 返回进度或结果；前端 [useTaskPolling](../../BillNote_frontend/src/hooks/useTaskPolling.ts) 驱动轮询更新。
6. [MarkdownViewer](../../BillNote_frontend/src/pages/HomePage/components/MarkdownViewer.tsx)、[MarkmapComponent](../../BillNote_frontend/src/pages/HomePage/components/MarkmapComponent.tsx) 分别承接笔记与思维导图展示。

路由的最终前缀以服务注册为准，不能只根据上述装饰器路径推断完整 URL。

### 2. 配置与状态

- [CookieConfigManager](../../backend/app/services/cookie_manager.py) 以 `config/downloader.json` 保存各平台 Cookie，格式为平台名映射到含 `cookie` 的对象；默认路径相对于后端工作目录。
- [转写配置管理](../../backend/app/services/transcriber_config_manager.py) 与 [代理配置管理](../../backend/app/services/proxy_config_manager.py) 独立于 Cookie 配置。
- 前端 [store](../../BillNote_frontend/src/store/) 分别管理任务、聊天、模型、供应商、配置和表单状态。持久化介质与键值详见路径专项文档，不可假设全部存在数据库中。
- [useNoteFormDraft](../../BillNote_frontend/src/hooks/useNoteFormDraft.ts) 是表单草稿相关逻辑入口。

### 3. 笔记问答与扩展

- 后端入口：[chat_service](../../backend/app/services/chat_service.py)、[chat_tools](../../backend/app/services/chat_tools.py)、[vector_store](../../backend/app/services/vector_store.py)。定位问答编排、工具调用和向量持久化时先读取这些文件。
- 前端入口：[ChatPanel](../../BillNote_frontend/src/pages/HomePage/components/ChatPanel.tsx) 与 [chatStore](../../BillNote_frontend/src/store/chatStore/index.ts)。
- 浏览器扩展与网页共享后端能力，不应为同一接口创建行为不一致的实现；修改请求字段时同时检查扩展调用方。

## 启动、配置与数据路径

以 [本地启动与缓存路径](../../doc/本地启动与缓存路径.md) 为准：

- 当前后端工作目录为 `D:\Project\BiliNote\backend`，前端为 `D:\Project\BiliNote\BillNote_frontend`。启动脚本按自身位置定位项目，不应重新写死旧 E 盘路径。
- 默认前端端口 3015，后端 8483；本地环境配置可以覆盖。
- 后端结果通常在 `backend/note_results/`，截图在 `backend/static/screenshots/`，配置在 `backend/config/`。
- [path_helper](../../backend/app/utils/path_helper.py) 的源码下载路径当前有两层 `data`，不要凭目录名称擅自迁移缓存。
- 根目录 `data/` 是本次 Cookie 导出材料目录，不等于后端下载目录；其中内容含凭据，禁止提交或粘贴到文档。
- 日志、数据库、浏览器状态、模型和缓存均须保留；迁移前明确每条路径的实际来源与配置覆盖关系。
- 服务器部署与本地启动是两套入口：ECS 上用 [compose.server.yml](../../compose.server.yml) 构建镜像，运行数据放在命名卷而不是仓库目录；操作步骤和安全边界见 [阿里云部署](../../doc/阿里云部署.md)，实现说明见 [服务器部署](server-deployment.md)。

## 验证方式与结果

本轮仅建立文档、核对部分源码入口和路径说明，不声称已运行完整业务回归。

按改动范围选择：

```powershell
# 后端：在 backend 目录运行
python -m pytest tests/
# 修改过的 Python 文件
python -m py_compile <file>
# 前端：在 BillNote_frontend 目录运行
pnpm exec tsc -b
pnpm build
# 启动器：在根目录运行
powershell -File scripts/Test-ProcessCleanup.ps1
```

## 已知限制与待办

- 抖音下载已改走移动端分享页，见 [抖音下载](douyin-download.md)；Cookie 只是附加请求头，见 [Cookie 特性文档](douyin-cookie-export.md)。
- 旧 [排查记录](../ds-bilinote.md) 中存在 E 盘示例及旧环境状态，不适合作为当前环境事实。
- 后续新增特性应独立建档，并回写 [索引](../README.md)，避免把所有细节无限堆进本概览。
