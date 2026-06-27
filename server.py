from __future__ import annotations

import json
import mimetypes
import os
import re
import threading
import uuid
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, quote, unquote, urlparse


ROOT = Path(__file__).resolve().parent
OUTPUT_DIR = Path(os.environ.get("PDF_EDITOR_OUTPUT_DIR", str(ROOT / "outputs")))
FONT_PATH = Path(os.environ["PDF_EDITOR_FONT"]) if os.environ.get("PDF_EDITOR_FONT") else None
HOST = os.environ.get("PDF_EDITOR_HOST", "127.0.0.1")
PORT = int(os.environ.get("PDF_EDITOR_PORT", "8765"))
SAVE_TARGETS: dict[str, Path] = {}
SAVE_TARGETS_LOCK = threading.Lock()

if FONT_PATH is None:
    for font_candidate in (
        r"C:\Windows\Fonts\Noto Sans SC (TrueType).otf",
        r"C:\Windows\Fonts\NotoSansSC-VF.ttf",
        r"C:\Windows\Fonts\simhei.ttf",
        r"C:\Windows\Fonts\Deng.ttf",
    ):
        candidate_path = Path(font_candidate)
        if candidate_path.exists():
            FONT_PATH = candidate_path
            break


class PdfEditorHandler(BaseHTTPRequestHandler):
    server_version = "LocalPdfEditor/2.0"

    def do_GET(self) -> None:
        parsed = urlparse(self.path)
        route = parsed.path
        if route == "/":
            self._send_file(ROOT / "index.html")
            return
        if route == "/style.css":
            self._send_file(ROOT / "style.css")
            return
        if route == "/app.js":
            self._send_file(ROOT / "app.js")
            return
        if route.startswith("/vendor/"):
            self._send_vendor(route)
            return
        if route == "/font":
            self._send_font()
            return
        if route == "/metadata":
            self._send_json(
                {
                    "font": str(FONT_PATH) if FONT_PATH and FONT_PATH.exists() else "",
                    "outputDir": str(OUTPUT_DIR),
                }
            )
            return
        if route == "/choose-save-path":
            try:
                suggested_name = self._suggested_save_name(parsed.query)
                output_path = choose_save_path(suggested_name)
                if output_path is None:
                    self._send_json({"ok": False, "cancelled": True, "error": "Save cancelled"})
                    return
                token = uuid.uuid4().hex
                with SAVE_TARGETS_LOCK:
                    SAVE_TARGETS[token] = output_path
                self._send_json({"ok": True, "token": token, "path": str(output_path), "name": output_path.name})
            except Exception as exc:
                self._send_json({"ok": False, "error": str(exc)}, status=500)
            return

        self.send_error(404, "Not found")

    def do_POST(self) -> None:
        parsed = urlparse(self.path)
        if parsed.path not in {"/save", "/save-as", "/save-selected"}:
            self.send_error(404, "Not found")
            return

        content_length = int(self.headers.get("Content-Length", "0"))
        if content_length <= 0:
            self._send_json({"ok": False, "error": "No PDF data received"}, status=400)
            return

        try:
            payload = self.rfile.read(content_length)
            if not payload.startswith(b"%PDF"):
                self._send_json({"ok": False, "error": "Received data is not a PDF file"}, status=400)
                return

            suggested_name = self._suggested_save_name(parsed.query)
            if parsed.path == "/save-selected":
                token = parse_qs(parsed.query).get("token", [""])[0]
                with SAVE_TARGETS_LOCK:
                    output_path = SAVE_TARGETS.pop(token, None)
                if output_path is None:
                    self._send_json({"ok": False, "error": "Save target expired or missing"}, status=400)
                    return
            elif parsed.path == "/save-as":
                output_path = choose_save_path(suggested_name)
                if output_path is None:
                    self._send_json({"ok": False, "cancelled": True, "error": "Save cancelled"})
                    return
            else:
                output_path = unique_output_path(suggested_name)

            output_path.parent.mkdir(parents=True, exist_ok=True)
            output_path.write_bytes(payload)
            self._send_json(
                {
                    "ok": True,
                    "path": str(output_path),
                    "name": output_path.name,
                    "bytes": len(payload),
                }
            )
        except Exception as exc:
            self._send_json({"ok": False, "error": str(exc)}, status=500)

    def log_message(self, format: str, *args: object) -> None:
        print(f"[pdf-editor] {self.address_string()} - {format % args}")

    def _suggested_save_name(self, query: str) -> str:
        query_name = parse_qs(query).get("name", [""])[0]
        header_name = self.headers.get("X-PDF-Name", "")
        raw_name = unquote(query_name or header_name or "edited.pdf")
        return safe_pdf_name(raw_name)

    def _send_font(self) -> None:
        if not FONT_PATH or not FONT_PATH.exists():
            self.send_error(404, "Chinese font not found")
            return

        content_type = "font/otf" if FONT_PATH.suffix.lower() == ".otf" else "font/ttf"
        self.send_response(200)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(FONT_PATH.stat().st_size))
        self.send_header("Content-Disposition", f"inline; filename*=UTF-8''{quote_header(FONT_PATH.name)}")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        with FONT_PATH.open("rb") as handle:
            while True:
                chunk = handle.read(1024 * 1024)
                if not chunk:
                    break
                self.wfile.write(chunk)

    def _send_file(self, path: Path) -> None:
        if not path.exists() or not path.is_file():
            self.send_error(404, "File not found")
            return

        content_type = mimetypes.guess_type(path.name)[0] or "application/octet-stream"
        data = path.read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", f"{content_type}; charset=utf-8" if content_type.startswith("text/") else content_type)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    def _send_vendor(self, route: str) -> None:
        vendor_root = (ROOT / "vendor").resolve()
        requested = (vendor_root / unquote(route.removeprefix("/vendor/"))).resolve()
        if vendor_root not in requested.parents and requested != vendor_root:
            self.send_error(403, "Forbidden")
            return
        self._send_file(requested)

    def _send_json(self, data: dict[str, object], status: int = 200) -> None:
        payload = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(payload)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(payload)


def safe_pdf_name(value: str) -> str:
    name = Path(value).name.strip() or "edited.pdf"
    name = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", name)
    if not name.lower().endswith(".pdf"):
        name = f"{name}.pdf"
    stem = Path(name).stem[:120] or "edited"
    return f"{stem}.pdf"


def unique_output_path(suggested_name: str) -> Path:
    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
    stem = Path(suggested_name).stem
    stamp = datetime.now().strftime("%Y%m%d_%H%M%S")
    candidate = OUTPUT_DIR / f"{stem}_edited_{stamp}.pdf"
    counter = 2
    while candidate.exists():
        candidate = OUTPUT_DIR / f"{stem}_edited_{stamp}_{counter}.pdf"
        counter += 1
    return candidate


def choose_save_path(suggested_name: str) -> Path | None:
    result: dict[str, str | BaseException | None] = {"path": None, "error": None}

    def show_dialog() -> None:
        try:
            import tkinter as tk
            from tkinter import filedialog

            OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
            root = tk.Tk()
            root.withdraw()
            root.attributes("-topmost", True)
            root.update()
            selected = filedialog.asksaveasfilename(
                parent=root,
                title="选择 PDF 保存位置",
                initialdir=str(OUTPUT_DIR),
                initialfile=suggested_name,
                defaultextension=".pdf",
                filetypes=[("PDF 文件", "*.pdf"), ("所有文件", "*.*")],
            )
            root.destroy()
            result["path"] = selected or None
        except BaseException as exc:
            result["error"] = exc

    # Keep Tk in a short-lived STA-style thread so the HTTP worker can wait cleanly.
    dialog_thread = threading.Thread(target=show_dialog, daemon=False)
    dialog_thread.start()
    dialog_thread.join()

    if result["error"] is not None:
        raise RuntimeError(result["error"])

    selected_path = result["path"]
    if not selected_path:
        return None
    path = Path(str(selected_path))
    if path.suffix.lower() != ".pdf":
        path = path.with_suffix(".pdf")
    return path


def quote_header(value: str) -> str:
    return quote(value)


def main() -> None:
    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
    server = ThreadingHTTPServer((HOST, PORT), PdfEditorHandler)
    print(f"Local PDF editor running at http://{HOST}:{PORT}")
    print(f"Output directory: {OUTPUT_DIR}")
    server.serve_forever()


if __name__ == "__main__":
    main()
