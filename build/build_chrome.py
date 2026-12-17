#!/usr/bin/env python3
"""Builds the Chrome (Manifest V3) version of BTRoblox² from the shared extension folder.

Usage:  python3 build/build_chrome.py [output_dir]      (default: dist/chrome)

The Firefox version is the `extension/` folder itself (zip its contents to package it).
"""
import json, os, shutil, sys

root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
src = os.path.join(root, "extension")
out = sys.argv[1] if len(sys.argv) > 1 else os.path.join(root, "dist", "chrome")

m = json.load(open(os.path.join(src, "manifest.json")))
c = {k: v for k, v in m.items() if k not in ("browser_specific_settings", "browser_action", "background", "permissions", "web_accessible_resources", "author")}
c["manifest_version"] = 3
c["minimum_chrome_version"] = "111"
c["action"] = {"default_title": m["browser_action"]["default_title"], "default_icon": {"16": "res/icon_16.png", "32": "res/icon_32.png", "48": "res/icon_48.png"}}
c["icons"] = {"16": "res/icon_16.png", "32": "res/icon_32.png", "48": "res/icon_48.png", "128": "res/icon_128.png"}
c["background"] = {"service_worker": "js/sw.js"}
c["host_permissions"] = ["*://*.roblox.com/*", "*://*.rbxcdn.com/*"]
c["permissions"] = ["alarms", "notifications", "contextMenus", "scripting", "storage", "declarativeNetRequest"]
c["web_accessible_resources"] = [{"resources": ["res/*", "css/*"], "matches": ["*://*.roblox.com/*"]}]
c["description"] = "Enhance your Roblox experience! A Chrome port of BTRoblox by AntiBoomz, maintained by Ryuk."

if os.path.exists(out):
    shutil.rmtree(out)

shutil.copytree(src, out, ignore=shutil.ignore_patterns("manifest.json"))
shutil.copy(os.path.join(root, "build", "sw.js"), os.path.join(out, "js", "sw.js"))
json.dump(c, open(os.path.join(out, "manifest.json"), "w"), indent="\t")
print("Chrome build written to", out)
