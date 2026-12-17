<p align="center">
  <img src="assets/banner.png" alt="BTRoblox² - Making Roblox Better" width="100%">
</p>

<h1 align="center">BTRoblox²</h1>

<p align="center">
  A regularly updated browser extension for Roblox.com, for <b>Firefox</b> and <b>Chrome</b>.<br>
  Friends, profile, avatar, inventory and home-page upgrades, each with its own on/off switch.
</p>

<p align="center">
  <a href="https://github.com/WhyMyBPU/BTRoblox2/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/WhyMyBPU/BTRoblox2?label=version&color=335fff"></a>
  <img alt="Browsers" src="https://img.shields.io/badge/browsers-Firefox%20%7C%20Chrome-orange">
  <img alt="No data collected" src="https://img.shields.io/badge/data%20collected-none-brightgreen">
  <img alt="License" src="https://img.shields.io/badge/license-All%20Rights%20Reserved-lightgrey">
</p>

---

## Install

| Browser | Get it |
| --- | --- |
| **Firefox** | [BTRoblox² on Firefox Add-ons](https://addons.mozilla.org/en-US/firefox/addon/btroblox-making-roblox-better/) |
| **Chrome** (and Edge, Brave and other Chromium browsers) | [BTRoblox² on the Chrome Web Store](https://chromewebstore.google.com/detail/cafjdkaphcmbgdmkdilhlpdkhogmdfpj) |

After installing, open Roblox and click the BTRoblox² toolbar button to open the settings window. Every feature below can be switched on or off there.

## What it does

### Friends
- **All friend requests, past Roblox's 500 limit.** A card grid showing who each person is, when they sent the request (`Sent at 12/14/2026, 6:53:30 PM`) and how they found you: user search, your profile, a share link, a QR code, a recommendation, or the game they added you from.
- **Sort and filter requests** by sent date, mutual friends, followers, friends or following, and filter by Verified, Roblox Plus or Premium. Includes Ignore All and refresh.
- **Removed-friend alerts** tell you when someone unfriends you.
- **Friend history and "last seen".** Remembers when you last saw a friend online.
- **Last online on profiles**, shown on a friend's profile page.

### Profile
- **Customisable profile layout.** Drag your profile sections into the order you want, and hide Roblox's own sections you don't use.
- **Robux value of what you're wearing**, shown next to *Currently Wearing* and moving with it.
- **Inventory on profiles with item and badge dates**, so you can see when someone got an item or badge.
- Game status, the *More* button, the *Show Items* button and the friends carousel, each optional.
- Supporter badges next to supporters' names.

### Avatar
- **Adjust accessories with a live 3D preview.** Position, rotation and scale sliders with number boxes, and a 3D viewer that updates as you drag.
- Inventory search, an equipped-items counter, item history, wider accessory and layered-clothing limits, and full-range body colours.

### Home, catalog and games
- Second row of friends, usernames under friends, Favorites and Continue moved up, merged *Recommended For You* rows, and optional hiding of friend activity.
- Item pages: in-page 3D previewer, sales, created and updated dates, availability, and download and explorer buttons.
- Game pages: badges you own, a server pager, server region and ping, and compact badge stats.
- Group page layout tweaks, themes, hover previews and faster search.

## Credits

BTRoblox² is built on the original **BTRoblox** by **AntiBoomz**, with contributions from **MaximumADHD**. This version is maintained by **Ryuk** and is regularly updated.

Some features are inspired by **RoSeal**. They were reimplemented from scratch, and no RoSeal code is included. Thanks to the RoSeal developers for the ideas.

## Privacy

BTRoblox² collects **no** user data. It has no analytics, no tracking and no accounts. Your settings stay in your browser's own extension storage and the extension only talks to Roblox's own websites, plus one public list of supporter badges hosted in this repository.

Read the full [privacy policy](https://github.com/WhyMyBPU/btroblox2-supporters/blob/main/PRIVACY.md).

## Source code

The full source for both browsers is here so anyone can read it.

| Folder | What it is |
| --- | --- |
| [`extension/`](extension) | The extension itself. This folder is the **Firefox** version (Manifest V2) as submitted to Mozilla, with no build step or minification. |
| [`build/`](build) | The script that turns `extension/` into the **Chrome** version (Manifest V3), plus the Chrome service worker. |

To build the Chrome version, run `python3 build/build_chrome.py`. The result is written to `dist/chrome`. To load the Firefox version for testing, open `about:debugging`, choose *This Firefox*, then *Load Temporary Add-on*, and pick `extension/manifest.json`.

The source is viewable for reference but is not open source. See [LICENSE](LICENSE).

## Supporter badges

Supporters get a small emoji badge by their name on their profile page. The list is a single file, [`supporters.json`](https://github.com/WhyMyBPU/btroblox2-supporters/blob/main/supporters.json), kept in the separate [btroblox2-supporters](https://github.com/WhyMyBPU/btroblox2-supporters) repository and downloaded by the extension.

## Reporting a bug or suggesting a feature

Open an [issue](https://github.com/WhyMyBPU/BTRoblox2/issues/new/choose) and tell us the browser, the extension version (shown in the settings window) and the page the problem is on.

You can also reach me on [X (@RBLXRyuk)](https://x.com/RBLXRyuk) or on [Roblox](https://www.roblox.com/users/116588/profile).

## Changelog

See [CHANGELOG.md](CHANGELOG.md) and the [releases page](https://github.com/WhyMyBPU/BTRoblox2/releases).

## Legal

BTRoblox² is an independent project. It is **not affiliated with, endorsed by or sponsored by Roblox Corporation**. Roblox is a trademark of Roblox Corporation.

Copyright © 2026 Ryuk. All rights reserved. See [LICENSE](LICENSE).
