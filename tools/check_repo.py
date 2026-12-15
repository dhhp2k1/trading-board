"""统一仓库校验门禁：语法、纯标准库约束、静态资源、版本元数据、单测与可选发版核验。

用法：
  python tools/check_repo.py            # 开发/CI 常规检查（不要求 version.json 已重生成）
  python tools/check_repo.py --release  # 发版前强校验（额外运行 tools/release.py --check）
"""
import argparse
import ast
import json
import os
import py_compile
import re
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SKIP_DIRS = {".git", "__pycache__", ".github", "dist", "build"}
SERVER_STDLIB_MODULES = (
    "alpaca_credentials.py",
    "ecocal.py",
    "etf_decomposition.py",
    "etf_peers.py",
    "http_pool.py",
    "industry_strength.py",
    "notices.py",
    "portfolio_api.py",
    "portfolio_review.py",
    "portfolio_exposure.py",
    "portfolio_overseas.py",
    "portfolio_ledger.py",
    "portfolio_market.py",
    "portfolio_qdii.py",
    "portfolio_reconcile.py",
    "portfolio_series.py",
    "portfolio_snapshot.py",
    "quote_provider.py",
    "server.py",
    "session_compare.py",
    "updater.py",
)
CORE_SCRIPTS = {"klinecharts-9.8.12.js", "main-chart.js", "app.js"}
REQUIRED_JSON = ("version.json", "etf-indexes.json", "industry_members.json")
CRLF_ALLOWED_EXTS = {".bat", ".ps1"}
TEXT_CHECK_EXTS = {
    ".py", ".js", ".cjs", ".css", ".html", ".json", ".svg", ".pem", ".txt", ".bat", ".ps1",
}


def check_line_endings():
    checked = 0
    bad_mixed = []
    bad_crlf = []
    for path in _iter_files():
        ext = os.path.splitext(path)[1].lower()
        name = os.path.basename(path)
        if ext not in TEXT_CHECK_EXTS and name not in {".gitignore", ".gitattributes"}:
            continue
        with open(path, "rb") as stream:
            raw = stream.read()
        has_crlf = b"\r\n" in raw
        has_bare_lf = b"\n" in raw.replace(b"\r\n", b"")
        rel = os.path.relpath(path, ROOT)
        if has_crlf and has_bare_lf:
            bad_mixed.append(rel)
        elif has_crlf and ext not in CRLF_ALLOWED_EXTS:
            bad_crlf.append(rel)
        checked += 1
    if bad_mixed or bad_crlf:
        raise AssertionError(f"行尾格式检查失败：mixed={bad_mixed}, unexpected_crlf={bad_crlf}")
    return checked


def _iter_files(ext=None):
    for cur_root, dirs, names in os.walk(ROOT):
        dirs[:] = sorted(d for d in dirs if d not in SKIP_DIRS)
        for name in sorted(names):
            if ext is None or name.endswith(ext):
                yield os.path.join(cur_root, name)


def check_python_syntax():
    checked = 0
    for path in _iter_files(".py"):
        py_compile.compile(path, doraise=True)
        checked += 1
    return checked


def check_server_stdlib_only():
    local_modules = {os.path.splitext(name)[0] for name in os.listdir(ROOT) if name.endswith(".py")}
    allowed = set(sys.stdlib_module_names) | local_modules | {"__future__"}
    violations = []
    for rel in SERVER_STDLIB_MODULES:
        path = os.path.join(ROOT, rel)
        if not os.path.isfile(path):
            continue
        tree = ast.parse(open(path, encoding="utf-8").read(), filename=rel)
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                for alias in node.names:
                    top = alias.name.split(".")[0]
                    if top not in allowed:
                        violations.append(f"{rel}:{node.lineno} imports {top}")
            elif isinstance(node, ast.ImportFrom):
                if node.level == 0 and node.module:
                    top = node.module.split(".")[0]
                    if top not in allowed:
                        violations.append(f"{rel}:{node.lineno} imports from {top}")
    if violations:
        raise AssertionError("后端服务模块禁止引入第三方依赖：\n  " + "\n  ".join(violations))
    return len(SERVER_STDLIB_MODULES)


def check_js_syntax():
    js_files = [
        p for p in _iter_files(".js")
        if os.path.basename(p) != "klinecharts-9.8.12.js"
    ] + [
        p for p in _iter_files(".cjs")
    ]
    for path in js_files:
        proc = subprocess.run(["node", "--check", path], capture_output=True, text=True)
        if proc.returncode != 0:
            rel = os.path.relpath(path, ROOT)
            raise AssertionError(f"JS 语法检查失败 {rel}:\n{proc.stderr or proc.stdout}")
    return len(js_files)


def check_json_files():
    for rel in REQUIRED_JSON:
        path = os.path.join(ROOT, rel)
        with open(path, encoding="utf-8") as stream:
            json.load(stream)
    return len(REQUIRED_JSON)


def check_html_assets():
    checked = 0
    for rel in ("static/index.html", "static/portfolio/index.html"):
        html_path = os.path.join(ROOT, rel)
        html_dir = os.path.dirname(html_path)
        text = open(html_path, encoding="utf-8").read()
        for attr_match in re.finditer(r'<(?:script|link)\b[^>]*\b(?:src|href)="([^"]+)"[^>]*>', text):
            ref = attr_match.group(1)
            if ref.startswith(("http://", "https://", "//", "data:")):
                continue
            clean = ref.split("?", 1)[0].split("#", 1)[0]
            if clean.startswith("/"):
                target = os.path.join(ROOT, "static", clean.lstrip("/"))
            else:
                target = os.path.join(html_dir, clean)
            if not os.path.isfile(target):
                raise AssertionError(f"{rel} 引用了不存在的静态文件：{ref}")
        if rel == "static/index.html":
            for tag_match in re.finditer(r'<script\b([^>]*)\bsrc="([^"]+)"([^>]*)>', text):
                attrs = tag_match.group(1) + " " + tag_match.group(3)
                src = tag_match.group(2).split("?", 1)[0]
                if src not in CORE_SCRIPTS and 'onerror="void 0"' not in attrs:
                    raise AssertionError(f"static/index.html 可选脚本 {src} 缺少 onerror=\"void 0\" 降级保护")
        checked += 1
    return checked


def check_server_meta():
    sys.path.insert(0, os.path.join(ROOT, "tools"))
    import release
    version, channel, build = release.parse_server_meta(ROOT)
    return f"{channel} v{version} ({build})"


def run_tests():
    py_proc = subprocess.run(
        [sys.executable, "-m", "unittest", "discover", "-s", "tests", "-p", "test_*.py"],
        cwd=ROOT,
    )
    if py_proc.returncode != 0:
        raise AssertionError("Python 单元测试失败")
    cjs_files = sorted(
        os.path.join(ROOT, "tests", name)
        for name in os.listdir(os.path.join(ROOT, "tests"))
        if name.endswith(".cjs")
    )
    for path in cjs_files:
        proc = subprocess.run(["node", path], cwd=ROOT)
        if proc.returncode != 0:
            raise AssertionError(f"Node 测试失败：{os.path.relpath(path, ROOT)}")
    return len(cjs_files)


def main(argv=None):
    parser = argparse.ArgumentParser(description="Trading Board 仓库静态与测试门禁")
    parser.add_argument("--release", action="store_true", help="同时校验 version.json 与 git 分支一致性")
    args = parser.parse_args(argv)

    py_count = check_python_syntax()
    stdlib_count = check_server_stdlib_only()
    js_count = check_js_syntax()
    json_count = check_json_files()
    eol_count = check_line_endings()
    html_count = check_html_assets()
    meta = check_server_meta()
    cjs_count = run_tests()
    if args.release:
        sys.path.insert(0, os.path.join(ROOT, "tools"))
        import release
        version, channel, file_count = release.verify_release(ROOT, check_branch=True)
        print(f"[release-check] ok: {channel} v{version}, {file_count} files")
    print(
        f"[check_repo] PASS: py={py_count}, stdlib_checked={stdlib_count}, "
        f"js={js_count}, json={json_count}, eol={eol_count}, html={html_count}, meta={meta}, node_suites={cjs_count}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
