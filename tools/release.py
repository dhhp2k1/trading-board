"""发版：生成或核验根目录 version.json（版本号、通道、构建时间、更新说明、每个文件的 sha256）。

用法：
  python tools/release.py "这次更新的说明"   # 生成 version.json
  python tools/release.py --check            # 核验 server.py、git 分支与 version.json 一致性
"""
import argparse
import hashlib
import json
import os
import re
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SKIP_DIRS = {".git", "__pycache__", ".github", "dist", "build"}
SKIP_FILES = {"version.json", ".git"}
CHANNELS = ("main", "next")


def _vtuple(version):
    if not re.fullmatch(r"\d+\.\d+\.\d+", str(version or "")):
        raise ValueError(f"版本号必须为 X.Y.Z 格式：{version!r}")
    return tuple(int(part) for part in version.split("."))


def parse_server_meta(root=ROOT):
    with open(os.path.join(root, "server.py"), encoding="utf-8") as stream:
        src = stream.read()
    version_match = re.search(r'^VERSION = "([^"]+)"', src, re.M)
    channel_match = re.search(r'^CHANNEL = "([^"]+)"', src, re.M)
    build_match = re.search(r'^BUILD = "([^"]+)"', src, re.M)
    if not (version_match and channel_match and build_match):
        raise ValueError("server.py 缺少 VERSION / CHANNEL / BUILD 定义")
    version = version_match.group(1)
    channel = channel_match.group(1)
    build = build_match.group(1).strip()
    _vtuple(version)
    if channel not in CHANNELS:
        raise ValueError(f"CHANNEL 必须为 {CHANNELS} 之一：{channel!r}")
    if not build:
        raise ValueError("BUILD 不能为空")
    return version, channel, build


def collect_hashes(root=ROOT):
    files = {}
    for cur_root, dirs, names in os.walk(root):
        dirs[:] = [d for d in dirs if d not in SKIP_DIRS]
        for name in names:
            if name in SKIP_FILES or name.endswith((".pyc", ".png", ".zip")):
                continue
            path = os.path.join(cur_root, name)
            rel = os.path.relpath(path, root).replace(os.sep, "/")
            with open(path, "rb") as stream:
                files[rel] = hashlib.sha256(stream.read()).hexdigest()
    return dict(sorted(files.items()))


def current_git_branch(root=ROOT):
    try:
        proc = subprocess.run(
            ["git", "-C", root, "rev-parse", "--abbrev-ref", "HEAD"],
            capture_output=True, text=True, check=True,
        )
        return proc.stdout.strip()
    except Exception:  # noqa: BLE001
        return None


def verify_release(root=ROOT, *, check_branch=True):
    version, channel, build = parse_server_meta(root)
    vp = os.path.join(root, "version.json")
    if not os.path.isfile(vp):
        raise ValueError("缺少 version.json")
    with open(vp, encoding="utf-8") as stream:
        manifest = json.load(stream)
    if manifest.get("version") != version:
        raise ValueError(f"version.json version={manifest.get('version')!r} 与 server.py {version!r} 不一致")
    if manifest.get("channel") != channel:
        raise ValueError(f"version.json channel={manifest.get('channel')!r} 与 server.py {channel!r} 不一致")
    if manifest.get("build") != build:
        raise ValueError(f"version.json build={manifest.get('build')!r} 与 server.py {build!r} 不一致")
    expected_files = collect_hashes(root)
    actual_files = manifest.get("files")
    if actual_files != expected_files:
        missing = sorted(set(expected_files) - set(actual_files or {}))
        extra = sorted(set(actual_files or {}) - set(expected_files))
        changed = sorted(k for k in expected_files.keys() & (actual_files or {}).keys()
                         if expected_files[k] != actual_files[k])
        raise ValueError(f"version.json 文件清单不一致：missing={missing}, extra={extra}, changed={changed}")
    if check_branch:
        branch = current_git_branch(root)
        if branch in CHANNELS and branch != channel:
            raise ValueError(f"当前分支 {branch!r} 与 CHANNEL={channel!r} 不匹配")
    return version, channel, len(expected_files)


def generate_manifest(notes="", *, root=ROOT, allow_branch_mismatch=False, allow_same_version=False):
    version, channel, build = parse_server_meta(root)
    if not allow_branch_mismatch:
        branch = current_git_branch(root)
        if branch in CHANNELS and branch != channel:
            raise ValueError(f"当前分支 {branch!r} 与 CHANNEL={channel!r} 不匹配")
    vp = os.path.join(root, "version.json")
    if os.path.exists(vp):
        with open(vp, encoding="utf-8") as stream:
            old = json.load(stream)
    else:
        old = {}
    if not allow_same_version and old.get("channel") == channel and old.get("version"):
        if _vtuple(version) <= _vtuple(old["version"]):
            raise ValueError(f"同通道 {channel} 版本号必须递增：{version} <= {old['version']}")
    files = collect_hashes(root)
    manifest = {
        "version": version,
        "channel": channel,
        "build": build,
        "notes": notes,
        "requirements_changed": old.get("files", {}).get("requirements.txt") not in (None, files.get("requirements.txt")),
        "files": files,
    }
    with open(vp, "w", encoding="utf-8", newline="\n") as stream:
        json.dump(manifest, stream, ensure_ascii=False, indent=1)
    return manifest


def main(argv=None):
    parser = argparse.ArgumentParser(description="生成或校验 version.json 发布清单")
    parser.add_argument("notes", nargs="?", default="", help="本次更新说明")
    parser.add_argument("--check", action="store_true", help="仅校验清单、版本号与 git 分支一致性")
    parser.add_argument("--allow-branch-mismatch", action="store_true", help="允许分支与 CHANNEL 不一致")
    parser.add_argument("--allow-same-version", action="store_true", help="允许同通道版本号不递增")
    args = parser.parse_args(argv)
    if args.check:
        version, channel, count = verify_release(ROOT, check_branch=not args.allow_branch_mismatch)
        print(f"release check ok: {channel} v{version}, {count} files")
        return 0
    manifest = generate_manifest(
        args.notes,
        root=ROOT,
        allow_branch_mismatch=args.allow_branch_mismatch,
        allow_same_version=args.allow_same_version,
    )
    print(f"version.json: {manifest['channel']} v{manifest['version']}, {len(manifest['files'])} files")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
