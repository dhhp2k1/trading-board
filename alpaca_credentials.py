"""Read a complete Alpaca credential pair for the current process."""

import ctypes
import json
import os
import stat
import sys
from pathlib import Path
from threading import Lock
from time import monotonic


_FILE_NAME = "alpaca.dpapi.json"
_MAX_FILE_BYTES = 16_384
_LOCK = Lock()
_cached = None


def _valid(value):
    return isinstance(value, str) and 0 < len(value) <= 1024 and all("!" <= c <= "~" for c in value)


def _unprotect(encrypted):
    from ctypes import wintypes

    class Blob(ctypes.Structure):
        _fields_ = [("size", wintypes.DWORD), ("data", ctypes.c_void_p)]

    # PowerShell ConvertFrom-SecureString emits current-user DPAPI as hex.
    buffer = ctypes.create_string_buffer(bytes.fromhex(encrypted))
    source = Blob(len(buffer) - 1, ctypes.cast(buffer, ctypes.c_void_p))
    output = Blob()
    system32 = 0x00000800  # LOAD_LIBRARY_SEARCH_SYSTEM32
    decrypt = ctypes.WinDLL("crypt32.dll", winmode=system32).CryptUnprotectData
    decrypt.argtypes = [ctypes.POINTER(Blob), ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p,
                        ctypes.c_void_p, wintypes.DWORD, ctypes.POINTER(Blob)]
    decrypt.restype = wintypes.BOOL
    free = ctypes.WinDLL("kernel32.dll", winmode=system32).LocalFree
    free.argtypes = [ctypes.c_void_p]
    free.restype = ctypes.c_void_p
    no_ui = 0x01  # CRYPTPROTECT_UI_FORBIDDEN
    try:
        if not decrypt(ctypes.byref(source), None, None, None, None, no_ui, ctypes.byref(output)):
            return None
        if not output.data or not 0 < output.size <= 2048 or output.size % 2:
            return None
        return ctypes.wstring_at(output.data, output.size // 2)
    finally:
        if output.data:
            ctypes.memset(output.data, 0, output.size)
            free(output.data)


def read():
    """Use a complete environment pair first, then the current Windows user's local pair."""
    global _cached
    key, secret = os.getenv("APCA_API_KEY_ID"), os.getenv("APCA_API_SECRET_KEY")
    if _valid(key) and _valid(secret):
        return key, secret
    if sys.platform != "win32":
        return None

    with _LOCK:
        try:
            base = Path(os.getenv("APPDATA") or Path.home() / ".config")
            path = base / "TradingBoard" / _FILE_NAME
            with path.open("rb") as stream:
                info = os.fstat(stream.fileno())
                if not stat.S_ISREG(info.st_mode) or not 0 < info.st_size <= _MAX_FILE_BYTES:
                    _cached = None
                    return None
                fingerprint = (path, info.st_ino, info.st_mtime_ns, info.st_size)
                if _cached and _cached[0] == fingerprint and monotonic() < _cached[1]:
                    return _cached[2]
                payload = json.loads(stream.read(_MAX_FILE_BYTES + 1))
            _cached = None
            if not isinstance(payload, dict) or payload.get("version") != 1:
                return None
            key, secret = _unprotect(payload["key"]), _unprotect(payload["secret"])
            if _valid(key) and _valid(secret):
                pair = (key, secret)
                _cached = (fingerprint, monotonic() + 30, pair)
                return pair
        except (OSError, ValueError, TypeError, KeyError, AttributeError, RuntimeError, ctypes.ArgumentError):
            _cached = None
    return None
