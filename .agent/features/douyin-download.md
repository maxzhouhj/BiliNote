# 抖音下载（分享页 SSR 主路径）

更新日期：2026-10-22。

## 目标与当前状态

抖音笔记任务此前在下载阶段必定失败，报 `('请求失败:', JSONDecodeError(...))`。现已改为从移动端分享页读取作品数据，下载与音频提取在本机实测通过。

本次改动只修复下载与元信息阶段；转写、LLM 总结、截图后续阶段沿用原有链路，未在本次改动中重新验证。

## 涉及目录和代码入口

- [douyin_downloader.py](../../backend/app/downloaders/douyin_downloader.py)：全部改动集中在此文件。
- `DouyinConfig` / `BaseRequestModel` / `abogus` 保持原样，仍服务于兜底的 Web 详情接口。
- 平台注册在 [constant.py](../../backend/app/services/constant.py)，由 [note.py](../../backend/app/services/note.py) 的 `_get_downloader()` 取用。
- 音频输出默认在 `backend/data/data`（`get_data_dir()` 现有两层 `data`），由调用方传入 `output_dir` 时以传入值为准。
- 下载所需的 ffmpeg 依次从 `FFMPEG_BIN_PATH`、`PATH`、`C:\ffmpeg\bin`、`backend\bin\ffmpeg` 查找。

## 主要代码逻辑

1. `extract_video_id()` 先用正则从原文匹配 `video/`、`note/`、`share/video/`、`share/note/`、`modal_id=`、`aweme_id=`；都不命中时再把分享文案里的第一条链接跟随跳转，用于 `v.douyin.com` 短链。
2. `_fetch_share_item()` 请求 `https://www.iesdouyin.com/share/video/<id>/`，带移动端 UA 与配置里的 Cookie，从 HTML 中提取 `window._ROUTER_DATA` 的 JSON，取 `loaderData` 里以 `/page` 结尾节点的 `videoInfoRes.item_list[0]`。
3. `_normalize_item()` 归一成统一字段：`aweme_id`、`title`、`caption`、`tags`、`duration_seconds`、`cover_url`、`play_url`、`music_url`。时长由毫秒换算成秒。
4. `_pick_url()` 负责在 `url_list` 中挑地址；视频优先尝试把 `playwm` 换成无水印的 `play`，失败再退回原地址。
5. `fetch_video_info()` 先走分享页；抛错时回退 `_fetch_video_info_api()`（原 a_bogus + msToken 逻辑），并把 `aweme_detail` 归一成同一结构。
6. `_stream_to_file()` 以 `Range: bytes=0-` 流式下载媒体，最多重试 3 次，空响应或 HTTP ≥400 视为失败并清理半成品。
7. `_ensure_video()` 复用已有 `<aweme_id>.mp4`，否则按候选地址逐个尝试。
8. `_to_mp3()` 用 ffmpeg 抽音频：`-vn -ac 1 -ar 16000 -b:a 64k`，产物给转写器使用。
9. `download()` 复用已有 `<aweme_id>.mp3`，否则下载视频后转 mp3；`skip_download=True` 时只取元信息。`download_video()` 复用或下载 mp4，供截图与视频理解使用。
10. 请求头不再打印到控制台，初始化只记录 Cookie 长度。

## 接口、配置与数据路径

- 对外方法签名与 `Downloader` 基类一致：`download(video_url, output_dir, quality, need_video, skip_download)`、`download_video(video_url, output_dir)`。
- `fetch_video_info()` 的返回结构已变化：不再是 `{"aweme_detail": {...}}`，而是归一字段；本仓库内只有本文件调用，无外部依赖。
- Cookie 取自 `config/downloader.json` 的 `douyin` 字段；缺失不影响分享页解析，但保留以便风控宽松些。
- 产物：`<aweme_id>.mp4`（可复用）与 `<aweme_id>.mp3`。
- `duration` 现在按秒返回（此前错误地传了毫秒）。

## 验证方式与结果

2026-10-22 在本机用 `.venv` 直接调用下载器（与后端同一代码路径）验证：

| 项目 | 结果 |
| --- | --- |
| `extract_video_id` | 普通链接、分享文案、`modal_id`、`note` 均解析正确；无关链接返回空 |
| 音频下载 6963263655114722595 | mp3 121741 字节，ffprobe 15.156s、mp3、16000Hz、单声道，完整解码无错误 |
| 音频下载 7345492945006595379 | mp3 90111 字节，ffprobe 11.196s，同上 |
| `download_video` | mp4 2395049 字节，h264 + aac，可完整解码 |
| `skip_download=True` | 只返回元信息，命中已有 mp3 路径 |
| 缓存复用 | 第二次调用命中 `<id>.mp4`，未重复下载 |

未验证：完整 `/generate_note` 任务（需重启后端并消耗转写/LLM 额度）、短链 `v.douyin.com` 的真实跳转、图文作品。

## 已知限制与待办

- Web 详情接口仍被 Argus 拦截：无论是否带 Cookie，只要补上 `uifid` 参数就变成 `Signature Not Found`，说明拦点在签名而不是 Cookie；兜底路径基本不可用，仅保留以备算法更新。
- 分享页返回的是 `playwm`（带水印）地址，无水印 `play` 是否可播取决于服务端；实现里已做优先尝试，但未单独统计成功率。
- 图文作品没有视频流，当前会报“没有可用的视频地址”；如需支持需改为取图集与背景音乐。
- 下载链接是短时效 CDN 地址，缓存目录被清理后需重新解析。
- 未加自动化测试；建议后续补 `extract_video_id`、`_pick_url`、归一化与重试的单元测试，网络请求用 mock。
- 若风控策略收紧到分享页也返回 JS 挑战页，本方案会失效，需要浏览器方案或签名方案。
