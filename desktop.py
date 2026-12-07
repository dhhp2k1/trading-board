"""交易看板桌面版：把本地服务端装进一个原生窗口（Edge WebView2），不再用浏览器。

运行：双击 start.bat，或  pythonw desktop.py
参数：
  --browser   不开原生窗口，退回用浏览器打开（等同旧版 python server.py）
  --mini      以小窗模式启动（置顶的迷你自选），可随时切回完整界面
  --debug     打开 WebView2 开发者工具（F12）

窗口大小、位置、是否最大化保存在 %APPDATA%\\TradingBoard\\window.json；
自选股等网页设置（localStorage）保存在 %APPDATA%\\TradingBoard\\webview\\。
"""
import json
import os
import socket
import sys
import threading
import time
import traceback
import urllib.request

APP_NAME = "TradingBoard"
TITLE = "交易看板"
HOST = "127.0.0.1"
# 端口固定：网页设置（自选股）按 http://127.0.0.1:端口 保存，换端口就看不到旧设置。
PORT = int(os.environ.get("BOARD_PORT", "8765"))
os.environ["BOARD_PORT"] = str(PORT)

DEFAULT_W, DEFAULT_H = 1440, 900
MIN_W, MIN_H = 240, 200

# Bloomberg 风格标题栏：纯黑底、琥珀色标题字（Windows 11 才支持改颜色，Windows 10 只变成深色）
CAPTION_RGB = (0x00, 0x00, 0x00)
TEXT_RGB = (0xFF, 0xA0, 0x28)
BORDER_RGB = (0x30, 0x30, 0x30)


def app_dir():
    base = os.environ.get("APPDATA") or os.path.expanduser("~/.config")
    path = os.path.join(base, APP_NAME)
    os.makedirs(path, exist_ok=True)
    return path


def log_path():
    return os.path.join(app_dir(), "desktop.log")


def log(msg):
    try:
        with open(log_path(), "a", encoding="utf-8") as f:
            f.write(time.strftime("%Y-%m-%d %H:%M:%S ") + msg + "\n")
    except OSError:
        pass


def alert(msg):
    """pythonw 没有控制台，出错时弹窗提示。"""
    log(msg)
    if sys.platform == "win32":
        import ctypes
        ctypes.windll.user32.MessageBoxW(None, msg, TITLE, 0x10)
    else:
        print(msg, file=sys.stderr)


# ---------------- 窗口状态 ----------------
STATE_FILE = None


def load_state():
    try:
        with open(STATE_FILE, encoding="utf-8") as f:
            s = json.load(f)
        w = max(MIN_W, int(s.get("width", DEFAULT_W)))
        h = max(MIN_H, int(s.get("height", DEFAULT_H)))
        x, y = s.get("x"), s.get("y")
        if x is not None and y is not None and not on_screen(int(x), int(y), w, h):
            x = y = None  # 上次在副屏、副屏拔掉了：回到默认居中
        return {"width": w, "height": h, "x": x, "y": y, "maximized": bool(s.get("maximized"))}
    except (OSError, ValueError, TypeError):
        return {"width": DEFAULT_W, "height": DEFAULT_H, "x": None, "y": None, "maximized": False}


def save_state(state):
    try:
        tmp = STATE_FILE + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(state, f)
        os.replace(tmp, STATE_FILE)
    except OSError as e:
        log(f"save_state failed: {e}")


def on_screen(x, y, w, h):
    """标题栏至少有一块落在当前虚拟桌面里才算有效。"""
    if sys.platform != "win32":
        return True
    import ctypes
    gsm = ctypes.windll.user32.GetSystemMetrics
    vx, vy, vw, vh = gsm(76), gsm(77), gsm(78), gsm(79)
    return x + w - 100 > vx and x + 100 < vx + vw and vy <= y + 10 < vy + vh


# ---------------- 深色标题栏 ----------------
def colorref(rgb):
    r, g, b = rgb
    return r | (g << 8) | (b << 16)


def style_title_bar(window):
    if sys.platform != "win32":
        return
    try:
        import ctypes
        from ctypes import wintypes
        hwnd = None
        try:
            hwnd = int(window.native.Handle.ToInt64())
        except Exception:  # noqa: BLE001
            hwnd = ctypes.windll.user32.FindWindowW(None, TITLE)
        if not hwnd:
            log("style_title_bar: window handle not found")
            return
        dwm = ctypes.windll.dwmapi.DwmSetWindowAttribute
        dwm.argtypes = [wintypes.HWND, wintypes.DWORD, ctypes.c_void_p, wintypes.DWORD]

        def set_attr(attr, value):
            v = ctypes.c_int(value)
            return dwm(hwnd, attr, ctypes.byref(v), ctypes.sizeof(v))

        # 20 = DWMWA_USE_IMMERSIVE_DARK_MODE（Win10 20H1+）；19 是更早的 Win10 版本
        if set_attr(20, 1) != 0:
            set_attr(19, 1)
        set_attr(35, colorref(CAPTION_RGB))  # DWMWA_CAPTION_COLOR（Win11）
        set_attr(36, colorref(TEXT_RGB))     # DWMWA_TEXT_COLOR
        set_attr(34, colorref(BORDER_RGB))   # DWMWA_BORDER_COLOR
        # Win10 上要强制重绘一次非客户区，标题栏才会立刻变黑
        SWP_NOSIZE, SWP_NOMOVE, SWP_NOZORDER, SWP_FRAMECHANGED = 0x1, 0x2, 0x4, 0x20
        ctypes.windll.user32.SetWindowPos(
            hwnd, None, 0, 0, 0, 0, SWP_NOSIZE | SWP_NOMOVE | SWP_NOZORDER | SWP_FRAMECHANGED)
    except Exception:  # noqa: BLE001
        log("style_title_bar failed:\n" + traceback.format_exc())


# ---------------- 图标 ----------------
APP_ID = "Miles.TradingBoard"
ICON = os.path.join(os.path.dirname(os.path.abspath(__file__)), "static", "img", "logo.ico")


def set_app_id():
    """让任务栏把看板当成独立程序（显示自己的图标），而不是归到 python.exe 下面。"""
    if sys.platform == "win32":
        try:
            import ctypes
            ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID(APP_ID)
        except Exception:  # noqa: BLE001
            pass


def hwnd_of(window, title):
    import ctypes
    try:
        return int(window.native.Handle.ToInt64())
    except Exception:  # noqa: BLE001
        return ctypes.windll.user32.FindWindowW(None, title)


def set_window_icon(window, title):
    if sys.platform != "win32" or not os.path.exists(ICON):
        return
    try:
        import ctypes
        hwnd = hwnd_of(window, title)
        if not hwnd:
            return
        u = ctypes.windll.user32
        u.LoadImageW.restype = ctypes.c_void_p
        u.PostMessageW.argtypes = [ctypes.c_void_p, ctypes.c_uint, ctypes.c_void_p, ctypes.c_void_p]
        for kind, size in ((1, 256), (0, 32)):  # ICON_BIG / ICON_SMALL
            h = u.LoadImageW(None, ICON, 1, size, size, 0x10)  # IMAGE_ICON, LR_LOADFROMFILE
            if h:
                u.PostMessageW(hwnd, 0x80, kind, h)  # WM_SETICON（异步，不等界面线程）
    except Exception:  # noqa: BLE001
        log("set_window_icon failed:\n" + traceback.format_exc())


def ensure_shortcuts():
    """第一次运行时在桌面放两个快捷方式（带图标）：交易看板、交易看板小窗。之后不再动，删掉也不会再建。"""
    if sys.platform != "win32" or getattr(sys, "frozen", False):
        return
    flag = os.path.join(app_dir(), "shortcuts.done")
    if os.path.exists(flag):
        return
    try:
        import subprocess
        here = os.path.dirname(os.path.abspath(__file__))
        pyw = os.path.join(os.path.dirname(sys.executable), "pythonw.exe")
        if not os.path.exists(pyw):
            pyw = sys.executable
        script = os.path.join(here, "desktop.py")
        ps = "$s=New-Object -ComObject WScript.Shell; $d=[Environment]::GetFolderPath('Desktop');"
        for name, args in (("交易看板", ""), ("交易看板小窗", " --mini")):
            ps += (f"$l=$s.CreateShortcut((Join-Path $d '{name}.lnk')); $l.TargetPath='{pyw}';"
                   f"$l.Arguments='\"{script}\"{args}'; $l.WorkingDirectory='{here}'; $l.IconLocation='{ICON}'; $l.Save();")
        subprocess.run(["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", ps],
                       capture_output=True, creationflags=0x08000000, timeout=20)
        open(flag, "w").close()
        log("desktop shortcuts created")
    except Exception:  # noqa: BLE001
        log("ensure_shortcuts failed:\n" + traceback.format_exc())


# ---------------- 小窗模式 ----------------
# 小窗不是第二个窗口：同一个窗口原地缩成置顶的迷你自选，再切回来恢复原来的大小和位置。
# 注意：不能用 pywebview 的 window.on_top / resize / restore —— 它们会在网页回调的工作线程里直接改
# WinForms 窗体属性（跨线程），在 Windows 上会把界面卡死（v0.7.0 / v0.7.1 的问题）。
# 这里一律用 Win32 的异步调用（SetWindowPos + SWP_ASYNCWINDOWPOS、ShowWindowAsync），不会阻塞界面线程。
MINI_W, MINI_H = 340, 560   # 逻辑像素，按屏幕缩放换算
SWP_NOSIZE, SWP_NOMOVE, SWP_NOZORDER, SWP_NOACTIVATE, SWP_ASYNC = 0x1, 0x2, 0x4, 0x10, 0x4000
HWND_TOPMOST, HWND_NOTOPMOST = -1, -2


def _u32():
    import ctypes
    from ctypes import wintypes
    u = ctypes.windll.user32
    u.SetWindowPos.argtypes = [wintypes.HWND, wintypes.HWND, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_uint]
    u.ShowWindowAsync.argtypes = [wintypes.HWND, ctypes.c_int]
    u.GetWindowRect.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.RECT)]
    u.IsZoomed.argtypes = [wintypes.HWND]
    return u


def _rect(hwnd):
    import ctypes
    from ctypes import wintypes
    r = wintypes.RECT()
    _u32().GetWindowRect(hwnd, ctypes.byref(r))
    return {"x": r.left, "y": r.top, "w": r.right - r.left, "h": r.bottom - r.top}


def _scale(hwnd):
    try:
        import ctypes
        return max(1.0, ctypes.windll.user32.GetDpiForWindow(hwnd) / 96.0)
    except Exception:  # noqa: BLE001
        return 1.0


class Desk:
    """网页里通过 window.pywebview.api 调用。属性都用下划线开头，pywebview 不会把它们暴露给网页。"""

    def __init__(self):
        self._hwnd = None
        self._mini = False
        self._normal = None      # 进入小窗前：物理像素位置大小 + 是否最大化
        self._mini_file = None
        self._lock = threading.Lock()

    def _load_mini(self):
        try:
            with open(self._mini_file, encoding="utf-8") as f:
                g = json.load(f)
            if all(k in g for k in ("x", "y", "w", "h")) and on_screen(g["x"], g["y"], g["w"], g["h"]):
                return g
        except (OSError, ValueError, TypeError):
            pass
        sc = _scale(self._hwnd)
        import ctypes
        sw = ctypes.windll.user32.GetSystemMetrics(0)
        w, h = int(MINI_W * sc), int(MINI_H * sc)
        return {"x": sw - w - int(24 * sc), "y": int(80 * sc), "w": w, "h": h}

    def _apply(self, on, pin):
        with self._lock:
            hwnd, u = self._hwnd, _u32()
            if not hwnd or bool(on) == self._mini:
                return
            try:
                if on:
                    zoomed = bool(u.IsZoomed(hwnd))
                    if zoomed:
                        u.ShowWindowAsync(hwnd, 9)  # SW_RESTORE
                        time.sleep(0.15)
                    self._normal = dict(_rect(hwnd), maximized=zoomed)
                    g = self._load_mini()
                    self._mini = True
                    u.SetWindowPos(hwnd, HWND_TOPMOST if pin else HWND_NOTOPMOST, g["x"], g["y"], g["w"], g["h"],
                                   SWP_NOACTIVATE | SWP_ASYNC)
                else:
                    save_json(self._mini_file, _rect(hwnd))
                    self._mini = False
                    n = self._normal
                    if n:
                        u.SetWindowPos(hwnd, HWND_NOTOPMOST, n["x"], n["y"], n["w"], n["h"], SWP_NOACTIVATE | SWP_ASYNC)
                        if n.get("maximized"):
                            u.ShowWindowAsync(hwnd, 3)  # SW_MAXIMIZE
                    else:
                        u.SetWindowPos(hwnd, HWND_NOTOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_ASYNC)
                        u.ShowWindowAsync(hwnd, 3)
            except Exception:  # noqa: BLE001
                log("set_mini failed:\n" + traceback.format_exc())

    # ---- 给网页调用：都立刻返回，真正的窗口操作在后台线程里异步做 ----
    def set_mini(self, on, pin=True):
        if sys.platform == "win32":
            threading.Thread(target=self._apply, args=(bool(on), bool(pin)), daemon=True).start()
        return True

    def set_on_top(self, on):
        if sys.platform == "win32" and self._hwnd and self._mini:
            _u32().SetWindowPos(self._hwnd, HWND_TOPMOST if on else HWND_NOTOPMOST, 0, 0, 0, 0,
                                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_ASYNC)
        return True

    def is_mini(self):
        return self._mini


def save_json(path, data):
    try:
        tmp = path + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(data, f)
        os.replace(tmp, path)
    except OSError as e:
        log(f"save_json failed: {e}")


# ---------------- 本地服务端 ----------------
def port_open():
    probe = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    try:
        if hasattr(socket, "SO_EXCLUSIVEADDRUSE"):
            probe.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        probe.bind((HOST, PORT))
        return False
    except OSError:
        pass
    finally:
        probe.close()
    try:
        with socket.create_connection((HOST, PORT), timeout=0.3):
            return True
    except OSError:
        return False


def is_our_board():
    try:
        with urllib.request.urlopen(f"http://{HOST}:{PORT}/", timeout=1) as r:
            return TITLE in r.read(4096).decode("utf-8", "ignore")
    except Exception:  # noqa: BLE001
        return False


def running_version():
    """端口上的看板版本；旧版没有 /api/version 时返回 ""，不是看板返回 None。"""
    try:
        with urllib.request.urlopen(f"http://{HOST}:{PORT}/api/version", timeout=1) as r:
            return json.loads(r.read().decode("utf-8")).get("version", "")
    except Exception:  # noqa: BLE001
        return "" if is_our_board() else None


def kill_port_owner():
    """Windows：结束占用端口的旧 python / pythonw 进程（只杀 Python，不碰别的程序）。"""
    if os.name != "nt":
        return
    import subprocess
    flags = 0x08000000  # CREATE_NO_WINDOW
    try:
        out = subprocess.run(["netstat", "-ano", "-p", "TCP"], capture_output=True, text=True,
                             creationflags=flags, timeout=5).stdout
        # 不依赖 "LISTENING" 字样（非英文 Windows 会本地化），只看本地地址列是 127.0.0.1:端口
        pids = set()
        for line in out.splitlines():
            cols = line.split()
            if len(cols) >= 4 and cols[1] == f"{HOST}:{PORT}" and cols[-1].isdigit():
                pids.add(cols[-1])
        for pid in pids:
            if not pid.isdigit() or int(pid) == os.getpid():
                continue
            info = subprocess.run(["tasklist", "/FI", f"PID eq {pid}", "/FO", "CSV", "/NH"],
                                  capture_output=True, text=True, creationflags=flags, timeout=5).stdout.lower()
            if "python" in info or "tradingboard" in info:  # 源码版或 PyInstaller 打包版
                subprocess.run(["taskkill", "/PID", pid, "/F"], capture_output=True, creationflags=flags, timeout=5)
                log(f"killed old board process {pid}")
    except Exception:  # noqa: BLE001
        log("kill_port_owner failed:\n" + traceback.format_exc())


def wait_port_closed(seconds):
    for _ in range(int(seconds / 0.1)):
        if not port_open():
            return True
        time.sleep(0.1)
    return False


def start_server():
    """在后台线程里跑 server.main()。端口上已有同版本看板就复用；是旧版本就先让它退出。"""
    import server  # noqa: E402  同目录的 server.py
    if port_open():
        rv = running_version()
        if rv == server.VERSION:
            log(f"reusing board v{rv} already running on {PORT}")
            return True
        if rv is None:
            alert(f"端口 {PORT} 被别的程序占用了。\n可以关掉那个程序，或设置环境变量 BOARD_PORT 换一个端口"
                  f"（换端口后需要重新导入自选股）。")
            return False
        log(f"old board v{rv or '<0.4'} on {PORT}, replacing with v{server.VERSION}")
        try:
            req = urllib.request.Request(f"http://{HOST}:{PORT}/api/shutdown", data=b"", method="POST")
            urllib.request.urlopen(req, timeout=2).read()
        except Exception:  # noqa: BLE001
            pass
        if not wait_port_closed(2):
            kill_port_owner()
            if not wait_port_closed(3):
                alert(f"旧版本看板还在运行，没能自动关闭。\n请在任务管理器里结束 python / pythonw 进程后重新打开。")
                return False

    if "--no-browser" not in sys.argv:
        sys.argv.append("--no-browser")
    if getattr(sys, "frozen", False):
        server.ROOT = sys._MEIPASS  # PyInstaller 单文件：static/ 被解压到这里

    ready = threading.Event()
    failed = threading.Event()

    def run():
        try:
            server.main(ready_event=ready)
        except Exception:  # noqa: BLE001
            log("server crashed:\n" + traceback.format_exc())
            failed.set()

    threading.Thread(target=run, name="board-server", daemon=True).start()
    deadline = time.monotonic() + 5
    while not failed.is_set():
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            break
        if ready.wait(timeout=min(0.1, remaining)):
            return True
    alert("本地服务端没能启动，详情见 " + log_path())
    return False


def make_main_window(desk, start_mini=False):
    import webview
    state = load_state()
    url = f"http://{HOST}:{PORT}/" + ("?mini=1" if start_mini else "")
    state_w = state
    window = webview.create_window(
        TITLE, url,
        width=state_w["width"], height=state_w["height"], x=state_w["x"], y=state_w["y"],
        min_size=(MIN_W, MIN_H), maximized=state_w["maximized"],
        background_color="#000000", text_select=True, js_api=desk,
    )

    # 只在“正常”状态下记录尺寸，最大化 / 最小化时不覆盖
    live = dict(state)
    flags = {"maximized": state_w["maximized"], "minimized": False}

    def on_resized(width, height):
        if not flags["maximized"] and not flags["minimized"] and not desk._mini:
            live["width"], live["height"] = max(MIN_W, width), max(MIN_H, height)

    def on_moved(x, y):
        if not flags["maximized"] and not flags["minimized"] and not desk._mini and x > -10000:
            live["x"], live["y"] = x, y

    def on_maximized():
        flags["maximized"] = True

    def on_minimized():
        flags["minimized"] = True

    def on_restored():
        # 从最小化还原时，窗口回到最小化之前的状态（可能仍是最大化）
        if flags["minimized"]:
            flags["minimized"] = False
        else:
            flags["maximized"] = False

    def on_closing():
        if desk._mini:  # 在小窗状态下关闭：记住小窗位置；主界面的位置大小保持进入小窗前的
            try:
                save_json(desk._mini_file, _rect(desk._hwnd))
            except Exception:  # noqa: BLE001
                pass
            if desk._normal:
                live["maximized"] = desk._normal.get("maximized", False)
            save_state(live)
            return
        live["maximized"] = flags["maximized"]
        save_state(live)

    def on_shown():
        style_title_bar(window)
        set_window_icon(window, TITLE)
        if sys.platform == "win32":
            try:
                desk._hwnd = hwnd_of(window, TITLE)
            except Exception:  # noqa: BLE001
                pass
            if start_mini:
                desk.set_mini(True, True)

    window.events.shown += on_shown
    window.events.resized += on_resized
    window.events.moved += on_moved
    window.events.maximized += on_maximized
    window.events.minimized += on_minimized
    window.events.restored += on_restored
    window.events.closing += on_closing

    return window


# ---------------- 主程序 ----------------
def main():
    global STATE_FILE
    if getattr(sys, "frozen", False):
        os.chdir(sys._MEIPASS)
    else:
        here = os.path.dirname(os.path.abspath(__file__))
        os.chdir(here)
        sys.path.insert(0, here)

    if "--browser" in sys.argv:
        sys.argv.remove("--browser")
        import server
        server.main()
        return

    try:
        import webview
    except ImportError:
        alert("缺少 pywebview。请双击 start.bat 自动安装，或运行：\n  python -m pip install -r requirements.txt")
        return

    if not start_server():
        return

    STATE_FILE = os.path.join(app_dir(), "window.json")
    set_app_id()

    webview.settings["ALLOW_DOWNLOADS"] = True  # 自选股导出（watchlist.txt）要用
    webview.settings["OPEN_EXTERNAL_LINKS_IN_BROWSER"] = True

    desk = Desk()
    desk._mini_file = os.path.join(app_dir(), "mini.json")
    make_main_window(desk, start_mini="--mini" in sys.argv)
    threading.Thread(target=ensure_shortcuts, daemon=True).start()

    webview.start(
        gui="edgechromium" if sys.platform == "win32" else None,
        private_mode=False,  # 默认是无痕模式，会丢自选股；必须关掉
        storage_path=os.path.join(app_dir(), "webview"),
        debug="--debug" in sys.argv,
    )


if __name__ == "__main__":
    try:
        main()
    except Exception:  # noqa: BLE001
        alert("交易看板启动失败：\n" + traceback.format_exc()[-1500:])
