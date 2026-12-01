# 服务器部署（阿里云 ECS + Docker Compose）

更新日期：2026-12-02。

## 目标与当前状态

为单台 ECS 提供可重复的 Compose 部署路径：nginx 托管前端并反代 API，后端只监听容器网络，运行数据放在命名卷，源码留在镜像内。操作手册见 [阿里云部署](../../doc/阿里云部署.md)。

仓库中已有 [compose.server.yml](../../compose.server.yml) 及 [deploy/server](../../deploy/server/) 下的 Dockerfile、nginx 配置和启动脚本。**该链路尚未在阿里云环境执行过端到端部署**：本机 Linux 容器的构建、启动与持久化结果见下文；云主机与业务流程仍待实测。

## 涉及目录和代码入口

| 文件 | 职责 |
| --- | --- |
| [compose.server.yml](../../compose.server.yml) | 两个服务、`server_data` 卷、健康检查、端口绑定；project name `bilinote-server` |
| [Dockerfile.backend](../../deploy/server/Dockerfile.backend) | `python:3.11-slim-bookworm`，装 ffmpeg/nodejs/字体与 Python 依赖，代码置于 `/opt/bilinote/backend` |
| [Dockerfile.frontend](../../deploy/server/Dockerfile.frontend) | `node:22-alpine` 构建前端，`nginx:stable-alpine` 提供静态文件 |
| [nginx.conf](../../deploy/server/nginx.conf) | `/api/`、`/static/`、`/uploads/` 反代 `backend:8483`，`/healthz`，SPA fallback |
| [start-backend.sh](../../deploy/server/start-backend.sh) | 建工作目录后 `exec python /opt/bilinote/backend/main.py` |
| [.env.server.example](../../.env.server.example) | `APP_BIND`、`APP_PORT`、`BASE_REGISTRY`、`PIP_INDEX`、`HF_ENDPOINT`、转写与并发参数 |

## 主要代码逻辑

1. backend 镜像构建：`PYTHONPATH=/opt/bilinote/backend`，复制 `backend/` 到 `/opt/bilinote/backend`；创建 `/srv/bilinote` 下的 `app/*`、`models`、`cache`、`tmp`，并以符号链接把镜像内 `data`、`static`、`models` 指向卷内路径，避免把运行数据写进镜像层。
2. 运行时身份：`USER 10001:10001`，`WORKDIR /srv/bilinote/app`（后端工作目录），`CMD /usr/local/bin/bilinote-start`。脚本补建目录后以 `exec` 启动，进程号即后端进程，便于 compose 停止与信号处理。
3. 端口：后端 `BACKEND_HOST=0.0.0.0`、`BACKEND_PORT=8483`，compose 不为 backend 发布宿主端口，因此只能经 Docker 网络或 frontend 访问。
4. frontend：多阶段构建，构建时注入 `VITE_API_BASE_URL=/api`、`VITE_SCREENSHOT_BASE_URL=/static/screenshots`；nginx 反代 `/api/`，透传 `Host`/`X-Forwarded-*`，关闭 `proxy_buffering`，超时 600s，`client_max_body_size 2g` 以支持上传。
5. 编排：backend 健康检查请求 `/api/sys_check` 并断言响应 `code == 0`；frontend `depends_on` 该健康状态，并用 `/healthz` 自检；端口映射为 `${APP_BIND}:${APP_PORT}:80`，默认仅本机。
6. 卷：`server_data` 挂 `/srv/bilinote`，compose 声明名称为 `bilinote_server_data`；卷内 `app/bili_note.db`（`DATABASE_URL`）、`app/config`、`app/uploads`、`app/static`、`app/note_results`、`app/data`、`app/vector_db`、`app/logs`，以及 `cache`（`HF_HOME`、`XDG_CACHE_HOME`）、`models`、`tmp`（`TMPDIR`）。
7. 源码与数据隔离：升级重建镜像只替换 `/opt/bilinote/backend`，卷内数据保留；删除卷才会丢数据，文档要求禁止 `down -v`。

## 接口、配置与数据路径

- 对外只暴露前端端口，API 无登录与鉴权；`/api/*` 由 nginx 转发，前端默认 `127.0.0.1:8080`。
- 环境变量与默认值见 [.env.server.example](../../.env.server.example) 和 compose 的 `${VAR:-default}`；`.env.server` 为部署时创建，不入库。
- 备份：停 backend 后用 alpine 临时容器只读挂载实际卷，`tar -czf` 写到宿主 `deploy/server/backups/`（已 gitignore、不进构建上下文），再 `up -d` 恢复；卷名通过 `docker inspect` 读取 backend 容器的 Mounts 动态获取，不依赖 project 前缀。
- 恢复：先在全新命名卷验证并解包，保留原 uid/gid（后端 10001）；通过 `BILINOTE_VOLUME` 切换，原卷保留用于回退。
- 升级：`git pull --ff-only` 后重复 `docker compose --env-file .env.server -f compose.server.yml up -d --build --wait`。

## 验证方式与结果

2026-12-02 在本机 Docker Desktop 的 Linux x86_64 容器中实际验证通过。

- 两个镜像均从 Dockerfile 构建成功；前端 nginx 配置检查通过。
- Compose 健康检查通过。经前端反代访问 `/api/sys_check` 返回 `code=0`，`/api/sys_health` 显示 backend、ffmpeg、db 均为 ok。
- 后端 UID 为 10001，SQLite 完整性检查通过，可写入笔记目录；源码模型和下载路径解析到持久卷。
- 强制重建两个容器后，测试笔记仍可读取，数据库完整，页面路由返回 200。
- `.env.server` 被 Git 忽略，文档本地链接检查通过。测试使用独立卷 `bilinote_server_deployment_check`，之后停止并移除测试容器。
- 阿里云主机、SSH 隧道、真实视频转写、LLM 调用和备份恢复尚未实测。首次 whisper 模型未下载。

## 已知限制与待办

- 单机部署，无高可用与自动故障转移；`restart: unless-stopped` 只覆盖进程退出。
- API 无认证，公网访问需自行在反代层加 TLS 与认证；默认方案是 SSH 隧道。
- 旧笔记文件和配置在原后端，任务列表与草稿在原浏览器中，需分别迁移。
- `TASK_MAX_WORKERS` 默认 1，长视频串行；调高会增加内存与 CPU 压力。
- 首次转写依赖外部模型下载，`HF_ENDPOINT` 与网络条件影响成败。
- `.env.server` 已在 `.gitignore` 中忽略，仍需提交前确认；备份目录 `deploy/server/backups/` 同样被忽略。
- 备份为冷备，不含镜像、宿主 nginx/证书；没有自动化部署与备份测试。
