"""Convert a browser cookie-table export (TSV) into a Douyin ``Cookie`` request header.

Chrome cookie viewers copy one tab-separated record per cookie:

    name  value  domain  path  expires  size  [httpOnly]  [secure]  [sameSite] ...  priority

Two quirks are handled here so the output stays byte-clean for a request header:

* a record can be split across lines when the viewer injects a line break, so short
  lines are folded back into the record above;
* ``expires`` is either ``Session`` or an ISO-8601 UTC timestamp, and cookies that
  already expired are dropped instead of being sent.

When the same name appears for several domains, only the copy a browser would send to
``www.douyin.com`` is kept: an exact host match wins over a parent domain, and a later
expiry wins inside the same domain.  Cookies scoped to an unrelated domain (a real browser
never sends ``.bytedance.com`` cookies to ``www.douyin.com``) are dropped unless
``--include-foreign-domain`` is passed.

Usage:
    python scripts/export_douyin_cookie.py data/cookie.tsv
    python scripts/export_douyin_cookie.py data/cookie.tsv --out data/douyin-cookie.txt
    python scripts/export_douyin_cookie.py data/cookie.tsv --config backend/config/downloader.json
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from datetime import datetime, timezone
from pathlib import Path

TARGET_HOST = "www.douyin.com"
PLATFORM = "douyin"

# Cookies a logged-in Douyin web session is expected to carry; used by --report only.
REQUIRED = (
    "sessionid",
    "sessionid_ss",
    "sid_guard",
    "sid_tt",
    "sid_ucp_v1",
    "ssid_ucp_v1",
    "uid_tt",
    "uid_tt_ss",
    "ttwid",
    "odin_tt",
    "msToken",
    "passport_csrf_token",
    "s_v_web_id",
    "UIFID",
    "web_sign_token",
    "n_mh",
    "login_time",
)

NAME_RE = re.compile(r"^[A-Za-z0-9_.\-]+$")
PARENT_MISS = 99


def _parse_expires(raw: str) -> datetime | None:
    """Return an aware UTC datetime, or None for session cookies."""
    text = (raw or "").strip()
    if not text or text.lower() in {"session", "0"}:
        return None
    try:
        stamp = datetime.fromisoformat(text.replace("Z", "+00:00"))
    except ValueError:
        return None
    return stamp if stamp.tzinfo else stamp.replace(tzinfo=timezone.utc)


def _domain_rank(domain: str) -> int:
    """How well a cookie domain matches TARGET_HOST; lower is better, PARENT_MISS = no match."""
    host = domain.strip().lower()
    if host == TARGET_HOST:
        return 1
    if host.startswith(".") and TARGET_HOST.endswith(host):
        return 2
    if host.startswith("."):
        return PARENT_MISS
    return 3 if TARGET_HOST.endswith("." + host) else PARENT_MISS


def parse_records(text: str) -> list[list[str]]:
    """Split the TSV into records, folding wrapped lines back into their record."""
    text = text.lstrip("\ufeff")
    records: list[list[str]] = []
    for line in text.splitlines():
        if not line.strip():
            continue
        fields = line.split("\t")
        if len(fields) >= 6:
            records.append(fields)
        elif records:
            records[-1].extend(fields)
    return records


def collect_cookies(
    text: str, now: datetime, include_foreign: bool = False
) -> tuple[list[tuple[str, str, str]], list[str]]:
    """Pick the cookies to send, returning (name, value, domain) triples plus dropped notes."""
    candidates: dict[str, dict] = {}
    dropped: list[str] = []

    for fields in parse_records(text):
        name, value, domain = fields[0].strip(), fields[1], fields[2].strip()
        expires_raw = fields[4].strip() if len(fields) > 4 else ""

        if not NAME_RE.match(name):
            dropped.append(f"{name!r}: 名称不合法")
            continue
        if not value:
            dropped.append(f"{name}: 值为空")
            continue
        bad = {ch for ch in ("\r", "\n", "\t", ";") if ch in value}
        if bad:
            dropped.append(f"{name}: 值含无法放进请求头的字符 {sorted(bad)}")
            continue

        expires = _parse_expires(expires_raw)
        if expires is not None and expires <= now:
            dropped.append(f"{name}: 已于 {expires.isoformat()} 过期")
            continue
        if _domain_rank(domain) == PARENT_MISS and not include_foreign:
            dropped.append(f"{name}: 域 {domain} 不会被发送到 {TARGET_HOST}")
            continue

        entry = {
            "name": name,
            "value": value,
            "domain": domain,
            "expires": expires,
            "rank": _domain_rank(domain),
        }
        current = candidates.get(name)
        if current is None:
            candidates[name] = entry
        elif _entry_key(entry) > _entry_key(current):
            candidates[name] = entry

    cookies = [(item["name"], item["value"], item["domain"]) for item in candidates.values()]
    return cookies, dropped


def _entry_key(entry: dict) -> tuple:
    """Sort key for picking one copy of a duplicated cookie name."""
    expires = entry["expires"]
    return (
        -entry["rank"],
        expires.timestamp() if expires else float("inf"),
    )


def build_header(cookies: list[tuple[str, str, str]]) -> str:
    return "; ".join(f"{name}={value}" for name, value, _ in cookies)


def inject_config(path: Path, header: str) -> dict:
    """Write the cookie into the downloader config the backend reads, keeping other platforms."""
    data: dict = {}
    if path.exists():
        try:
            data = json.loads(path.read_text(encoding="utf-8") or "{}")
        except json.JSONDecodeError:
            backup = path.with_suffix(path.suffix + ".bak")
            path.replace(backup)
            print(f"原配置不是合法 JSON，已备份到 {backup}", file=sys.stderr)
            data = {}
    data[PLATFORM] = {"cookie": header}
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return data


def _mask(value: str) -> str:
    return f"{value[:6]}…({len(value)}字符)"


def report(cookies: list[tuple[str, str, str]], dropped: list[str], header: str, now: datetime) -> None:
    print(f"参考时间(UTC): {now.isoformat()}")
    print(f"可用 cookie: {len(cookies)} 个 / 请求头 {len(header)} 字符")
    for name, value, domain in cookies:
        print(f"  {name:28s} {domain:16s} {_mask(value)}")
    missing = [name for name in REQUIRED if name not in {c[0] for c in cookies}]
    print("登录态关键项: " + ("全部齐全" if not missing else "缺少 " + ", ".join(missing)))
    if dropped:
        print(f"已剔除 {len(dropped)} 项:")
        for note in dropped:
            print(f"  - {note}")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("source", type=Path, help="cookie.tsv exported from the browser")
    parser.add_argument("--out", type=Path, default=Path("data/douyin-cookie.txt"), help="output header file")
    parser.add_argument("--config", type=Path, default=None, help="backend downloader.json to update")
    parser.add_argument("--report", action="store_true", help="print per-cookie diagnostics")
    parser.add_argument(
        "--include-foreign-domain",
        action="store_true",
        help="also keep cookies whose domain does not reach www.douyin.com (e.g. .bytedance.com)",
    )
    args = parser.parse_args(argv)

    raw = args.source.read_bytes()
    text = raw.decode("utf-8-sig")
    now = datetime.now(timezone.utc)
    cookies, dropped = collect_cookies(text, now, include_foreign=args.include_foreign_domain)
    if not cookies:
        print(f"没有解析出可用 cookie（{args.source}）", file=sys.stderr)
        return 1

    header = build_header(cookies)
    if "\n" in header or "\r" in header:
        print("请求头里混入了换行，已中止", file=sys.stderr)
        return 1

    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(header, encoding="utf-8", newline="")
    print(f"已写入 {args.out}（单行、无 BOM、{len(header)} 字符）")

    if args.config is not None:
        inject_config(args.config, header)
        print(f"已更新 {args.config} 的 {PLATFORM} cookie")

    missing = [name for name in REQUIRED if name not in {c[0] for c in cookies}]
    if missing:
        print("警告: 缺少登录态关键项 " + ", ".join(missing), file=sys.stderr)
    if args.report:
        report(cookies, dropped, header, now)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
