import base64
import json
import os
import time
from pathlib import Path

from mitmproxy import ctx


ROOT = Path(__file__).resolve().parent.parent
CAPTURE_DIR = Path(os.environ.get("MITM_CAPTURE_DIR", ROOT / "captures"))
MAX_BODY = 1024 * 1024
TEXT_TYPES = ("json", "text", "xml", "javascript", "x-www-form-urlencoded", "html", "csv")


def _body_bytes(message):
    try:
        return message.content or b""
    except Exception:
        return b""


def _pack_body(message):
    raw = _body_bytes(message)
    if not raw:
        return {"bytes": 0, "text": "", "base64": ""}

    content_type = (message.headers.get("content-type") or "").lower()
    truncated = raw[:MAX_BODY]
    packed = {"bytes": len(raw), "truncated": len(raw) > MAX_BODY, "text": "", "base64": ""}
    if any(token in content_type for token in TEXT_TYPES):
        packed["text"] = truncated.decode("utf-8", "replace")
    else:
        packed["base64"] = base64.b64encode(truncated).decode("ascii")
    return packed


def _record(flow):
    request = flow.request
    response = flow.response
    return {
        "ts": time.time(),
        "id": flow.id,
        "error": str(flow.error) if flow.error else None,
        "client": {
            "address": flow.client_conn.address[0] if flow.client_conn else None,
            "port": flow.client_conn.address[1] if flow.client_conn else None,
        },
        "request": {
            "method": request.method,
            "scheme": request.scheme,
            "host": request.host,
            "port": request.port,
            "path": request.path,
            "url": request.pretty_url,
            "http_version": request.http_version,
            "headers": dict(request.headers),
            "body": _pack_body(request),
        },
        "response": None
        if response is None
        else {
            "status_code": response.status_code,
            "reason": response.reason,
            "http_version": response.http_version,
            "headers": dict(response.headers),
            "body": _pack_body(response),
        },
    }


class CaptureAddon:
    def configure(self, updated):
        CAPTURE_DIR.mkdir(parents=True, exist_ok=True)

    def response(self, flow):
        record = _record(flow)
        out = CAPTURE_DIR / ("api_" + time.strftime("%Y%m%d") + ".jsonl")
        with out.open("a", encoding="utf-8") as handle:
            handle.write(json.dumps(record, ensure_ascii=False, separators=(",", ":")) + "\n")

        request = record["request"]
        response = record["response"] or {}
        ctx.log.info(
            "[API] {} {}{} -> {}  {}".format(
                request["method"],
                request["host"],
                request["path"],
                response.get("status_code", "ERR"),
                out.name,
            )
        )

    def error(self, flow):
        record = _record(flow)
        out = CAPTURE_DIR / ("error_" + time.strftime("%Y%m%d") + ".jsonl")
        with out.open("a", encoding="utf-8") as handle:
            handle.write(json.dumps(record, ensure_ascii=False, separators=(",", ":")) + "\n")
        ctx.log.warn("[ERR] {} {}".format(flow.request.pretty_url, flow.error))


addons = [CaptureAddon()]
