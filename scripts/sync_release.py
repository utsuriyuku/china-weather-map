"""
一键同步工具：同步 Web 端与微信小程序端的共享核心算法与静态数据包。
用法：
  python scripts/sync_release.py
  python scripts/sync_release.py --push-web   # 同时推送 Web 端到 GitHub Pages
"""
import argparse
import os
import shutil
import subprocess

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MP_DIR = os.path.join(ROOT, "miniprogram")
CF_DIR = os.path.join(ROOT, "cloudfunctions")

SYNC_PAIRS = [
    # Shared JS core -> Mini Program utils & Cloud Functions
    (os.path.join(ROOT, "shared", "core.js"), os.path.join(MP_DIR, "utils", "core.js")),
    (os.path.join(ROOT, "shared", "core.js"), os.path.join(CF_DIR, "scheduledRefresh", "core.js")),
]

# WeChat Mini Program require() ONLY supports .js CommonJS modules (NOT .json)!
# Wrap core datasets as `module.exports = ...;` so Mini Program loads them instantaneously.
JSON_TO_JS_DATA = [
    (os.path.join(ROOT, "data", "china_geo.json"), os.path.join(MP_DIR, "data", "china_geo.js")),
    (os.path.join(ROOT, "data", "weather_grid.json"), os.path.join(MP_DIR, "data", "weather_grid.js")),
    (os.path.join(ROOT, "data", "peaks_china.json"), os.path.join(MP_DIR, "data", "peaks_china.js")),
    (os.path.join(ROOT, "data", "featured_spots.json"), os.path.join(MP_DIR, "data", "featured_spots.js")),
    (os.path.join(ROOT, "data", "weekly_live_feed.json"), os.path.join(MP_DIR, "data", "weekly_live_feed.js")),
]

def sync():
    total_kb = 0.0
    for src, dst in SYNC_PAIRS:
        if not os.path.exists(src):
            print(f"[SKIP] missing source: {src}")
            continue
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        shutil.copyfile(src, dst)
        kb = os.path.getsize(dst) / 1024
        total_kb += kb
        print(f"[SYNC] {os.path.relpath(src, ROOT)} -> {os.path.relpath(dst, ROOT)} ({kb:.1f} KB)")

    # Remove stale unused .json/.png files in miniprogram/data/ to keep main package tiny & fast
    mp_data_dir = os.path.join(MP_DIR, "data")
    os.makedirs(mp_data_dir, exist_ok=True)
    for fn in os.listdir(mp_data_dir):
        if fn.endswith(".json") or fn.endswith(".png"):
            os.remove(os.path.join(mp_data_dir, fn))

    for src, dst in JSON_TO_JS_DATA:
        if not os.path.exists(src):
            print(f"[SKIP] missing source: {src}")
            continue
        with open(src, "r", encoding="utf-8") as f:
            raw_json = f.read().strip()
        with open(dst, "w", encoding="utf-8") as f:
            f.write("module.exports = " + raw_json + ";\n")
        kb = os.path.getsize(dst) / 1024
        total_kb += kb
        print(f"[WRAP] {os.path.relpath(src, ROOT)} -> {os.path.relpath(dst, ROOT)} ({kb:.1f} KB)")

    print(f"Sync complete! Total synced assets: {total_kb:.1f} KB")

def push_web():
    subprocess.run(["git", "add", "index.html", "styles.css", "app.js", "shared/", "data/", "README.md"], cwd=ROOT, check=True)
    subprocess.run(["git", "commit", "-m", "chore: sync web and miniprogram shared release"], cwd=ROOT, check=False)
    subprocess.run(["git", "push", "origin", "main"], cwd=ROOT, check=True)
    print("Pushed Web release to GitHub Pages!")

if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--push-web", action="store_true", help="Commit and push Web changes to GitHub Pages")
    args = parser.parse_args()
    sync()
    if args.push_web:
        push_web()
