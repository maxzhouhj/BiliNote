## 一、这次处理的问题与现状

| # | 问题 | 结论 / 当前状态 |
|---|---|---|
| 1 | 抖音任务报 `('请求失败:', JSONDecodeError('Expecting value: line 1 column 1 (char 0)'))` | 根因是抖音详情接口被 Argus 风控拦截（403 纯文本 `Blocked by ArgusSecurityPlugin Uifid Not Found`），旧代码直接 `response.json()` 抛错。v2.4.5 的 exe 缺少 `x-tt-argus`/`uifid` 头，需重新打包才能解抖音 |
| 2 | 配置里的抖音 cookie 是插件导出的 JSON 数组 | 已转成标准 Cookie 请求头，写入 [data/douyin-cookie.txt](data/douyin-cookie.txt)（7077 字符 / 63 字段，单行无 BOM），并已复制到剪贴板 |
| 3 | 电脑没有 FFmpeg | 已安装到 `C:\ffmpeg`（n9.0.2，含 libmp3lame），用户 PATH 追加 `C:\ffmpeg\bin`，并设置 `FFMPEG_BIN_PATH`，转码自测通过 |
| 4 | 命令被 Windows 文件权限挡住 | 工作区 `E:\Project\BiliNote` 补齐“更改所有者”权限，报告在 `E:\Project\BiliNote-acl-report\` |
| 5 | 之前改写的抖音下载器 | 已按你的要求 `git checkout` 回滚，源码与 v2.4.5 一致 |

仓库里目前只多了一个未跟踪文件 [doc/douyin.md](doc/douyin.md)（抖音解析规范/排查表），不需要可以删。

---

## 二、源码方式启动前后端 + 快捷方式

**当前环境实测**：前端就绪（Node v24.13 / pnpm 10.30 / `node_modules` 已装）；后端缺依赖（缺 `sqlalchemy`、`yt_dlp`、`blinker`、`chromadb`、`faster_whisper` 等），需要先建 venv；端口：后端 `8483`、前端 `3015`。

### 1. 准备后端环境（一次性）

```powershell
cd E:\Project\BiliNote\backend
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -U pip
.\.venv\Scripts\python.exe -m pip install -r requirements.txt -i https://pypi.tuna.tsinghua.edu.cn/simple
```

> `weasyprint` 在 Windows 缺 GTK 依赖，但项目里没有任何地方 import 它，装失败可以直接忽略/从 requirements 临时去掉。

### 2. 放两个启动脚本（仓库根目录）

`start-backend.bat`

```bat
@echo off
cd /d E:\Project\BiliNote\backend
if not exist .venv\Scripts\python.exe (echo 未找到 .venv，请先创建环境 & pause & exit /b 1)
.venv\Scripts\python.exe main.py
pause
```

`start-frontend.bat`

```bat
@echo off
cd /d E:\Project\BiliNote\BillNote_frontend
call pnpm dev
pause
```

`start-dev.bat`（一键同时起两端并打开页面）

```bat
@echo off
cd /d %~dp0
start "BiliNote Backend"  /min cmd /c "%~dp0start-backend.bat"
start "BiliNote Frontend" /min cmd /c "%~dp0start-frontend.bat"
timeout /t 8 >nul
start "" http://localhost:3015/
```

### 3. 生成桌面快捷方式

```powershell
$ws = New-Object -ComObject WScript.Shell
$root = 'E:\Project\BiliNote'
foreach ($n in @('backend','frontend','dev')) {
  $lnk = $ws.CreateShortcut("$env:USERPROFILE\Desktop\BiliNote-$n.lnk")
  $lnk.TargetPath       = "$root\start-$n.bat"
  $lnk.WorkingDirectory = $root
  $lnk.IconLocation     = 'D:\Program Files\BiliNote\app.exe,0'   # 没装 exe 版就删掉这行
  $lnk.WindowStyle      = 7                                       # 7=最小化，正常用 1
  $lnk.Save()
}
```

### 4. 两个坑

- **端口冲突**：安装版 BiliNote 的后端也占 8483。跑源码版前先完全退出 exe 版；或建根目录 `.env` 改端口：`BACKEND_PORT=8484` + `VITE_API_BASE_URL=http://127.0.0.1:8484`。
- **配置**：根目录可 `copy .env.example .env`，LLM key 仍在前端「模型供应商」里配，不要写进 `.env`。

---

## 三、流程报错的 review 思路

### 1. 先定位“卡在哪一阶段”

- 状态文件：`note_results/<task_id>.status.json`（源码运行在 `backend\` 下，安装版在 exe 同级）
- 接口：`GET /api/task_status/{task_id}`（FAILED 会直接返回 500 + message）
- 阶段顺序：`PENDING → PARSING → DOWNLOADING → TRANSCRIBING → SUMMARIZING → FORMATTING → SAVING → SUCCESS/FAILED`
- 队列是线程池执行，先确认不是排队/被别的任务占住

### 2. 再看完整堆栈

日志：源码 `backend\logs\app.log`，安装版 `D:\Program Files\BiliNote\logs\app.log`。按 `task_id` 或时间点搜 `[ERROR]`，状态文件里的 message 往往只是被包装过的摘要（例如元组 `('请求失败:', ...)`）。

### 3. 按阶段查

| 阶段 | 典型报错 | 排查点 |
|---|---|---|
| PARSING | `暂不支持该视频平台或链接格式无效`、解析不出 ID | URL 格式、平台选择、短链能否重定向 |
| DOWNLOADING | `JSONDecodeError`、403、`Fresh cookies`、空音频 | cookie 是否过期/格式、平台风控、ffmpeg 是否在 PATH、代理 |
| TRANSCRIBING | 模型未下载、401、音频解码失败 | 转写器配置（fast-whisper 模型/bcut/groq key）、音频文件是否为空 |
| SUMMARIZING | 401/404/timeout、上下文超长 | provider/key/base_url、模型名、分块逻辑 |
| FORMATTING | 截图/链接标记异常、KeyError | ffmpeg 截帧、平台字段结构变化 |
| SAVING | 写库失败、路径权限 | SQLite 文件权限、`note_results` 可写 |

### 4. 把链路拆开单测

```bash
curl http://127.0.0.1:8483/api/sys_health     # backend / ffmpeg / db
curl http://127.0.0.1:8483/api/sys_check      # 仅探活
```

再分别单独调下载器、转写器、LLM，确认是哪一段坏，而不是整链重跑碰运气。

### 5. 修完重跑前先清缓存

`note_results/<task_id>_audio.json / _transcript.json / _markdown.md` 是缓存，不清会拿旧结果掩盖修复效果；换一个新链接复测最稳。

> 错误形态速查：元组形式的异常 = 代码里 `raise ValueError("a", e)`；`JSONDecodeError` = 接口返回非 JSON（403/空 body）；`422` = Pydantic/URL 校验；`401/403` = key 或 cookie；`Timeout` = 代理/网络；`EnvironmentError: 未检测到 ffmpeg` = PATH 没配。