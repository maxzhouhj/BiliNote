"""抖音下载器。

主路径改为移动端分享页的 SSR 数据（`window._ROUTER_DATA`）：该接口不校验 Argus 签名，
只要带上正常的移动端 UA 就能拿到作品标题、时长、封面和可播放的视频地址。

Web 详情接口（`/aweme/v1/web/aweme/detail/`）自 2026-10 起对无签名的请求直接返回
`403 Blocked by ArgusSecurityPlugin ...`（纯文本，导致 JSONDecodeError），
因此只作为分享页失败时的兜底，保留原有 a_bogus 签名逻辑。

媒体地址拿到的是视频流（mp4），音频由 ffmpeg 抽取成 mp3，供转写使用。
"""
import datetime
import json
import os
import re
import shutil
import subprocess
from pathlib import Path
from typing import List, Optional, Union
from urllib.parse import quote, urlencode

import httpx
import requests
from pydantic import BaseModel

from app.downloaders.base import Downloader
from app.downloaders.douyin_helper.abogus import ABogus
from app.enmus.note_enums import DownloadQuality
from app.models.audio_model import AudioDownloadResult
from app.services.cookie_manager import CookieConfigManager
from app.utils.logger import get_logger
from app.utils.path_helper import get_data_dir
from dotenv import load_dotenv

load_dotenv()

logger = get_logger(__name__)

DOUYIN_DOMAIN = "https://www.douyin.com"
SHARE_PAGE_URL = "https://www.iesdouyin.com/share/video/{aweme_id}/"
MOBILE_UA = (
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 "
    "(KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1"
)
ROUTER_DATA_RE = re.compile(r"window\._ROUTER_DATA\s*=\s*(\{.*?\})</script>", re.S)
VIDEO_ID_PATTERNS = (
    r"video/(\d+)",
    r"note/(\d+)",
    r"share/video/(\d+)",
    r"share/note/(\d+)",
    r"modal_id=(\d+)",
    r"aweme_id=(\d+)",
)

cfm = CookieConfigManager()


def get_timestamp(unit: str = "milli"):
    """按指定单位返回当前时间戳。

    Args:
        unit (str): "milli"、"sec"、"min" 之一。
    """
    now = datetime.datetime.utcnow() - datetime.datetime(1970, 1, 1)
    if unit == "milli":
        return int(now.total_seconds() * 1000)
    elif unit == "sec":
        return int(now.total_seconds())
    elif unit == "min":
        return int(now.total_seconds() / 60)
    raise ValueError("Unsupported time unit")


class DouyinConfig:
    HEADERS = {
        "Accept-Language": "zh-CN,zh;q=0.8,zh-TW;q=0.7,zh-HK;q=0.5,en-US;q=0.3,en;q=0.2",
        "User-Agent": MOBILE_UA,
        "Referer": "https://www.douyin.com/",
        "Cookie": None,
    }

    PROXIES = {
        "http": None,
        "https": None,
    }

    MS_TOKEN = {
        "url": "https://mssdk.bytedance.com/web/report",
        "magic": 538969122,
        "version": 1,
        "dataType": 8,
        "strData": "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",
        "User-Agent": "5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/117.0.0.0 Safari/537.36 Edg/117.0.2045.47",
    }

    TTWID = {
        "url": "https://ttwid.bytedance.com/ttwid/union/register/",
        "data": '{"region":"cn","aid":1768,"needFid":false,"service":"www.ixigua.com","migrate_info":{"ticket":"","source":"node"},"cbUrlProtocol":"https","union":true}',
    }

    MEDIA_RETRIES = 3
    MEDIA_TIMEOUT = (10, 60)
    AUDIO_SAMPLE_RATE = "16000"


class BaseRequestModel(BaseModel):
    device_platform: str = "webapp"
    aid: str = "6383"
    channel: str = "channel_pc_web"
    pc_client_type: int = 1
    version_code: str = "290100"
    version_name: str = "29.1.0"
    cookie_enabled: str = "true"
    screen_width: int = 1920
    screen_height: int = 1080
    browser_language: str = "zh-CN"
    browser_platform: str = "Win32"
    browser_name: str = "Chrome"
    browser_version: str = "130.0.0.0"
    browser_online: str = "true"
    engine_name: str = "Blink"
    engine_version: str = "130.0.0.0"
    os_name: str = "Windows"
    os_version: str = "10"
    cpu_core_num: int = 12
    device_memory: int = 8
    platform: str = "PC"
    downlink: str = "10"
    effective_type: str = "4g"
    from_user_page: str = "1"
    locate_query: str = "false"
    need_time_list: str = "1"
    pc_libra_divert: str = "Windows"
    publish_video_strategy_type: str = "2"
    round_trip_time: str = "0"
    show_live_replay_strategy: str = "1"
    time_list_query: str = "0"
    whale_cut_token: str = ""
    update_version_code: str = "170400"
    msToken: str = None


def _ffmpeg_executable() -> str:
    """定位 ffmpeg：FFMPEG_BIN_PATH → PATH → 系统盘 \\ffmpeg\\bin → 项目 backend\\bin\\ffmpeg。"""
    configured = os.getenv("FFMPEG_BIN_PATH")
    if configured:
        for name in ("ffmpeg.exe", "ffmpeg"):
            candidate = os.path.join(configured, name)
            if os.path.isfile(candidate):
                return candidate
    found = shutil.which("ffmpeg")
    if found:
        return found
    project_bin = Path(__file__).resolve().parents[2] / "bin" / "ffmpeg"
    for folder in (Path(r"C:\ffmpeg\bin"), project_bin):
        for name in ("ffmpeg.exe", "ffmpeg"):
            candidate = folder / name
            if candidate.is_file():
                return str(candidate)
    raise ValueError(
        "未检测到 ffmpeg，无法从抖音视频中提取音频。请在 .env 中设置 FFMPEG_BIN_PATH，"
        "或把 ffmpeg.exe 加入 PATH。"
    )


class DouyinDownloader(Downloader):
    def __init__(self, cookie: Optional[str] = None):
        super().__init__()
        self.cookie = cookie or cfm.get("douyin") or ""
        self.headers_config = DouyinConfig.HEADERS.copy()
        self.headers_config["Cookie"] = self.cookie
        self.proxies_config = DouyinConfig.PROXIES.copy()
        self.ttwid_config = DouyinConfig.TTWID.copy()
        self.ms_token_config = DouyinConfig.MS_TOKEN.copy()
        logger.info("抖音下载器初始化完成，cookie 长度 %s", len(self.cookie))

    # ---------------- 链接与元信息 ----------------

    @staticmethod
    def find_url(string: str) -> list:
        return re.findall(
            "http[s]?://(?:[a-zA-Z]|[0-9]|[$-_@.&+]|[!*\(\),]|(?:%[0-9a-fA-F][0-9a-fA-F]))+",
            string,
        )

    def extract_video_id(self, url: str) -> str:
        """从链接中取 aweme_id；短链（v.douyin.com）先跟随跳转。

        分享文案里可能夹带其它链接，因此先按原文匹配，匹配不到再取第一条链接跟随跳转。
        """
        for pattern in VIDEO_ID_PATTERNS:
            match = re.search(pattern, url)
            if match:
                return match.group(1)

        links = self.find_url(url)
        if links:
            try:
                response = requests.head(
                    links[0],
                    allow_redirects=True,
                    timeout=20,
                    headers={"User-Agent": MOBILE_UA},
                )
                resolved = response.url
            except Exception as exc:  # noqa: BLE001
                logger.warning("短链解析失败：%s", exc)
                return ""
            for pattern in VIDEO_ID_PATTERNS:
                match = re.search(pattern, resolved)
                if match:
                    return match.group(1)
        return ""

    def _share_headers(self) -> dict:
        headers = {
            "User-Agent": MOBILE_UA,
            "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
            "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
        }
        if self.cookie:
            headers["Cookie"] = self.cookie
        return headers

    def _fetch_share_item(self, aweme_id: str) -> dict:
        """读取移动端分享页内嵌的 _ROUTER_DATA，返回作品条目。"""
        url = SHARE_PAGE_URL.format(aweme_id=aweme_id)
        response = requests.get(url, headers=self._share_headers(), timeout=25, allow_redirects=True)
        response.raise_for_status()
        match = ROUTER_DATA_RE.search(response.text)
        if not match:
            raise ValueError(
                f"分享页未返回作品数据（aweme_id={aweme_id}, 状态={response.status_code}, "
                f"长度={len(response.text)}），可能是链接失效或触发了风控验证"
            )
        data = json.loads(match.group(1))
        loader = data.get("loaderData") or {}
        page = next((value for key, value in loader.items() if str(key).endswith("/page")), {})
        result = (page or {}).get("videoInfoRes") or {}
        items = result.get("item_list") or []
        if not items:
            raise ValueError(
                f"分享页没有返回作品条目（aweme_id={aweme_id}, status_code={result.get('status_code')}）"
            )
        return items[0]

    @staticmethod
    def _pick_url(groups: List[dict], prefer_without_watermark: bool = False) -> str:
        """从 [{url_list: [...]}, ...] 里挑一个可用地址。"""
        candidates: List[str] = []
        for group in groups:
            if not isinstance(group, dict):
                continue
            candidates.extend(group.get("url_list") or [])
        if not candidates:
            return ""
        if prefer_without_watermark:
            # playwm 是带水印版本；同视频的 /play/ 接口通常仍可播放，优先尝试
            dry = [url.replace("/playwm/", "/play/") for url in candidates]
            candidates = dry + candidates
        return candidates[0]

    def _normalize_item(self, item: dict, aweme_id: str) -> dict:
        video = item.get("video") or {}
        music = item.get("music") or {}
        cover = (video.get("cover") or {}).get("url_list") or []
        duration_ms = video.get("duration") or music.get("duration") or 0
        tags = [tag.get("tag_name") for tag in (item.get("video_tag") or []) if tag.get("tag_name")]

        play_groups = [video.get("play_addr") or {}, video.get("download_addr") or {}]
        play_url = self._pick_url([group for group in play_groups if group], prefer_without_watermark=True)
        music_url = self._pick_url([music.get("play_url") or {}])

        title = item.get("item_title") or item.get("desc") or music.get("title") or f"抖音视频 {aweme_id}"
        return {
            "aweme_id": str(item.get("aweme_id") or aweme_id),
            "title": title,
            "caption": item.get("desc") or "",
            "tags": tags,
            "duration_seconds": round(duration_ms / 1000, 3) if duration_ms else 0,
            "cover_url": cover[0] if cover else None,
            "play_url": play_url,
            "music_url": music_url,
        }

    def _normalize_api_detail(self, detail: dict) -> dict:
        """把 Web 详情接口的 aweme_detail 归一成与分享页一致的字段。"""
        video = detail.get("video") or {}
        cover = (
            (video.get("cover_original_scale") or {}).get("url_list")
            or (video.get("cover") or {}).get("url_list")
            or []
        )
        duration_ms = video.get("duration") or 0
        tags = [tag.get("tag_name") for tag in (detail.get("video_tag") or []) if tag.get("tag_name")]
        return {
            "aweme_id": str(detail.get("aweme_id") or ""),
            "title": detail.get("item_title") or detail.get("desc") or "",
            "caption": detail.get("caption") or "",
            "tags": tags,
            "duration_seconds": round(duration_ms / 1000, 3) if duration_ms else 0,
            "cover_url": cover[0] if cover else None,
            "play_url": self._pick_url(
                [video.get("play_addr") or {}, video.get("download_addr") or {}],
                prefer_without_watermark=True,
            ),
            "music_url": self._pick_url([(detail.get("music") or {}).get("play_url") or {}]),
        }

    def fetch_video_info(self, video_url: str) -> dict:
        """返回归一后的作品信息；分享页失败时回退到 Web 详情接口。"""
        aweme_id = self.extract_video_id(video_url)
        if not aweme_id:
            raise ValueError("无法从链接中解析抖音作品 ID，请确认链接格式（支持分享文案与短链）")

        try:
            item = self._fetch_share_item(aweme_id)
            return self._normalize_item(item, aweme_id)
        except Exception as exc:  # noqa: BLE001
            logger.warning("分享页解析失败，回退到 Web 详情接口：%s", exc)

        detail = self._fetch_video_info_api(video_url)
        return self._normalize_api_detail(detail)

    def _fetch_video_info_api(self, video_url: str) -> dict:
        """Web 详情接口（需要 Argus 签名，当前经常被拦截，仅作兜底）。"""
        aweme_id = self.extract_video_id(video_url)
        params = BaseRequestModel().model_dump()
        params["msToken"] = self.gen_real_msToken()
        params["aweme_id"] = aweme_id
        a_bogus = quote(ABogus().get_value(params), safe="")
        query = urlencode(params)
        url = f"{DOUYIN_DOMAIN}/aweme/v1/web/aweme/detail/?{query}&a_bogus={a_bogus}"

        response = requests.get(url, headers=self.headers_config, timeout=25)
        if response.status_code >= 400:
            raise ValueError(
                f"抖音详情接口返回 HTTP {response.status_code}：{response.text[:120]}"
            )
        try:
            data = response.json()
        except ValueError:
            raise ValueError(f"抖音详情接口未返回 JSON：{response.text[:120]}")
        detail = data.get("aweme_detail")
        if not detail:
            raise ValueError(f"抖音详情接口未返回作品数据：{str(data)[:160]}")
        return detail

    def gen_real_msToken(self) -> str:
        try:
            payload = json.dumps(
                {
                    "magic": self.ms_token_config["magic"],
                    "version": self.ms_token_config["version"],
                    "dataType": self.ms_token_config["dataType"],
                    "strData": self.ms_token_config["strData"],
                    "tspFromClient": get_timestamp(),
                }
            )
            headers = {
                "User-Agent": self.ms_token_config["User-Agent"],
                "Content-Type": "application/json",
            }
            transport = httpx.HTTPTransport(retries=5)
            with httpx.Client(transport=transport) as client:
                response = client.post(self.ms_token_config["url"], content=payload, headers=headers)
                response.raise_for_status()
                ms_token = str(httpx.Cookies(response.cookies).get("msToken"))
                if len(ms_token) not in [120, 128]:
                    raise ValueError(f"响应内容：{ms_token}，msToken 长度不符合要求")
                return ms_token
        except Exception as exc:  # noqa: BLE001
            raise ValueError(f"Douyin msToken API 请求失败：{exc}")

    # ---------------- 媒体下载 ----------------

    def _media_headers(self) -> dict:
        headers = {
            "User-Agent": MOBILE_UA,
            "Referer": "https://www.douyin.com/",
            "Accept": "*/*",
            "Range": "bytes=0-",
        }
        if self.cookie:
            headers["Cookie"] = self.cookie
        return headers

    def _stream_to_file(self, url: str, dest: str) -> str:
        """带重试地把媒体地址写到本地文件。"""
        os.makedirs(os.path.dirname(dest) or ".", exist_ok=True)
        last_error: Optional[Exception] = None
        for attempt in range(1, DouyinConfig.MEDIA_RETRIES + 1):
            try:
                with requests.get(
                    url,
                    headers=self._media_headers(),
                    stream=True,
                    timeout=DouyinConfig.MEDIA_TIMEOUT,
                    allow_redirects=True,
                ) as response:
                    if response.status_code >= 400:
                        raise ValueError(f"HTTP {response.status_code}")
                    written = 0
                    with open(dest, "wb") as handle:
                        for chunk in response.iter_content(chunk_size=1 << 16):
                            if chunk:
                                handle.write(chunk)
                                written += len(chunk)
                if written == 0:
                    raise ValueError("媒体响应为空")
                logger.info("媒体下载完成（%s 字节）：%s", written, dest)
                return dest
            except Exception as exc:  # noqa: BLE001
                last_error = exc
                logger.warning("媒体下载第 %s 次失败：%s", attempt, exc)
                if os.path.exists(dest):
                    try:
                        os.remove(dest)
                    except OSError:
                        pass
        raise ValueError(f"媒体下载失败（重试 {DouyinConfig.MEDIA_RETRIES} 次）：{last_error}")

    def _ensure_video(self, detail: dict, output_dir: str) -> str:
        video_path = os.path.join(output_dir, f"{detail['aweme_id']}.mp4")
        if os.path.exists(video_path) and os.path.getsize(video_path) > 0:
            logger.info("复用已缓存的视频：%s", video_path)
            return video_path
        candidates = self._media_candidates(detail)
        if not candidates:
            raise ValueError("该作品没有可用的视频地址（可能是图文作品或已下架）")
        errors = []
        for url in candidates:
            try:
                self._stream_to_file(url, video_path)
                return video_path
            except Exception as exc:  # noqa: BLE001
                errors.append(f"{url[:80]} -> {exc}")
        raise ValueError("视频地址全部不可用：" + "；".join(errors))

    @staticmethod
    def _media_candidates(detail: dict) -> List[str]:
        candidates: List[str] = []
        if detail.get("play_url"):
            candidates.append(detail["play_url"])
        if detail.get("music_url"):
            candidates.append(detail["music_url"])
        return candidates

    def _to_mp3(self, source: str, dest: str) -> str:
        ffmpeg = _ffmpeg_executable()
        command = [
            ffmpeg,
            "-y",
            "-loglevel",
            "error",
            "-i",
            source,
            "-vn",
            "-ac",
            "1",
            "-ar",
            DouyinConfig.AUDIO_SAMPLE_RATE,
            "-b:a",
            "64k",
            dest,
        ]
        logger.info("提取音频：%s -> %s", source, dest)
        process = subprocess.run(command, capture_output=True, text=True)
        if process.returncode != 0:
            raise ValueError(f"ffmpeg 提取音频失败：{(process.stderr or '').strip()[:300]}")
        return dest

    # ---------------- 对外接口 ----------------

    def download(
        self,
        video_url: str,
        output_dir: Union[str, None] = None,
        quality: DownloadQuality = "fast",
        need_video: Optional[bool] = False,
        skip_download: bool = False,
    ) -> AudioDownloadResult:
        detail = self.fetch_video_info(video_url)
        output_dir = output_dir or get_data_dir() or self.cache_data
        os.makedirs(output_dir, exist_ok=True)
        audio_path = os.path.join(output_dir, f"{detail['aweme_id']}.mp3")

        if skip_download:
            logger.info("仅提取元信息，不下载音视频：%s", detail["aweme_id"])
            existing = audio_path if os.path.exists(audio_path) else ""
            return self._build_result(detail, existing)

        if not (os.path.exists(audio_path) and os.path.getsize(audio_path) > 0):
            media_path = self._ensure_video(detail, output_dir)
            if media_path.lower().endswith(".mp3"):
                os.replace(media_path, audio_path)
            else:
                self._to_mp3(media_path, audio_path)
        else:
            logger.info("复用已缓存的音频：%s", audio_path)

        return self._build_result(detail, audio_path)

    def download_video(self, video_url: str, output_dir: Union[str, None] = None) -> str:
        detail = self.fetch_video_info(video_url)
        output_dir = output_dir or get_data_dir() or self.cache_data
        os.makedirs(output_dir, exist_ok=True)
        return self._ensure_video(detail, output_dir)

    def _build_result(self, detail: dict, audio_path: str) -> AudioDownloadResult:
        tags = "".join(detail.get("tags") or [])
        return AudioDownloadResult(
            file_path=audio_path,
            title=detail["title"],
            duration=detail["duration_seconds"],
            cover_url=detail.get("cover_url"),
            platform="douyin",
            video_id=detail["aweme_id"],
            raw_info={
                "tags": f"{detail.get('caption') or ''}{tags}",
                "desc": detail.get("caption") or "",
                "play_url": detail.get("play_url"),
            },
            video_path=None,
        )


if __name__ == "__main__":
    dy = DouyinDownloader()
    result = dy.download("https://www.douyin.com/video/7345492945006595379")
    print(result)
