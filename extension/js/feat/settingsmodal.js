"use strict"

// Tells people when a newer version is out, and gives them a button to get it
const UpdateNotice = {
	KEY: "btrUpdateInfo",
	DISMISS: "btrUpdateDismissed",
	info: null,
	
	// "3.10.2" > "3.9.9"
	isNewer(a, b) {
		const pa = String(a).split(".").map(n => parseInt(n, 10) || 0)
		const pb = String(b).split(".").map(n => parseInt(n, 10) || 0)
		for(let i = 0; i < Math.max(pa.length, pb.length); i++) {
			if((pa[i] || 0) !== (pb[i] || 0)) { return (pa[i] || 0) > (pb[i] || 0) }
		}
		return false
	},
	
	get outdated() {
		return !!this.info?.latest && this.isNewer(this.info.latest, chrome.runtime.getManifest().version)
	},
	
	// Latest published version from addons.mozilla.org, remembered for six hours
	async latest(force) {
		if(!force && this.info && Date.now() - this.info.at < 6 * 3600e3) { return this.info }
		
		const stored = await new Promise(resolve => chrome.storage.local.get([this.KEY], d => resolve(d?.[this.KEY] || null)))
		if(!force && stored && Date.now() - stored.at < 6 * 3600e3) { return this.info = stored }
		
		// Chrome updates itself from the Web Store and has no public version lookup, so only Firefox checks addons.mozilla.org
		if(IS_FIREFOX) try {
			const res = await fetch(`https://addons.mozilla.org/api/v5/addons/addon/${encodeURIComponent(chrome.runtime.id)}/?lang=en-US`)
			if(res.ok) {
				const json = await res.json()
				this.info = { at: Date.now(), latest: json?.current_version?.version || "", url: json?.url || "" }
				chrome.storage.local.set({ [this.KEY]: this.info })
				return this.info
			}
		} catch(ex) {}
		
		return this.info = stored || { at: Date.now(), latest: "", url: "" }
	},
	
	// Button next to the version number
	async setup(root) {
		const btn = root.querySelector(".btr-update-btn")
		if(!btn) { return }
		
		const paint = () => {
			btn.classList.toggle("btr-update-available", this.outdated)
			btn.textContent = this.outdated ? `Update to v${this.info.latest}` : "Check for updates"
			btn.hidden = false
		}
		
		btn.addEventListener("click", async () => {
			if(btn.disabled) { return }
			btn.disabled = true
			
			if(!this.outdated) {
				btn.textContent = "Checking…"
				const info = await this.latest(true)
				
				if(this.outdated) { paint(); btn.disabled = false; return }
				
				let message
				
				if(info?.latest) {
					message = "You're up to date ✓"
				} else {
					// addons.mozilla.org has no listing for this copy (a test build) or can't be reached, so ask the browser itself
					const result = await new Promise(resolve => {
						const timer = setTimeout(() => resolve(null), 4000)
						try { backgroundScript.send("requestUpdate", r => { clearTimeout(timer); resolve(r) }) }
						catch(ex) { clearTimeout(timer); resolve(null) }
					})
					
					if(result?.status === "update_available") { message = "Update found, installing… reload Roblox when it finishes" }
					else if(result?.status === "no_update") { message = "You're up to date ✓" }
					else if(result?.status === "throttled") { message = "Checked a moment ago, try again later" }
					else { message = IS_FIREFOX ? "Can't check: this copy isn't published on Firefox Add-ons" : "Can't check right now. Chrome also updates add-ons by itself." }
				}
				
				btn.textContent = message
				setTimeout(() => { paint(); btn.disabled = false }, 6000)
				return
			}
			
			btn.textContent = "Updating…"
			
			backgroundScript.send("requestUpdate", result => {
				if(result?.status === "update_available") {
					btn.textContent = "Updating… reload Roblox when it finishes"
				} else {
					// The browser has not picked it up yet, so send them to the add-on page to install it
					btn.textContent = "Opening add-on page…"
					window.open(this.info?.url || (IS_FIREFOX ? `https://addons.mozilla.org/firefox/addon/${encodeURIComponent(chrome.runtime.id)}/` : `https://chromewebstore.google.com/detail/${encodeURIComponent(chrome.runtime.id)}`), "_blank")
					setTimeout(() => { paint(); btn.disabled = false }, 4000)
				}
			})
		})
		
		await this.latest(false)
		paint()
	},
	
	// A small note on Roblox pages, once per new version
	async remind() {
		await this.latest(false)
		if(!this.outdated) { return }
		
		const dismissed = await new Promise(resolve => chrome.storage.local.get([this.DISMISS], d => resolve(d?.[this.DISMISS])))
		if(dismissed === this.info.latest || document.querySelector(".btr-update-toast")) { return }
		
		const el = document.createElement("div")
		el.className = "btr-update-toast"
		
		const text = document.createElement("span")
		text.textContent = `BTRoblox² v${this.info.latest} is available.`
		
		const open = document.createElement("button")
		open.type = "button"
		open.textContent = "Update"
		open.addEventListener("click", () => { el.remove(); SettingsModal.toggle(true) })
		
		const close = document.createElement("button")
		close.type = "button"
		close.className = "btr-update-toast-close"
		close.textContent = "✕"
		close.title = "Dismiss"
		close.addEventListener("click", () => { el.remove(); chrome.storage.local.set({ [this.DISMISS]: this.info.latest }) })
		
		el.append(text, open, close)
		document.body.append(el)
	}
}

const SettingsModal = {
	enabled: false,
	
	// Opens the window and, if something goes wrong, says so on the page instead of failing silently
	openSafe() {
		const run = () => {
			try { this.toggle(true) }
			catch(ex) { this.showError(ex) }
		}
		
		try { SETTINGS.load(run) }
		catch(ex) { this.showError(ex) }
	},
	
	showError(ex) {
		console.error("[BTRoblox²] could not open settings", ex)
		
		try {
			const box = document.createElement("div")
			box.style.cssText = "position:fixed;top:70px;left:50%;transform:translateX(-50%);z-index:2147483000;max-width:640px;padding:12px 16px;border-radius:10px;background:#7a1717;color:#fff;font:13px/1.4 sans-serif;box-shadow:0 6px 24px rgba(0,0,0,.5);cursor:pointer"
			box.textContent = `BTRoblox² could not open settings: ${ex?.message || ex}. Please send this message to the developer. (click to dismiss)`
			box.addEventListener("click", () => box.remove())
			document.body.append(box)
		} catch(ex2) {}
	},
	
	toggle(force) {
		$.assert(this.enabled, "not enabled")
		this.init()
		
		const visible = typeof force === "boolean" ? force : this.settingsDiv.parentNode !== document.body
		this.visible = visible
		
		if(!visible && typeof SidebarOrder !== "undefined") {
			SidebarOrder.cancel() // closing the settings window without saving drops any sidebar changes
		}
		
		if(visible) {
			this.refreshSidebarControls?.()

			document.$watch(">body", body => this.visible && body.appendChild(this.settingsDiv))
			
			if(location.hostname === "create.roblox.com") {
				this.settingsDiv.classList.add("btr-dark-theme")
			} else {
				const copyThemeFromElement = target => {
					this.settingsDiv.classList.toggle("btr-light-theme", target.classList.contains("light-theme"))
					this.settingsDiv.classList.toggle("btr-dark-theme", target.classList.contains("dark-theme"))
				}
			
				document.$watch(".light-theme:not(.btr-settings-modal), .dark-theme:not(.btr-settings-modal)", target => {
					if(this.themeObserver || !this.settingsDiv.parentNode) { return }

					this.themeObserver = new MutationObserver(() => copyThemeFromElement(target))
					this.themeObserver.observe(target, { attributeFilter: ["class"], attributes: true })
					copyThemeFromElement(target)
				})
			}

			const lastContentOpen = sessionStorage.getItem("btr-settings-open")
			if(lastContentOpen && this.contentDivs[lastContentOpen]) {
				this.switchContent(lastContentOpen)
			} else {
				this.switchContent("main")
			}
		} else {
			this.switchContent("main")
			
			sessionStorage.removeItem("btr-settings-open")
			this.settingsDiv.remove()
			this.resetPosition?.()

			if(this.themeObserver) {
				this.themeObserver.disconnect()
				this.themeObserver = null
			}
		}
	},
	
	enable() {
		this.enabled = true
		setTimeout(() => { try { UpdateNotice.remind().catch(() => {}) } catch(ex) {} }, 6000)
		document.$on("click", ".btr-settings-toggle", () => this.toggle())
		
		// we only want to remember settings visibility when navigating same-origin or through history
		if(sessionStorage.getItem("btr-settings-open") && performance.getEntriesByType("navigation")[0]?.type === "navigate") {
			let sameOrigin = false
			
			try { sameOrigin = new URL(document.referrer).host === location.host }
			catch(ex) {}
			
			if(!sameOrigin) {
				sessionStorage.removeItem("btr-settings-open")
			}
		}
		
		try {
			const url = new URL(window.location.href)

			if(url.searchParams.get("btr_settings_open")) {
				sessionStorage.setItem("btr-settings-open", true)

				url.searchParams.delete("btr_settings_open")
				window.history.replaceState(null, null, url.toString())
			}
		} catch(ex) {}

		if(sessionStorage.getItem("btr-settings-open")) {
			this.openSafe()
		}
	},
	
	switchContent(name) {
		$.assert(this.enabled, "not enabled")
		
		if(this.currentContent === name) { return }

		const lastElem = this.currentContent && this.contentDivs[this.currentContent]
		if(lastElem) {
			lastElem.classList.remove("selected")
		}

		const newElem = name && this.contentDivs[name]
		if(newElem) {
			newElem.classList.add("selected")
		}

		this.currentContent = name
		sessionStorage.setItem("btr-settings-open", name)
	},
	
	init() {
		$.assert(this.enabled, "not enabled")
		if(this.settingsDiv) { return }
		
		this.settingsDiv = html`
		<div class=btr-settings-modal>
			<div class=btr-settings>
				<div class=btr-settings-header>
					<div class=btr-settings-header-title>BTRoblox²</div>
					<span class=btr-settings-header-version>v${chrome.runtime.getManifest().version}</span>
					<button class=btr-update-btn type=button hidden></button>
					<div style="flex: 1 1 auto"></div>
					<input class=btr-settings-search type=search placeholder="Search settings…" spellcheck=false autocomplete=off>
					<div class="btr-settings-header-close btr-settings-toggle" title="Close">✕</div>
				</div>
				<div class="btr-settings-content selected" id=btr-settings-main data-name=main>
					<group label=General path=general>
						<checkbox label="Hide Ads" path=hideAds></checkbox>
						<checkbox label="Warn If RoSeal Is Also Installed" path=rosealWarning></checkbox>
						<checkbox label="Fast User Search" path=general.fastSearch></checkbox>
						<div>
							<checkbox label="Show Chat" path=!hideChat></checkbox>
							<checkbox label="Minimize Chat" path=smallChatButton require=!hideChat></checkbox>
						</div>
						<checkbox label="Show 'Copy Id' Context Items" path=enableContextMenus></checkbox>
						<checkbox label="Higher Robux Precision" path=higherRobuxPrecision></checkbox>
						
						<div class=btr-robux-row>
							<label style="">Robux to Cash Conversion Rate</label>
							<span style="width: calc(100% - 14px); display: inline-flex; margin-top: 2px;">
								<select id=btr-robuxToCash-currency style="flex: 0 1 auto">
									<option value=None>None</option>
									<option value=Custom>Custom</option>
									<hr></hr>
								</select>
								<input id=btr-robuxToCash-cash type=text placeholder="$4.99" pattern="^.*?\\d+(\\.\\d+)?$"></input>
								<span id=btr-robuxToCash-robux-container>
									<span id=btr-robuxToCash-robux-symbol></span>
									<input id=btr-robuxToCash-robux type=text placeholder="500" pattern="^\\d+$"></input>
								</span>
								<select id=btr-robuxToCash-rate style="flex: 1 1 auto; min-width: 0; margin-left: 4px; display: none;"></select>
							</span>
							<span class=btr-setting-reset-button path=general.robuxToUSDRate></span>
						</div>
					</group>
					<group label=Navigation path=navigation toggleable>
						<checkbox label="Keep Sidebar Open" path=noHamburger require=false></checkbox>
						<checkbox label="Hide Roblox Plus Promo Card in Sidebar" path=hidePlusPromo require=false></checkbox>
						<div class=btr-navigation-buttons-row>
							<div class=btr-sidebar-controls>
								<button class="btn-control-xs btr-sidebar-modify">Modify Sidebar</button>
								<button class="btr-sidebar-icon-btn btr-sidebar-save" title="Save this sidebar order" style="display:none">✓</button>
								<button class="btr-sidebar-icon-btn btr-sidebar-reset" title="Reset the sidebar to its normal order" style="display:none">↺</button>
							</div>
						</div>
						<div class=btr-sidebar-hint style="display:none">Drag the sidebar buttons into the order you want, then click the green check to save.</div>
						<div class=btr-settings-nav-lists>
							<group label="Sidebar"></group>
							<group label="Header"></group>
						</div>
					</group>
					<group label=Home path=home>
						<checkbox label="Show More Friends (home screen)" path=friendsSecondRow></checkbox>
						<checkbox label="Show Friend Usernames (home screen)" path=friendsShowUsername></checkbox>
						<checkbox label="Move Continue Above Recommended (home screen)" path=continueAtTop></checkbox>
						<checkbox label="Merge Repeated Recommended Rows (home screen)" path=mergeRecommended></checkbox>
						<checkbox label="Move Favorites to Top (home screen)" path=favoritesAtTop></checkbox>
						<checkbox label="Hide Friend Activity (home screen)" path=hideFriendActivity></checkbox>
					</group>
					<group label=Friends path=friends>
						<checkbox label="Show All Friend Requests (friends page, beyond Roblox's 500 limit). Large lists can slow your browser." path=uncappedRequests></checkbox>
						<checkbox label="Track Removed Friends (friends page and alerts). Keeps a copy of your friends list in this browser to spot who disappears." path=removedAlerts></checkbox>
						<checkbox label="Last Seen Panel (friends page). Remembers when friends were last online, checked in the background." path=lastSeen></checkbox>
						<checkbox label="Show Last Online on Profiles (next to the follower counts)" path=profileLastOnline></checkbox>
						<checkbox label="Online Alerts for Chosen Friends (desktop notifications; pick friends with the bell in the Last Seen panel)" path=onlineAlerts require=lastSeen></checkbox>
					</group>
					<group label=Avatar path=avatar toggleable>
						<checkbox label="Equipped Items Counter" path=equipCounter></checkbox>
						<checkbox label="Search All Items Next to Recent (avatar editor)" path=inventorySearch></checkbox>
						<checkbox label="Item History and Missing Items (avatar editor)" path=itemHistory></checkbox>
						<checkbox label="Adjust Accessories Panel (avatar editor)" path=adjustAccessories></checkbox>
						<checkbox label="Remove Accessory Limits" path=removeAccessoryLimits></checkbox>
						<checkbox label="Remove Layered Clothing Limits" path=removeLayeredLimits></checkbox>
						<checkbox label="Full-Range Body Colors" path=fullRangeBodyColors></checkbox>
						<checkbox label="Asset Refinement (WIP)" path=assetRefinement></checkbox>
					</group>
					<group label=Profile path=profile toggleable>
						<checkbox label="Show More Friends (profile)" path=friendsSecondRow></checkbox>
						<checkbox label="Show Friend Usernames (profile)" path=friendsShowUsername></checkbox>
						<checkbox label="Currently Wearing 'Show Items' Button (profile)" path=showItemsButton></checkbox>
						<checkbox label="In-Game Status Next to Name (profile)" path=gameStatus></checkbox>
						<checkbox label="'More' Button Under Stats (profile)" path=moreButton></checkbox>
						<checkbox label="Embed Inventory (profile)" path=embedInventoryEnabled></checkbox>
						<checkbox label="Show Supporter Badges (profile)" path=supporterBadges></checkbox>
						<checkbox label="Hide Roblox's Own Copies of Profile Sections (About, Badges, Experiences, Communities, Favorites…)" path=hideRobloxSections></checkbox>
						<div style="margin:6px 0"><button class="btn-control-xs btr-profile-layout-btn">Customize Profile Layout</button></div>
					</group>
					<group label=Groups path=groups toggleable>
						<checkbox label="Modify Layout (group pages)" path=modifyLayout></checkbox>
					</group>
					<group label="Game Details" path=gamedetails toggleable>
						<checkbox label="Highlight Owned Badges" path=showBadgeOwned></checkbox>
						<checkbox label="Compact Badge Stats" path=compactBadgeStats></checkbox>
						<checkbox label="Paged Server List" path=addServerPager></checkbox>
					</group>
					<group label="Item Details" path=itemdetails toggleable>
						<checkbox label="Item Previewer" path=itemPreviewer></checkbox>
						<button btr-tab=itemPreviewerSettings class=btn-control-xs>Previewer Preferences</button>
						<checkbox label="Show Explorer Button" path=explorerButton></checkbox>
						<checkbox label="Show Download Button" path=downloadButton></checkbox>
						<checkbox label="Show Content Button" path=contentButton></checkbox>
					</group>
					<group label=Inventory path=inventory toggleable>
						<checkbox label="Inventory Tools (inventory page)" path=inventoryTools></checkbox>
						<checkbox label="Search Box (inventory page)" path=search></checkbox>
						<checkbox label="Show When You Got an Item on Hover (inventory page)" path=itemDates></checkbox>
					</group>
					<group label=Catalog path=catalog toggleable>
						<checkbox label="Show Owned Items (catalog)" path=showOwnedAssets></checkbox>
					</group>
					<group label="Create" path=create toggleable>
						<checkbox label="Downloadable Version History" path=downloadVersion></checkbox>
						<checkbox label="Modify Asset Options" path=assetOptions></checkbox>
					</group>
					<group label="Advanced">
						<div id=btr-settings-wip>
						</div>
						<details id=btr-settings-experiments>
							<summary>Roblox Experiment Editor</summary>
						</details>
						<div style="margin-top: 12px; float:right; width: 100%; clear:both">
							<button id=btr-fix-chat class=btn-control-xs style=float:left>Fix invis chat messages</button>
							<button id=btr-reset-settings class=btn-control-xs style=float:right>Reset settings to default</button>
						</div>
					</group>
					<group label="Credits">
						<div class=btr-credits>
							<div class=btr-credits-card>
								<div class=btr-credits-heading>Credits to</div>
								<div class=btr-credits-names>AntiBoomz &amp; MaximumADHD</div>
								<div class=btr-credits-sub>for the original source code</div>
							</div>
							<div class=btr-credits-card>
								<div class=btr-credits-heading>Inspired by</div>
								<div class=btr-credits-names>The RoSeal developers</div>
								<div class=btr-credits-sub>for feature ideas (roseal.live). RoSeal is no longer maintained. No RoSeal code is used.</div>
							</div>
							<div class=btr-credits-text>BTRoblox² is an unofficial Firefox port of BTRoblox, maintained by Ryuk.</div>
						</div>
					</group>
				</div>
				
				<div class=btr-settings-content id=btr-settings-item-previewer data-name=itemPreviewerSettings>
					<div class=btr-settings-content-header>
						<button class="btn-control-sm btr-close-subcontent"><span class=icon-left></span></button>
						<h4>Item Previewer Preferences</h4>
					</div>
					<div>
						<group>
							<checkbox label="Item Previewer" path=itemdetails.itemPreviewer></checkbox>
							<checkbox label="Hover Previewer" path=general.hoverPreview></checkbox>
							<br>
							<checkbox label="Show Layered Clothing (WIP)" path=general.previewLayeredClothing></checkbox>
							<br>
							<select label="Automatically open previewer:" path=itemdetails.itemPreviewerMode>
								<option value=never>Never</option>
								<option value=animations>For Animations</option>
								<option value=always>Always</option>
							</select>
							<select label="Preview on hover:" path=general.hoverPreviewMode>
								<option value=never>Never</option>
								<option value=always>Always</option>
							</select>
						</group>
					</div>
				</div>
				<div class=btr-settings-footer>
					<div class=btr-settings-footer-links style="display:flex;align-items:center;gap:12px;flex:0 0 auto">
						<span>Questions or support?</span>
						<a href="https://www.roblox.com/users/116588/profile" target="_blank" rel="noopener noreferrer" title="Roblox profile" aria-label="Roblox profile" style="display:inline-flex;width:20px;height:20px;color:inherit"><svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" fill-rule="evenodd" aria-hidden="true"><path d="M5.49 0.73 L23.27 5.49 L18.51 23.27 L0.73 18.51Z M9.67 7.96 L16.04 9.67 L14.33 16.04 L7.96 14.33Z"/></svg></a>
						<a href="https://x.com/RBLXRyuk" target="_blank" rel="noopener noreferrer" title="X (Twitter)" aria-label="X (Twitter)" style="display:inline-flex;width:20px;height:20px;color:inherit"><svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true"><path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z"/></svg></a>
					</div>
					<div style="flex: 1 1 auto"></div>
					<button type=button class=btr-settings-refresh title="Most settings apply instantly. Settings marked ↻ need a page refresh.">Changes apply instantly</button>
				</div>
			</div>
		</div>`
		
		if(!IS_DEV_MODE) {
			for(const elem of this.settingsDiv.$findAll("[devOnly]")) {
				elem.remove()
			}
		}
		
		if(SETTINGS.loadError) {
			this.settingsDiv.$find(".btr-settings-header").after(html`<div style="width: 100%; flex: 0 0 auto; white-space: pre-line; padding: 4px; text-align: center; background: red; top: 30px; z-index:1000; font-size: 15px; color: white; font-weight: bold;">Settings failed to load, changes may not save</div>`)
		}
		
		if(SHARED_DATA.syncLoadError) {
			this.settingsDiv.$find(".btr-settings-header").after(html`<div style="width: 100%; flex: 0 0 auto; white-space: pre-line; padding: 4px; text-align: center; background: red; top: 30px; z-index:1000; font-size: 15px; color: white; font-weight: bold;">${SHARED_DATA.syncLoadError}</div>`)
		}
		
		this.contentDivs = {}
		
		for(const elem of this.settingsDiv.$findAll(".btr-settings-content[data-name]")) {
			elem.classList.remove("selected")
			this.contentDivs[elem.dataset.name] = elem
		}
	
		this.settingsDiv.$on("click", "[btr-tab]:not([disabled])", ev => this.switchContent(ev.currentTarget.getAttribute("btr-tab")))
		this.settingsDiv.$on("click", ".btr-close-subcontent", () => this.switchContent("main"))
		
		this.settingsDiv.$find(".btr-profile-layout-btn")?.$on("click", () => ProfileLayout.openEditor())
		
		if(typeof SidebarOrder !== "undefined") { // Modify Sidebar
			const modifyBtn = this.settingsDiv.$find(".btr-sidebar-modify")
			const saveBtn = this.settingsDiv.$find(".btr-sidebar-save")
			const resetBtn = this.settingsDiv.$find(".btr-sidebar-reset")
			const hint = this.settingsDiv.$find(".btr-sidebar-hint")
			
			this.refreshSidebarControls = () => {
				const editing = SidebarOrder.editing
				
				modifyBtn.disabled = editing
				modifyBtn.textContent = editing ? "Modifying..." : "Modify Sidebar"
				saveBtn.style.display = editing ? "" : "none"
				resetBtn.style.display = editing || SidebarOrder.hasCustomOrder() ? "" : "none"
				hint.style.display = editing ? "" : "none"
			}
			
			SidebarOrder.stateListeners.push(this.refreshSidebarControls)
			
			modifyBtn.$on("click", () => {
				if(!SidebarOrder.setEditing(true)) {
					alert("The sidebar isn't on this page. Open a Roblox page that has the left sidebar, then try again.")
				}
			})
			
			saveBtn.$on("click", () => SidebarOrder.saveEdit())
			resetBtn.$on("click", () => SidebarOrder.reset())
			
			this.refreshSidebarControls()
		}
		
		{ // Drag the settings window by its title bar
			const windowDiv = this.settingsDiv.$find(".btr-settings")
			const headerDiv = this.settingsDiv.$find(".btr-settings-header")
			let offsetX = 0, offsetY = 0
			let drag = null
			
			const apply = () => {
				windowDiv.style.transform = offsetX || offsetY ? `translate(${offsetX}px, ${offsetY}px)` : ""
			}
			
			// Keeps at least part of the title bar on screen
			const clampToViewport = () => {
				const rect = windowDiv.getBoundingClientRect()
				if(!rect.width) { return }
				
				const left = Math.min(Math.max(rect.left, 60 - rect.width), window.innerWidth - 60)
				const top = Math.min(Math.max(rect.top, 0), window.innerHeight - 30)
				
				offsetX += left - rect.left
				offsetY += top - rect.top
				apply()
			}
			
			headerDiv.addEventListener("pointerdown", ev => {
				if(ev.button !== 0 || ev.target.closest(".btr-settings-header-close, .btr-settings-search")) { return }
				
				drag = { x: ev.clientX, y: ev.clientY, offsetX, offsetY }
				
				try { headerDiv.setPointerCapture(ev.pointerId) }
				catch(ex) {}
				
				ev.preventDefault()
			})
			
			headerDiv.addEventListener("pointermove", ev => {
				if(!drag) { return }
				
				offsetX = drag.offsetX + (ev.clientX - drag.x)
				offsetY = drag.offsetY + (ev.clientY - drag.y)
				apply()
				clampToViewport()
			})
			
			const endDrag = ev => {
				if(!drag) { return }
				drag = null
				
				try { headerDiv.releasePointerCapture(ev.pointerId) }
				catch(ex) {}
			}
			
			headerDiv.addEventListener("pointerup", endDrag)
			headerDiv.addEventListener("pointercancel", endDrag)
			
			// Double-click the title bar to put the window back in the center
			headerDiv.addEventListener("dblclick", ev => {
				if(ev.target.closest(".btr-settings-header-close, .btr-settings-search")) { return }
				offsetX = 0
				offsetY = 0
				apply()
			})
			
			window.addEventListener("resize", () => {
				if(this.settingsDiv.isConnected) { clampToViewport() }
			})
			
			// Reopening starts back in the center
			this.resetPosition = () => {
				offsetX = 0
				offsetY = 0
				drag = null
				apply()
			}
		}

		this.settingsDiv.$on("click", "#btr-fix-chat", () => {
			RobloxApi.chat.getUserConversations(1, 10).then(json => {
				for(const conversation of json) {
					RobloxApi.chat.markAsRead(conversation.id)
				}
			})
		})
		
		//
		
		let labelCounter = 0
		
		{ // Navigation Buttons
			const navButtons = this.settingsDiv.$find(".btr-settings-nav-lists")
			const header = navButtons.$find(`group[label="Header"]`)
			const sidebar = navButtons.$find(`group[label="Sidebar"]`)
			
			const onUpdate = []
			
			const createCheckbox = (labelText, callback) => {
				const checkbox = html`<checkbox></checkbox>`
				checkbox.classList.add("btr-settings-checkbox")
				
				const labelIndex = labelCounter++
				const label = html`<label for="btr-settings-input-${labelIndex}" title="${labelText}">${labelText}</label>`
				
				const input = html`<input type=checkbox id="btr-settings-input-${labelIndex}">`
				const resetButton = html`<span class=btr-setting-reset-button></span>`
				
				input.$on("change", () => callback(input.checked))
				resetButton.$on("click", () => callback(null))
				
				checkbox.append(input, label, resetButton)
				return { elem: checkbox, input, resetButton }
			}
			
			for(const element of Object.values(Navigation.elements)) {
				if(element.parent) { continue }
				
				const checkbox = createCheckbox(element.label || element.name, enabled => {
					element.setEnabled(enabled)
				})
				
				const parent = element.name.startsWith("header") ? header : sidebar
				parent.append(checkbox.elem)
				
				onUpdate.push(() => {
					checkbox.input.checked = element.enabled
					checkbox.resetButton.classList.toggle("disabled", element.isDefault)
				})
				
				if(element.settings) {
					for(const setting of Object.values(element.settings)) {
						const settingCheckbox = createCheckbox(setting.label || setting.name, enabled => {
							setting.setEnabled(enabled)
						})
						
						settingCheckbox.elem.style.paddingLeft = "20px"
						parent.append(settingCheckbox.elem)
						
						onUpdate.push(() => {
							settingCheckbox.input.checked = setting.enabled
							settingCheckbox.resetButton.classList.toggle("disabled", setting.isDefault)
						})
					}
				}
			}
			
			const update = () => {
				for(const fn of onUpdate) {
					fn()
				}
			}
			
			SETTINGS.onChange("navigation.elements", update)
			update()
		}
		
		{ // RobuxToCash
			const currencySelect = this.settingsDiv.$find("#btr-robuxToCash-currency")
			const cashInput = this.settingsDiv.$find("#btr-robuxToCash-cash")
			const robuxInput = this.settingsDiv.$find("#btr-robuxToCash-robux")
			
			for(const option of RobuxToCash.Options) {
				currencySelect.append(html`<option value=${option.name}>${option.name}</option>`)
			}
			
			const currencyChanged = () => {
				if(currencySelect.value === "Custom") {
					const savedSymbolCash = (cashInput.value || "$4.99").replace(/\\/g, "\\\\").replace(/,/g, "\\c")
					const savedRobux = (robuxInput.value || "500").replace(/\\/g, "\\\\").replace(/,/g, "\\c")
					
					const savedValue = `Custom,${savedSymbolCash},${savedRobux}`
					SETTINGS.set("general.robuxToUSDRate", savedValue)
				} else {
					SETTINGS.set("general.robuxToUSDRate", currencySelect.value)
				}
			}
			
			currencySelect.$on("change", currencyChanged)
			
			cashInput.$on("change", () => {
				currencySelect.value = "Custom"
				currencyChanged()
			})
			
			robuxInput.$on("change", () => {
				currencySelect.value = "Custom"
				currencyChanged()
			})
			
			cashInput.$on("keydown", ev => ev.keyCode === 13 && cashInput.blur())
			robuxInput.$on("keydown", ev => ev.keyCode === 13 && robuxInput.blur())
			
			const update = () => {
				const option = RobuxToCash.getSelectedOption()
				
				currencySelect.value = option.name
				
				if(option.name === "None") {
					cashInput.setAttribute("disabled", "")
					robuxInput.setAttribute("disabled", "")
				} else {
					cashInput.removeAttribute("disabled")
					robuxInput.removeAttribute("disabled")
					
					cashInput.value = `${option.symbol}${option.cash}`
					robuxInput.value = option.robux
				}
			}
			
			SETTINGS.onChange("general.robuxToUSDRate", update)
			update()
		}

		{ // Reset Settings
			const resetButton = this.settingsDiv.$find("#btr-reset-settings")
			const resetButtonDefaultText = resetButton.textContent
			let isResetting = false
			let resetInterval
			let resetTimer

			resetButton.$on("click", () => {
				if(!isResetting) {
					isResetting = true

					resetTimer = 3
					resetButton.textContent = `Are you sure? (${resetTimer})`

					resetInterval = setInterval(() => {
						if(--resetTimer > 0) {
							resetButton.textContent = `Are you sure? (${resetTimer})`
							return
						}

						clearInterval(resetInterval)
						resetInterval = null
						resetButton.textContent = resetButtonDefaultText
						isResetting = false
					}, 1e3)
					return
				}

				clearInterval(resetInterval)
				resetInterval = null
				resetButton.textContent = resetButtonDefaultText
				isResetting = false

				SETTINGS.resetToDefault()
			})
		}

		// Settings 

		const settingsDone = {}
		const joinPaths = (group, path) => (!group || path.includes(".") ? path : `${group}.${path}`)

		for(const group of this.settingsDiv.$findAll("group")) {
			const groupPath = group.getAttribute("path") || ""

			const titleContainer = html`<div class=btr-setting-group-title-container></div>`
			const title = html`<h4>${group.getAttribute("label") || ""}</h4>`
			titleContainer.prepend(title)
			group.prepend(titleContainer)

			if(group.hasAttribute("minimizable")) {
				const contentContainer = html`<div class=btr-setting-group-content></div>`
				titleContainer.after(contentContainer)

				while(contentContainer.nextSibling) {
					contentContainer.append(contentContainer.nextSibling)
				}
				
				title.$on("click", () => {
					if(group.hasAttribute("minimized")) {
						group.removeAttribute("minimized")
					} else {
						group.setAttribute("minimized", "")
					}
				})
			}
			
			if(group.hasAttribute("toggleable")) {
				const toggleSetting = group.getAttribute("toggleable") || "enabled"
				const settingPath = joinPaths(groupPath, toggleSetting)
				settingsDone[settingPath] = true

				const toggle = html`<div class=btr-settings-enabled-toggle>`
				toggle.dataset.btrPath = settingPath
				title.after(toggle)

				const resetButton = html`<span class=btr-setting-reset-button path=${settingPath}></span>`
				toggle.append(resetButton)

				const update = () => {
					const enabled = SETTINGS.get(settingPath)
					toggle.classList.toggle("checked", enabled)

					group.classList.toggle("btr-group-disabled", !enabled)
				}

				toggle.$on("click", () => {
					SETTINGS.set(settingPath, !SETTINGS.get(settingPath))
				})

				SETTINGS.onChange(settingPath, update)
				update()
			}

			for(const select of group.$findAll("select[path]")) {
				const settingPath = joinPaths(groupPath, select.getAttribute("path"))
				settingsDone[settingPath] = true

				const wrapper = html`<div class=btr-select></div>`
				wrapper.dataset.btrPath = settingPath
				const resetButton = html`<span class=btr-setting-reset-button path=${settingPath}></span>`

				if(select.hasAttribute("label")) {
					wrapper.append(html`<label>${select.getAttribute("label") || ""}</label>`, html`<br>`)
				}

				select.before(wrapper)
				wrapper.append(select, resetButton)

				const titleOption = select.options[0] && select.options[0].hasAttribute("disabled") ? select.options[0] : null
				const titleOptionFormat = titleOption ? titleOption.textContent : null

				if(titleOption) {
					titleOption.style.display = "none"
				}

				const update = () => {
					select.value = SETTINGS.get(settingPath)

					const selected = select.selectedOptions[0]
					if(selected && titleOption && titleOption !== selected) {
						titleOption.textContent = titleOptionFormat.replace(/%opt%/g, () => selected.textContent)
						select.value = titleOption.value
					}
				}

				select.$on("change", () => {
					const selected = select.selectedOptions[0]
					if(!selected || selected.hasAttribute("disabled")) { return }

					SETTINGS.set(settingPath, select.value)
				})
				
				SETTINGS.onChange(settingPath, update)
				update()

				const requireAttr = select.getAttribute("require") || "enabled"
				const requirePath = joinPaths(groupPath, requireAttr.replace(/^!/, ""))

				if(SETTINGS.hasSetting(requirePath)) {
					const requireUpdate = () => {
						let value = SETTINGS.get(requirePath)
						if(requireAttr.startsWith("!")) { value = !value }

						if(value) {
							select.removeAttribute("disabled")
						} else {
							select.setAttribute("disabled", "")
						}
					}
					
					SETTINGS.onChange(requirePath, requireUpdate)
					requireUpdate()
				}
			}

			for(const checkbox of group.$findAll("checkbox[path]")) {
				const settingAttr = checkbox.getAttribute("path")
				const settingPath = joinPaths(groupPath, settingAttr.replace(/^!/, ""))
				settingsDone[settingPath] = true

				checkbox.classList.add("btr-settings-checkbox")
				checkbox.dataset.btrPath = settingPath

				const input = html`<input type=checkbox>`
				checkbox.prepend(input)

				const labelIndex = labelCounter++
				input.id = `btr-settings-input-${labelIndex}`

				const labelText = checkbox.hasAttribute("label") ? checkbox.getAttribute("label") : settingPath
				const label = html`<label for=btr-settings-input-${labelIndex} title="${labelText}">${labelText}</label>`
				checkbox.append(label)

				if(SETTINGS.hasSetting(settingPath)) {
					input.$on("change", () => {
						let value = input.checked
						if(settingAttr.startsWith("!")) { value = !value }

						SETTINGS.set(settingPath, value)
					})

					const resetButton = html`<span class=btr-setting-reset-button path=${settingPath}></span>`
					label.after(resetButton)

					const update = () => {
						let value = !!SETTINGS.get(settingPath)
						if(settingAttr.startsWith("!")) { value = !value }

						input.checked = value
					}
	
					SETTINGS.onChange(settingPath, update)
					update()
	
					const requireAttr = checkbox.getAttribute("require") || "enabled"
					const requirePath = joinPaths(groupPath, requireAttr.replace(/^!/, ""))
	
					if(SETTINGS.hasSetting(requirePath)) {
						const requireUpdate = () => {
							let value = SETTINGS.get(requirePath)
							if(requireAttr.startsWith("!")) { value = !value }

							if(value) {
								input.removeAttribute("disabled")
							} else {
								input.setAttribute("disabled", "")
							}
						}
						
						SETTINGS.onChange(requirePath, requireUpdate)
						requireUpdate()
					}
				} else {
					label.textContent += " (Bad setting)"
				}
			}
		}

		const wipGroup = this.settingsDiv.$find("#btr-settings-wip")
		
		for(const [groupPath, settingsGroup] of Object.entries(SETTINGS.loadedSettings)) {
			for(const [settingName, settingValueInfo] of Object.entries(settingsGroup)) {
				const defaultValueInfo = DEFAULT_SETTINGS[groupPath][settingName]
				const settingValue = settingValueInfo.value

				const settingPath = `${groupPath}.${settingName}`
				if(settingsDone[settingPath] || defaultValueInfo.hidden && !(defaultValueInfo.hidden === "devOnly" && IS_DEV_MODE)) { continue }

				if(typeof settingValue === "boolean") {
					const checkbox = html`<checkbox></checkbox>`
					checkbox.dataset.btrPath = settingPath
					const input = html`<input id=btr-settings-input-${labelCounter} type=checkbox>`
					const label = html`<label for=btr-settings-input-${labelCounter++} title="${settingPath}">${settingPath}</label>`

					checkbox.append(input)
					checkbox.append(label)

					const resetButton = html`<span class=btr-setting-reset-button path=${settingPath}></span>`
					checkbox.append(resetButton)

					wipGroup.append(checkbox)

					const update = () => {
						input.checked = !!SETTINGS.get(settingPath)
					}

					input.$on("change", () => {
						SETTINGS.set(settingPath, input.checked)
					})

					SETTINGS.onChange(settingPath, update)
					update()
				} else if(typeof settingValue === "string" && defaultValueInfo.validValues) {
					const select = html`<select style="width:50%">
						<option selected disabled>${settingPath}</option>
					</select>`
					
					for(const value of defaultValueInfo.validValues) {
						select.append(html`<option value="${value}">${value}</option>`)
					}
					
					select.dataset.btrPath = settingPath
					wipGroup.append(select)
					
					const titleOption = select.options[0] && select.options[0].hasAttribute("disabled") ? select.options[0] : null
					const titleOptionFormat = titleOption ? titleOption.textContent : null

					if(titleOption) {
						titleOption.style.display = "none"
					}

					const update = () => {
						select.value = SETTINGS.get(settingPath)

						const selected = select.selectedOptions[0]
						if(selected && titleOption && titleOption !== selected) {
							titleOption.textContent = titleOptionFormat.replace(/%opt%/g, () => selected.textContent)
							select.value = titleOption.value
						}
						
						for(const option of select.$findAll("option:not([disabled])")) {
							option.textContent = option === selected ? `${option.value} (selected)` : option.value
						}
					}

					select.$on("change", () => {
						const selected = select.selectedOptions[0]
						if(!selected || selected.hasAttribute("disabled")) { return }

						SETTINGS.set(settingPath, select.value)
					})
					
					SETTINGS.onChange(settingPath, update)
					update()
				} else {
					wipGroup.append(html`<div>${settingPath} (${typeof settingValue})`)
				}
			}
		}
		
		for(const btn of this.settingsDiv.$findAll(".btr-setting-reset-button")) {
			btn.append(html`<span class=btr-cross></span>`)
		}
		
		for(const btn of this.settingsDiv.$findAll(".btr-setting-reset-button[path]")) {
			const settingPath = btn.getAttribute("path")

			const update = () => {
				btn.classList.toggle("disabled", SETTINGS.getIsDefault(settingPath))
			}

			btn.$on("click", ev => {
				SETTINGS.reset(settingPath)
				ev.preventDefault()
				ev.stopPropagation()
			})

			SETTINGS.onChange(settingPath, update)
			update()
		}
		
		this.buildLayout()
		this.setupNotes()
		try { UpdateNotice.setup(this.settingsDiv) } catch(ex) { console.error(ex) }
		this.setupRefreshTracking()
		this.robloxExperimentsChanged()
	},
	
	// How each setting takes effect. true = applies instantly. A function decides by the new value
	// (it returns true when that value applies instantly). Anything not listed needs a page refresh.
	liveSettings: {
		"general.theme": true,
		"general.hideChat": true,
		"general.enableContextMenus": true,
		"general.robuxToUSDRate": true,
		"general.hideAds": value => value === true, // hiding is instant, but turning it back off needs a refresh
		"avatar.equipCounter": true,
		"avatar.inventorySearch": true,
		"avatar.itemHistory": true,
		"avatar.adjustAccessories": true,
		"friends.uncappedRequests": true,
		"friends.removedAlerts": true,
		"friends.lastSeen": true,
		"friends.profileLastOnline": true,
		"friends.onlineAlerts": true,
		"profile.showItemsButton": true,
		"profile.gameStatus": true,
		"profile.moreButton": true,
		"profile.layout": true,
		"profile.hideRobloxSections": true,
		"navigation.noHamburger": true,
		"navigation.hidePlusPromo": true,
		"navigation.elements": true,
		"navigation.sidebarOrder": true
	},
	
	needsRefresh(path, value) {
		const live = this.liveSettings[path]
		if(live === true) { return false }
		if(typeof live === "function") { return !live(value) }
		
		// Settings with no row in this window (internal ones) don't count
		return !!this.settingsDiv?.querySelector(`[data-btr-path="${path}"]`)
	},
	
	setupRefreshTracking() {
		const button = this.settingsDiv.$find(".btr-settings-refresh")
		
		button.$on("click", () => {
			if(button.classList.contains("needed")) { location.reload() }
		})
		
		SETTINGS.onChange((value, isDefault, path) => {
			if(path && this.needsRefresh(path, value)) {
				button.classList.add("needed")
				button.textContent = "↻ Refresh page to apply"
			}
		})
		
		// Mark the settings that can't apply instantly
		for(const row of this.settingsDiv.$findAll("[data-btr-path]")) {
			const live = this.liveSettings[row.dataset.btrPath]
			if(live === true) { continue }
			
			const tag = document.createElement("span")
			tag.className = "btr-refresh-tag"
			tag.textContent = typeof live === "function" ? "↻ to undo" : "↻ Refresh"
			tag.title = typeof live === "function"
				? "Turning this on is instant. Turning it off needs a page refresh."
				: "This setting needs a page refresh to take effect."
			
			if(row.classList.contains("btr-settings-enabled-toggle")) {
				row.parentNode.querySelector("h4")?.after(tag)
			} else if(row.tagName === "SELECT") {
				row.after(tag)
			} else {
				row.append(tag)
			}
		}
	},
	
	// Heads-up lines under settings: what a setting changes, and when two settings can get in each other's way.
	// level "warn" is shown in amber. "with" means the note only shows while that other setting is also on.
	NOTES: [
		{ path: "navigation.noHamburger", text: "Keeps the sidebar open all the time, which makes the page narrower on small windows." },
		{ path: "navigation.hidePlusPromo", text: "Finds the card by its text, so it can stop working if Roblox rewords it." },
		{ path: "friends.uncappedRequests", level: "warn", text: "Loads every friend request. A very large list can slow your browser." },
		{ path: "friends.removedAlerts", text: "Keeps a copy of your friends list in this browser." },
		{ path: "friends.lastSeen", text: "Checks your friends' status in the background every few minutes, even with no Roblox tab open." },
		{ path: "friends.onlineAlerts", text: "Sends desktop notifications. Pick which friends with the bell in the Last Seen panel." },
		{ path: "avatar.itemHistory", text: "Saves item names and your recent avatars in this browser." },
		{ path: "avatar.removeAccessoryLimits", level: "warn", text: "Roblox may still refuse to save outfits over its limits." },
		{ path: "avatar.removeLayeredLimits", level: "warn", text: "Roblox may still refuse to save outfits over its limits." },
		{ path: "avatar.assetRefinement", with: "avatar.adjustAccessories", level: "warn", text: "Both of these add accessory position and rotation sliders to the avatar editor, so you will see two sets. Turn one off." },
		{ path: "avatar.adjustAccessories", with: "avatar.assetRefinement", level: "warn", text: "Asset Refinement also adds accessory sliders, so you will see two sets. Turn one off." },
		{ path: "general.hideAds", text: "Turning this back off needs a page refresh." },
		{ path: "general.rosealWarning", text: "Only ever shows if RoSeal is also installed." }
	],
	
	setupNotes() {
		const root = this.settingsDiv
		
		for(const note of this.NOTES) {
			const row = root.$find(`[data-btr-path="${note.path}"]`)
			if(!row || !SETTINGS.hasSetting(note.path)) { continue }
			
			const line = document.createElement("div")
			line.className = "btr-setting-note" + (note.level === "warn" ? " btr-setting-note-warn" : "")
			line.textContent = (note.level === "warn" ? "⚠ " : "ℹ ") + note.text
			row.after(line)
			
			const update = () => {
				const on = !!SETTINGS.get(note.path) && (!note.with || !!SETTINGS.get(note.with))
				line.style.display = on ? "" : "none"
				line.dataset.btrNoteOn = on ? "1" : ""
			}
			
			SETTINGS.onChange(note.path, update)
			if(note.with) { SETTINGS.onChange(note.with, update) }
			update()
		}
	},
	
	// Turns the groups into tabs (left list) with a search box
	buildLayout() {
		const main = this.contentDivs.main
		const groups = [...main.children].filter(el => el.tagName === "GROUP")
		
		const rail = document.createElement("nav")
		rail.className = "btr-settings-rail"
		
		const pane = document.createElement("div")
		pane.className = "btr-settings-pane"
		
		const noResults = document.createElement("div")
		noResults.className = "btr-settings-noresults"
		noResults.textContent = "No settings match your search."
		
		const search = this.settingsDiv.$find(".btr-settings-search")
		const items = []
		
		const selectTab = index => {
			groups.forEach((group, i) => group.classList.toggle("btr-group-active", i === index))
			items.forEach((item, i) => item.classList.toggle("act", i === index))
			pane.scrollTop = 0
			
			try { sessionStorage.setItem("btr-settings-tab", groups[index].getAttribute("label") || "") }
			catch(ex) {}
		}
		
		const filter = () => {
			const query = search.value.trim().toLowerCase()
			main.classList.toggle("btr-searching", !!query)
			
			let anyVisible = false
			
			for(const group of groups) {
				const groupMatch = !!query && (group.getAttribute("label") || "").toLowerCase().includes(query)
				let any = false
				
				for(const row of group.$findAll("checkbox, .btr-select, .btr-robux-row")) {
					const text = `${row.textContent} ${row.dataset.btrPath || ""}`.toLowerCase()
					const match = !query || groupMatch || text.includes(query)
					
					row.classList.toggle("btr-search-hidden", !match)
					if(match) { any = true }
				}
				
				const visible = !query || groupMatch || any
				group.classList.toggle("btr-search-hide", !visible)
				if(visible) { anyVisible = true }
			}
			
			noResults.style.display = query && !anyVisible ? "block" : "none"
		}
		
		groups.forEach((group, index) => {
			const label = group.getAttribute("label") || ""
			
			if(label === "Advanced") {
				rail.append(document.createElement("hr"))
			}
			
			const item = document.createElement("button")
			item.type = "button"
			item.className = "btr-rail-item"
			item.textContent = label
			item.addEventListener("click", () => {
				search.value = ""
				filter()
				selectTab(index)
			})
			
			rail.append(item)
			items.push(item)
			pane.append(group)
		})
		
		pane.append(noResults)
		main.append(rail, pane)
		
		search.addEventListener("input", filter)
		search.addEventListener("keydown", ev => {
			if(ev.key === "Escape" && search.value) {
				search.value = ""
				filter()
				ev.stopPropagation()
			}
		})
		
		let startIndex = 0
		
		try {
			const saved = sessionStorage.getItem("btr-settings-tab")
			const found = groups.findIndex(group => group.getAttribute("label") === saved)
			if(found !== -1) { startIndex = found }
		} catch(ex) {}
		
		selectTab(startIndex)
		
		this.layout = { rail, pane, noResults, groups, items, selectTab, filter, search }
		
		// The owner's admin tab is added here, and only if the signed-in account is the owner
		if(typeof AdminPanel !== "undefined") { AdminPanel.maybeInstall(this) }
	},
	
	// Adds an extra tab after the built-in ones (used by the owner-only admin panel)
	addTab(label, group) {
		const layout = this.layout
		if(!layout) { return }
		
		const index = layout.groups.length
		group.setAttribute("label", label)
		
		const item = document.createElement("button")
		item.type = "button"
		item.className = "btr-rail-item"
		item.textContent = label
		item.addEventListener("click", () => {
			layout.search.value = ""
			layout.filter()
			layout.selectTab(index)
		})
		
		layout.groups.push(group)
		layout.items.push(item)
		layout.rail.append(item)
		layout.pane.insertBefore(group, layout.noResults)
	},

	experiments: {},
	
	getSavedExperiments() {
		const data = SETTINGS.get("general.experiments")
		let saved
		
		try { saved = JSON.parse(data || "{}") }
		catch(ex) { console.error(ex) }
		
		return saved instanceof Object && !Array.isArray(saved) ? saved : {}
	},
	
	robloxExperimentsChanged() {
		if(!this.settingsDiv) { return }
		
		const populate = (experiments, defaultToUndefined) => {
			for(const [experiment, values] of Object.entries(experiments)) {
				let group = this.experiments[experiment]
				
				if(!group) {
					const details = html`<details class=group open><summary title=${experiment}>${experiment}</summary><div class=contents></div></details>`
					
					group = this.experiments[experiment] = {
						name: experiment,
						details: details,
						contents: details.$find(".contents"),
						entries: {}
					}
					
					const keys = Object.keys(this.experiments).sort()
					const next = this.experiments[keys[keys.indexOf(experiment) + 1]]
					
					if(next) {
						next.details.before(details)
					} else {
						this.settingsDiv.$find("#btr-settings-experiments").append(details)
					}
				}
				
				for(const [key, value] of Object.entries(values)) {
					let entry = group.entries[key]
					
					if(!entry) {
						const label = html`<div class=name title=${key}>${key}</div>`
						const resetButton = html`<span class=btr-setting-reset-button><span class=btr-cross></span></span>`
						const input = html`<input class=value type=text>`
						
						const update = initial => {
							resetButton.style.display = input.value ? "" : "none"
							
							let parsedValue = undefined
							let valid = true
							
							if(input.value) {
								try { JSON.parse(input.value) }
								catch(ex) { valid = false }
							}
							
							input.classList.toggle("invalid", !valid)
							
							if(initial) { return }
							
							injectScript.send("updateExperiment", experiment, key, input.value)
							
							const data = this.getSavedExperiments()
							
							if(input.value) {
								data[experiment] ??= {}
								data[experiment][key] = input.value
							} else {
								if(data[experiment]) {
									delete data[experiment][key]
									
									if(Object.keys(data[experiment]).length === 0) {
										delete data[experiment]
									}
								}
							}
							
							SETTINGS.set("general.experiments", JSON.stringify(data))
						}
						
						input.value = this.getSavedExperiments()[experiment]?.[key] || ""
						update(true)
						
						resetButton.$on("click", () => {
							input.value = ""
							update()
						})
						
						input.$on("keydown", ev => ev.keyCode === 13 && input.blur())
						input.$on("blur", () => update())
						
						label.append(resetButton)
						
						entry = group.entries[key] = {
							label: label,
							resetButton: resetButton,
							input: input,
							
							experiment: experiment,
							key: key
						}
						
						const keys = Object.keys(group.entries).sort()
						const next = group.entries[keys[keys.indexOf(key) + 1]]
						
						if(next) {
							next.label.before(label, input)
						} else {
							group.contents.append(label, input)
						}
					}
					
					entry.input.placeholder = JSON.stringify(defaultToUndefined ? undefined : value)
				}
			}
		}
		
		populate(this.getSavedExperiments(), true)
		populate(robloxExperiments)
	}
}

// Toolbar button: the background asks the page to open the settings window
chrome.runtime.onMessage.addListener((message, sender, respond) => {
	if(!message?.btrOpenSettings) { return }
	
	if(!SettingsModal.enabled) { respond(false); return }
	
	SettingsModal.openSafe()
	respond(true)
})
