#!/usr/bin/env python3
"""Scrapling bridge for dsh-drawai-openmotion-kit.

Reads a JSON payload (path in argv[1], or stdin if missing/'-'), fetches the
URL with Scrapling's Fetcher or StealthyFetcher, extracts text/links/images and
prints ONE line: OMGRAB_JSON:{...}. Only http/https URLs are accepted and the
page content is returned as data only.
"""
from __future__ import annotations

import html as html_lib
import json
import os
import re
import sys
import time
from datetime import datetime
from pathlib import Path
from urllib.parse import urljoin, urlparse

PREFIX = "OMGRAB_JSON:"
SKIP_SCHEMES = ("data:", "javascript:", "mailto:", "tel:", "blob:", "about:")


def emit(obj):
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass
    print(PREFIX + json.dumps(obj, ensure_ascii=False, separators=(",", ":")))
    sys.stdout.flush()


def clean_text(value):
    if value is None:
        return ""
    text = str(value).replace("\r\n", "\n").replace("\r", "\n")
    text = re.sub(r"[ \t\f\v]+", " ", text)
    text = re.sub(r"\n\s*\n+", "\n", text)
    return text.strip()


def as_list(value):
    if value is None:
        return []
    if isinstance(value, (list, tuple)):
        return list(value)
    return [value]


def attr_urls(markup, tag, attr):
    """Extract attribute values from simple tags without relying on CSS engine."""
    pattern = re.compile(r"<" + tag + r"\b[^>]*?\b" + attr + r"\s*=\s*(?:[\"']([^\"']*)[\"']|([^\s>]+))", re.IGNORECASE)
    out = []
    for m in pattern.finditer(markup or ""):
        val = m.group(1) if m.group(1) is not None else m.group(2)
        if val:
            out.append(html_lib.unescape(val))
    return out

def norm_urls(base, values, limit):
    out = []
    seen = set()
    for raw in as_list(values):
        href = str(raw or "").strip()
        if not href or href.startswith("#") or href.lower().startswith(SKIP_SCHEMES):
            continue
        absolute = urljoin(base, href)
        scheme = urlparse(absolute).scheme.lower()
        if scheme not in ("http", "https"):
            continue
        if absolute in seen:
            continue
        seen.add(absolute)
        out.append(absolute)
        if len(out) >= limit:
            break
    return out


def setup_ca():
    candidates = []
    override = os.environ.get("OM_SCRAPLING_CA")
    if override:
        candidates.append(Path(override))
    local = os.environ.get("LOCALAPPDATA")
    if local:
        candidates.append(Path(local) / "scrapling-ca" / "cacert.pem")
    for ca in candidates:
        if ca.is_file():
            for key in ("SSL_CERT_FILE", "REQUESTS_CA_BUNDLE", "CURL_CA_BUNDLE"):
                os.environ.setdefault(key, str(ca))
            return


def clamp_int(payload, name, default, low, high):
    try:
        value = int(payload.get(name, default))
    except Exception:
        value = default
    return max(low, min(high, value))


def grab(payload):
    started = time.time()
    url = str(payload.get("url") or "").strip()
    if not (url.startswith("http://") or url.startswith("https://")):
        return {"ok": False, "error": "url must start with http:// or https://", "url": url}
    mode = str(payload.get("mode") or "fetcher").lower()
    if mode not in ("fetcher", "stealth"):
        mode = "fetcher"
    timeout = clamp_int(payload, "timeout", 30, 5, 120)
    max_links = clamp_int(payload, "max_links", 30, 1, 300)
    max_text = clamp_int(payload, "max_text", 8000, 100, 20000)

    setup_ca()
    try:
        from scrapling.fetchers import Fetcher, StealthyFetcher
    except Exception as exc:
        return {
            "ok": False,
            "mode": mode,
            "url": url,
            "error": "scrapling import failed: %s: %s" % (exc.__class__.__name__, exc),
            "hint": "Install Scrapling into this Python: python -m pip install \"scrapling[fetchers]\"",
        }

    try:
        if mode == "stealth":
            try:
                page = StealthyFetcher.fetch(url, headless=True, timeout=timeout * 1000)  # Scrapling stealth timeout is in milliseconds
            except TypeError:
                page = StealthyFetcher.fetch(url, headless=True)
        else:
            page = Fetcher.get(url, timeout=timeout)
    except Exception as exc:
        return {
            "ok": False,
            "mode": mode,
            "url": url,
            "error": "fetch failed: %s: %s" % (exc.__class__.__name__, exc),
        }

    status = 0
    try:
        status = int(getattr(page, "status", 0) or 0)
    except Exception:
        pass
    final_url = str(getattr(page, "url", None) or url)

    title = ""
    try:
        title = clean_text(page.css("title::text").get())
    except Exception:
        pass

    text = ""
    try:
        text = clean_text(page.get_all_text(ignore_tags=("script", "style")))
    except Exception:
        pass

    html = ""
    try:
        html = str(getattr(page, "html_content", "") or "")
    except Exception:
        html = ""

    raw_links = attr_urls(html, "a", "href")
    raw_images = attr_urls(html, "img", "src")
    links = norm_urls(final_url, raw_links, max_links)
    images = norm_urls(final_url, raw_images, max_links)

    result = {
        "ok": True,
        "mode": mode,
        "url": final_url,
        "status": status,
        "title": title,
        "text": text[:max_text],
        "text_length": len(text),
        "text_truncated": len(text) > max_text,
        "links": links,
        "images": images,
        "html_length": len(html),
        "elapsed_ms": int((time.time() - started) * 1000),
    }

    save_dir = payload.get("save_dir")
    if save_dir:
        try:
            out_dir = Path(str(save_dir)).expanduser()
            if out_dir.suffix:
                out_dir = out_dir.parent
            out_dir.mkdir(parents=True, exist_ok=True)
            stamp = datetime.now().strftime("%Y%m%d_%H%M%S")
            base = out_dir / ("om_grab_" + stamp)
            n = 1
            while (base.parent / (base.name + ".html")).exists():
                n += 1
                base = out_dir / ("om_grab_" + stamp + "_" + str(n))
            html_path = base.parent / (base.name + ".html")
            json_path = base.parent / (base.name + ".json")
            html_path.write_text(html, encoding="utf-8", errors="replace")
            meta = {k: v for k, v in result.items() if k != "text"}
            meta["text_preview"] = result["text"][:500]
            json_path.write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")
            result["saved_files"] = [str(html_path), str(json_path)]
        except Exception as exc:
            result["save_error"] = "%s: %s" % (exc.__class__.__name__, exc)

    return result


def main():
    try:
        if len(sys.argv) > 1 and sys.argv[1] != "-":
            raw = Path(sys.argv[1]).read_text(encoding="utf-8")
        else:
            raw = sys.stdin.read()
        payload = json.loads(raw or "{}")
        if not isinstance(payload, dict):
            raise ValueError("payload must be a JSON object")
    except Exception as exc:
        emit({"ok": False, "error": "invalid payload: %s: %s" % (exc.__class__.__name__, exc)})
        return 2
    try:
        result = grab(payload)
    except Exception as exc:
        result = {"ok": False, "url": str(payload.get("url") or ""), "error": "unexpected: %s: %s" % (exc.__class__.__name__, exc)}
    emit(result)
    return 0 if result.get("ok") else 1


if __name__ == "__main__":
    sys.exit(main())
