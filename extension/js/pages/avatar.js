"use strict"

// Equipped items counter: a small icon in the page heading row, above the item list. Click it to see how many
// accessories and layered clothing items are worn, out of the limits the "Remove Accessory Limits"
// feature uses (10 each).

// Finders used by the counter and the inventory search. The editor's markup changes now and then, so these go by
// visible text instead of class names.

// The "Avatar Editor" page title
const findAvatarHeading = () => {
	for(const el of document.querySelectorAll("h1, h2")) {
		if(/^\s*avatar editor\s*$/i.test(el.textContent) && el.getBoundingClientRect().width) { return el }
	}
	
	return null
}

// The "Recent" tab at the top of the item list (not the "Recent" breadcrumb under it)
const findRecentTab = () => {
	const matches = []
	
	for(const el of document.querySelectorAll("a, button, li, span, div, [role=tab]")) {
		if(el.children.length > 2 || el.closest(".btr-avs-box, .btr-avs-panel, .btr-eq-panel")) { continue }
		if(!/^\s*recent\s*$/i.test(el.textContent)) { continue }
		
		const rect = el.getBoundingClientRect()
		if(!rect.width || rect.width > 320 || rect.height > 90) { continue }
		
		matches.push(el)
	}
	
	// keep the outermost element of each match (the tab itself, not the label inside it)
	const outer = matches.filter(el => !matches.some(other => other !== el && other.contains(el)))
	
	outer.sort((a, b) => {
		const ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect()
		return (ra.top - rb.top) || (ra.left - rb.left)
	})
	
	return outer[0] || null
}

const EquipCounter = {
	started: false,
	icon: null,
	panel: null,
	assets: null,
	loading: false,
	timers: [],
	cleanups: [],
	
	ACCESSORY_IDS: [8, 41, 42, 43, 44, 45, 46, 47, 57, 58],
	LAYERED_IDS: [64, 65, 66, 67, 68, 69, 70, 71, 72], // 41 (hair accessory) also counts here, same as the limit logic
	ACCESSORY_LIMIT: 10,
	LAYERED_LIMIT: 10,
	
	get enabled() {
		try { return !!SETTINGS.get("avatar.equipCounter") }
		catch(ex) { return false }
	},
	
	count() {
		const result = { accessories: 0, layered: 0, total: 0 }
		
		for(const asset of this.assets || []) {
			const typeId = Number(asset?.assetType?.id ?? asset?.assetTypeId)
			
			result.total++
			if(this.ACCESSORY_IDS.includes(typeId)) { result.accessories++ }
			if(this.LAYERED_IDS.includes(typeId) || typeId === 41) { result.layered++ }
		}
		
		return result
	},
	
	isDark() {
		for(const el of [document.body, document.documentElement]) {
			const match = el && getComputedStyle(el).backgroundColor.match(/[\d.]+/g)
			
			if(match && match.length >= 3 && !(match.length === 4 && Number(match[3]) === 0)) {
				const [r, g, b] = match.map(Number)
				return (0.299 * r + 0.587 * g + 0.114 * b) < 128
			}
		}
		
		return true
	},
	
	// The big avatar picture: the largest image/canvas near the "redraw avatar" line
	findAnchor() {
		const redraw = document.querySelector(".redraw-avatar")
		if(!redraw) { return null }
		
		let el = redraw.parentElement
		
		for(let depth = 0; el && depth < 5; depth++, el = el.parentElement) {
			let best = null
			let bestArea = 0
			
			for(const media of el.querySelectorAll("img, canvas, .thumbnail-2d-container, .thumbnail-holder")) {
				if(redraw.contains(media) || media.closest(".btr-eq-panel")) { continue }
				
				const rect = media.getBoundingClientRect()
				const area = rect.width * rect.height
				
				if(rect.width > 150 && rect.height > 150 && area > bestArea) {
					best = media
					bestArea = area
				}
			}
			
			if(best) { return best }
		}
		
		return redraw.parentElement
	},
	
	start() {
		if(this.started) { return }
		this.started = true
		
		const icon = document.createElement("button")
		icon.type = "button"
		icon.className = "btr-eq-icon"
		icon.title = "Equipped item counts"
		icon.style.display = "none"
		icon.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h10"/></svg><span class="btr-eq-dot"></span>`
		icon.addEventListener("click", () => this.togglePanel())
		document.body.append(icon)
		this.icon = icon
		
		const place = () => this.position()
		window.addEventListener("resize", place)
		window.addEventListener("scroll", place, true)
		this.cleanups.push(() => {
			window.removeEventListener("resize", place)
			window.removeEventListener("scroll", place, true)
		})
		
		// The page saves the avatar when items are clicked, so check again shortly after any click
		let debounce = null
		const onClick = ev => {
			if(ev.target.closest?.(".btr-eq-icon, .btr-eq-panel")) { return }
			clearTimeout(debounce)
			debounce = setTimeout(() => this.refresh(), 1500)
		}
		document.addEventListener("pointerup", onClick, true)
		this.cleanups.push(() => { document.removeEventListener("pointerup", onClick, true); clearTimeout(debounce) })
		
		const onOutside = ev => {
			if(this.panel && !ev.target.closest?.(".btr-eq-icon, .btr-eq-panel")) { this.closePanel() }
		}
		const onKey = ev => { if(ev.key === "Escape") { this.closePanel() } }
		document.addEventListener("pointerdown", onOutside, true)
		document.addEventListener("keydown", onKey, true)
		this.cleanups.push(() => {
			document.removeEventListener("pointerdown", onOutside, true)
			document.removeEventListener("keydown", onKey, true)
		})
		
		this.timers.push(setInterval(() => this.refresh(), 20 * 1000))
		this.timers.push(setInterval(place, 500))
		
		const onVisible = () => { if(document.visibilityState === "visible") { this.refresh() } }
		document.addEventListener("visibilitychange", onVisible)
		this.cleanups.push(() => document.removeEventListener("visibilitychange", onVisible))
		
		this.onSetting = () => { this.position(); this.render() }
		SETTINGS.onChange("avatar.equipCounter", this.onSetting)
		
		this.refresh()
	},
	
	stop() {
		if(!this.started) { return }
		this.started = false
		
		for(const timer of this.timers) { clearInterval(timer) }
		for(const cleanup of this.cleanups) { cleanup() }
		this.timers = []
		this.cleanups = []
		
		this.closePanel()
		this.icon?.remove()
		this.icon = null
		this.assets = null
	},
	
	async refresh() {
		if(!this.started || this.loading || !this.enabled) { return }
		if(document.visibilityState === "hidden") { return }
		
		this.loading = true
		
		try {
			const json = await RobloxApi.avatar.getCurrentAvatar()
			
			if(this.started && Array.isArray(json?.assets)) {
				this.assets = json.assets
			}
		} catch(ex) {
			// keep showing the last numbers
		} finally {
			this.loading = false
		}
		
		this.render()
		this.position()
	},
	
	render() {
		const icon = this.icon
		if(!icon) { return }
		
		const counts = this.count()
		const dot = icon.querySelector(".btr-eq-dot")
		const text = String(counts.accessories)
		
		if(dot.textContent !== text) { dot.textContent = text }
		dot.classList.toggle("full", counts.accessories >= this.ACCESSORY_LIMIT || counts.layered >= this.LAYERED_LIMIT)
		
		this.fillPanel()
	},
	
	position() {
		const icon = this.icon
		if(!icon) { return }
		
		const heading = this.enabled && this.assets ? findAvatarHeading() : null
		
		if(heading) {
			// Up in the heading row, above the start of the item list, so nothing sits on top of the avatar preview
			const headRect = heading.getBoundingClientRect()
			const tab = (AvatarSearch.box?.isConnected ? AvatarSearch.box : null) || findRecentTab()
			
			if(headRect.bottom < 70 || headRect.top > window.innerHeight - 40) {
				icon.style.display = "none"
				if(this.panel) { this.closePanel() }
				return
			}
			
			icon.style.display = ""
			icon.classList.toggle("btr-eq-dark", this.isDark())
			
			const left = tab ? tab.getBoundingClientRect().left : headRect.right + 18
			
			icon.style.left = `${Math.round(Math.max(8, Math.min(left, window.innerWidth - 46)))}px`
			icon.style.top = `${Math.round(headRect.top + headRect.height / 2 - 15)}px`
			
			this.positionPanel()
			return
		}
		
		// No heading found: fall back to the corner of the avatar picture
		const anchor = this.enabled && this.assets ? this.findAnchor() : null
		const rect = anchor?.getBoundingClientRect()
		
		// Hide when there is no avatar picture, or it is scrolled under the top bar
		if(!rect || !rect.width || rect.bottom < 90 || rect.top > window.innerHeight - 40) {
			icon.style.display = "none"
			if(this.panel) { this.closePanel() }
			return
		}
		
		icon.style.display = ""
		icon.classList.toggle("btr-eq-dark", this.isDark())
		// The picture element can be wider than the visible avatar card, so keep the icon inside the
		// card by using the width of the column the "Redraw" row sits in
		let right = rect.right
		const limit = document.querySelector(".redraw-avatar")?.getBoundingClientRect()
		if(limit && limit.right > rect.left + 100 && limit.right < right) { right = limit.right }
		
		icon.style.left = `${Math.round(right - 38)}px`
		icon.style.top = `${Math.round(Math.max(rect.top + 8, 52))}px`
		
		this.positionPanel()
	},
	
	togglePanel() {
		if(this.panel) { this.closePanel(); return }
		
		const panel = document.createElement("div")
		panel.className = "btr-eq-panel"
		panel.setAttribute("role", "dialog")
		panel.setAttribute("aria-label", "Equipped items")
		document.body.append(panel)
		this.panel = panel
		
		this.fillPanel()
		this.positionPanel()
		this.refresh() // always show fresh numbers when opened
	},
	
	closePanel() {
		this.panel?.remove()
		this.panel = null
	},
	
	positionPanel() {
		const panel = this.panel
		if(!panel || !this.icon) { return }
		
		const rect = this.icon.getBoundingClientRect()
		const width = panel.offsetWidth || 220
		
		// opens down and to the right of the icon, over the item list rather than the avatar preview
		panel.style.left = `${Math.max(8, Math.min(Math.round(rect.left), window.innerWidth - width - 8))}px`
		panel.style.top = `${Math.round(rect.bottom + 8)}px`
	},
	
	fillPanel() {
		const panel = this.panel
		if(!panel) { return }
		
		panel.classList.toggle("btr-eq-dark", this.isDark())
		
		const counts = this.count()
		
		const row = (label, value, limit) => {
			const full = value >= limit
			const wrap = document.createElement("div")
			wrap.className = "btr-eq-row"
			
			const top = document.createElement("div")
			top.className = "btr-eq-label"
			
			const name = document.createElement("span")
			name.textContent = label
			
			const number = document.createElement("b")
			number.textContent = full ? `${value} / ${limit} (full)` : `${value} / ${limit}`
			number.classList.toggle("full", full)
			
			top.append(name, number)
			
			const track = document.createElement("div")
			track.className = "btr-eq-track"
			
			const fill = document.createElement("div")
			fill.className = "btr-eq-fill"
			fill.classList.toggle("full", full)
			fill.style.width = `${Math.min(100, Math.round(value / limit * 100))}%`
			track.append(fill)
			
			wrap.append(top, track)
			return wrap
		}
		
		const title = document.createElement("div")
		title.className = "btr-eq-title"
		title.textContent = "Equipped items"
		
		const foot = document.createElement("div")
		foot.className = "btr-eq-foot"
		foot.textContent = this.assets ? `${counts.total} item${counts.total === 1 ? "" : "s"} worn in total` : "Loading…"
		
		panel.replaceChildren(
			title,
			row("Accessories", counts.accessories, this.ACCESSORY_LIMIT),
			row("Layered clothing", counts.layered, this.LAYERED_LIMIT),
			foot
		)
	}
}

// Search your whole inventory from the avatar editor. A search box sits left of the "Recent" tab, it looks through
// every wearable item you own, and clicking a result wears (or removes) it.

const AvatarSearch = {
	started: false,
	box: null,
	input: null,
	panel: null,
	query: "",
	items: null,
	loadPromise: null,
	loadError: null,
	lastFailure: "",
	done: false,
	worn: new Set(),
	busy: new Set(),
	changed: false,
	message: "",
	messageTimer: 0,
	renderTimer: 0,
	thumbs: new Map(),
	timers: [],
	cleanups: [],
	
	// the item kinds the avatar can wear
	TYPES: ["Hat", "HairAccessory", "FaceAccessory", "NeckAccessory", "ShoulderAccessory", "FrontAccessory", "BackAccessory", "WaistAccessory",
		"TShirtAccessory", "ShirtAccessory", "PantsAccessory", "JacketAccessory", "SweaterAccessory", "ShortsAccessory", "LeftShoeAccessory", "RightShoeAccessory", "DressSkirtAccessory",
		"Shirt", "Pants", "TShirt", "Face", "Head"],
	MAX_RESULTS: 48,
	
	get enabled() {
		try { return !!SETTINGS.get("avatar.inventorySearch") }
		catch(ex) { return false }
	},
	
	typeLabel(type) {
		return type.replace(/Accessory$/, "").replace(/([a-z])([A-Z])/g, "$1 $2").replace(/^T Shirt/, "T-Shirt")
	},
	
	start() {
		if(this.started) { return }
		this.started = true
		
		this.timers.push(setInterval(() => this.ensureBox(), 600))
		this.ensureBox()
		
		const onOutside = ev => {
			if(this.panel && !ev.target.closest?.(".btr-avs-box, .btr-avs-panel")) { this.close() }
		}
		const onKey = ev => {
			if(ev.key === "Escape" && this.panel) { this.close() }
		}
		const place = () => this.positionPanel()
		
		document.addEventListener("pointerdown", onOutside, true)
		document.addEventListener("keydown", onKey, true)
		window.addEventListener("resize", place)
		window.addEventListener("scroll", place, true)
		
		this.cleanups.push(() => {
			document.removeEventListener("pointerdown", onOutside, true)
			document.removeEventListener("keydown", onKey, true)
			window.removeEventListener("resize", place)
			window.removeEventListener("scroll", place, true)
		})
		
		this.onSetting = () => {
			if(!this.enabled) { this.removeUi() }
			else { this.ensureBox() }
		}
		SETTINGS.onChange("avatar.inventorySearch", this.onSetting)
	},
	
	stop() {
		if(!this.started) { return }
		this.started = false
		
		for(const timer of this.timers) { clearInterval(timer) }
		for(const cleanup of this.cleanups) { cleanup() }
		this.timers = []
		this.cleanups = []
		
		this.removeUi()
		this.items = null
		this.loadPromise = null
		this.done = false
		this.changed = false
	},
	
	removeUi() {
		this.close(false)
		this.box?.remove()
		this.box = null
		this.input = null
	},
	
	ensureBox() {
		if(!this.started) { return }
		
		if(!this.enabled) {
			if(this.box) { this.removeUi() }
			return
		}
		
		if(this.box?.isConnected) { return }
		
		const tab = findRecentTab()
		if(!tab) { return }
		
		const box = document.createElement(tab.tagName === "LI" ? "li" : "div")
		box.className = "btr-avs-box"
		box.innerHTML = `<input type="text" class="btr-avs-input" placeholder="Search all items" autocomplete="off" spellcheck="false" aria-label="Search all your items"><button type="button" class="btr-avs-clear" title="Clear" aria-label="Clear search">&times;</button>`
		
		const input = box.querySelector("input")
		const clear = box.querySelector("button")
		
		input.value = this.query
		clear.hidden = !this.query
		
		input.addEventListener("focus", () => {
			this.load()
			if(this.query.trim()) { this.open() }
		})
		input.addEventListener("input", () => {
			this.query = input.value
			clear.hidden = !this.query
			
			if(this.query.trim()) {
				this.load()
				this.open()
				this.scheduleRender()
			} else {
				this.close()
			}
		})
		clear.addEventListener("click", () => {
			input.value = ""
			this.query = ""
			clear.hidden = true
			this.close()
			input.focus()
		})
		
		tab.before(box)
		this.box = box
		this.input = input
	},
	
	isDark() {
		return EquipCounter.isDark()
	},
	
	open() {
		if(this.panel || !this.box) { return }
		
		const panel = document.createElement("div")
		panel.className = "btr-avs-panel"
		panel.setAttribute("role", "dialog")
		panel.setAttribute("aria-label", "Inventory search results")
		document.body.append(panel)
		this.panel = panel
		
		this.refreshWorn()
		this.positionPanel()
		this.render()
	},
	
	// Closing also reloads the editor if something was changed, so the editor's own lists match what you now wear
	close(reload = true) {
		const wasOpen = !!this.panel
		
		this.panel?.remove()
		this.panel = null
		clearTimeout(this.messageTimer)
		this.message = ""
		
		if(reload && wasOpen && this.changed) {
			this.changed = false
			setTimeout(() => location.reload(), 150)
		}
	},
	
	positionPanel() {
		const panel = this.panel
		if(!panel || !this.box) { return }
		
		const rect = this.box.getBoundingClientRect()
		
		if(rect.bottom < 60 || rect.top > window.innerHeight - 60) {
			panel.style.display = "none"
			return
		}
		
		panel.style.display = ""
		panel.classList.toggle("btr-avs-dark", this.isDark())
		
		const width = Math.max(340, Math.min(720, window.innerWidth - 24))
		const left = Math.max(12, Math.min(rect.left, window.innerWidth - width - 12))
		const top = Math.round(rect.bottom + 6)
		
		panel.style.width = `${width}px`
		panel.style.left = `${Math.round(left)}px`
		panel.style.top = `${top}px`
		panel.style.maxHeight = `${Math.max(220, window.innerHeight - top - 16)}px`
	},
	
	scheduleRender() {
		clearTimeout(this.renderTimer)
		this.renderTimer = setTimeout(() => this.render(), 120)
	},
	
	async refreshWorn() {
		try {
			const json = await RobloxApi.avatar.getCurrentAvatar()
			
			if(Array.isArray(json?.assets)) {
				this.worn = new Set(json.assets.map(x => Number(x.id)))
				this.render()
			}
		} catch(ex) {}
	},
	
	async fetchPage(userId, type, cursor) {
		for(let attempt = 0; attempt < 5; attempt++) {
			let json
			
			try {
				json = await RobloxApi.inventory.getUserInventory(userId, { assetTypes: type, limit: 100, sortOrder: "Desc", cursor })
			} catch(ex) {
				json = null
			}
			
			if(Array.isArray(json?.data)) { return json }
			
			const message = String(json?.errors?.[0]?.message || "")
			this.lastFailure = message || "no answer from Roblox"
			
			if(/too many|rate|throttl/i.test(message)) {
				await new Promise(resolve => setTimeout(resolve, 1500 * (attempt + 1)))
				continue
			}
			
			return null // this kind could not be listed, move on
		}
		
		return null
	},
	
	load() {
		if(this.loadPromise) { return this.loadPromise }
		
		this.loadPromise = (async () => {
			const userId = await resolveLoggedInUserId()
			if(!userId) { throw new Error("not signed in") }
			
			const items = this.items = []
			const seen = new Set()
			
			for(const type of this.TYPES) {
				let cursor = ""
				
				do {
					if(!this.started) { return }
					
					const json = await this.fetchPage(userId, type, cursor)
					if(!json) { break }
					
					for(const entry of json.data) {
						const id = Number(entry.assetId)
						
						if(id && !seen.has(id)) {
							seen.add(id)
							
							const name = String(entry.assetName ?? entry.name ?? id)
							items.push({ id, name, lower: name.toLowerCase(), type })
						}
					}
					
					cursor = json.nextPageCursor || ""
					this.scheduleRender()
					await new Promise(resolve => setTimeout(resolve, 120))
				} while(cursor)
			}
			
			this.done = true
		})().catch(ex => {
			this.loadError = ex
			this.loadPromise = null
		}).finally(() => this.render())
		
		return this.loadPromise
	},
	
	say(text) {
		this.message = text
		clearTimeout(this.messageTimer)
		this.messageTimer = setTimeout(() => { this.message = ""; this.render() }, 5000)
		this.render()
	},
	
	render() {
		const panel = this.panel
		if(!panel) { return }
		
		panel.classList.toggle("btr-avs-dark", this.isDark())
		
		const terms = this.query.trim().toLowerCase().split(/\s+/).filter(Boolean)
		const items = this.items || []
		const matches = terms.length ? items.filter(item => terms.every(term => item.lower.includes(term))) : []
		const shown = matches.slice(0, this.MAX_RESULTS)
		
		const status = document.createElement("div")
		status.className = "btr-avs-status"
		
		if(this.message) {
			status.textContent = this.message
			status.classList.add("btr-avs-note")
		} else if(this.loadError) {
			status.textContent = "Couldn't load your items. Check that you're signed in and try again."
		} else if(!this.done) {
			status.textContent = `Loading your items… ${items.length.toLocaleString()} so far`
		} else if(!matches.length) {
			status.textContent = `No items match "${this.query.trim()}" (${items.length.toLocaleString()} items searched)`
			if(!items.length) { status.textContent += `. Roblox would not list your items${this.lastFailure ? ": " + this.lastFailure : ""}. Reload the page and try again.` }
		} else {
			status.textContent = matches.length > shown.length
				? `Showing ${shown.length} of ${matches.length.toLocaleString()} matches, keep typing to narrow it down`
				: `${matches.length.toLocaleString()} match${matches.length === 1 ? "" : "es"}`
		}
		
		const grid = document.createElement("div")
		grid.className = "btr-avs-grid"
		
		for(const item of shown) {
			const card = document.createElement("button")
			card.type = "button"
			card.className = "btr-avs-card"
			card.dataset.assetId = item.id
			card.title = `${item.name} (${this.typeLabel(item.type)})`
			
			const worn = this.worn.has(item.id)
			card.classList.toggle("worn", worn)
			card.classList.toggle("busy", this.busy.has(item.id))
			
			const thumb = document.createElement("div")
			thumb.className = "btr-avs-thumb"
			
			const url = this.thumbs.get(item.id)
			if(url) {
				const img = document.createElement("img")
				img.src = url
				img.alt = ""
				thumb.append(img)
			}
			
			const badge = document.createElement("span")
			badge.className = "btr-avs-badge"
			badge.textContent = worn ? "Wearing" : ""
			thumb.append(badge)
			
			const name = document.createElement("div")
			name.className = "btr-avs-name"
			name.textContent = item.name
			
			const type = document.createElement("div")
			type.className = "btr-avs-type"
			type.textContent = this.typeLabel(item.type)
			
			card.append(thumb, name, type)
			card.addEventListener("click", () => this.toggle(item))
			grid.append(card)
		}
		
		const hint = document.createElement("div")
		hint.className = "btr-avs-hint"
		hint.textContent = "Click an item to wear it, click again to take it off. The editor reloads when you close this."
		
		panel.replaceChildren(status, grid, hint)
		this.loadThumbs(shown)
		this.positionPanel()
	},
	
	async loadThumbs(shown) {
		const missing = shown.filter(item => !this.thumbs.has(item.id)).map(item => item.id)
		if(!missing.length) { return }
		
		for(const id of missing) { this.thumbs.set(id, "") } // don't ask twice
		
		try {
			const json = await RobloxApi.thumbnails.getAssetThumbnails.batch(missing, "150x150")
			let any = false
			
			for(const entry of json?.data || []) {
				if(entry.imageUrl) {
					this.thumbs.set(Number(entry.targetId), entry.imageUrl)
					any = true
				}
			}
			
			if(any) { this.render() }
		} catch(ex) {}
	},
	
	async toggle(item) {
		if(this.busy.has(item.id)) { return }
		
		this.busy.add(item.id)
		this.render()
		
		const wasWorn = this.worn.has(item.id)
		
		try {
			const json = wasWorn ? await RobloxApi.avatar.removeAsset(item.id) : await RobloxApi.avatar.wearAsset(item.id)
			
			if(json?.errors?.length) {
				throw new Error(json.errors[0].message || "Roblox refused the change")
			}
			
			await this.refreshWorn()
			
			if(this.worn.has(item.id) === wasWorn) {
				this.say(wasWorn ? `Couldn't take off ${item.name}.` : `Couldn't wear ${item.name}. Your avatar may be at its item limit.`)
			} else {
				this.changed = true
				injectScript.send("avsRefreshThumbnail")
				EquipCounter.refresh()
				this.say(wasWorn ? `Took off ${item.name}.` : `Now wearing ${item.name}.`)
			}
		} catch(ex) {
			this.say(`Couldn't update your avatar: ${ex.message || ex}`)
		} finally {
			this.busy.delete(item.id)
			this.render()
		}
	}
}

// Item history, missing-item finder and accessory adjuster for the avatar editor
const AvatarTools = {
	KEY: "btrAvatarHistory",
	started: false,
	button: null,
	panel: null,
	tab: "history",
	userId: null,
	data: null,
	current: null,
	rules: null,
	status: "",
	scanning: false,
	timers: [],
	cleanups: [],
	adjustTimer: 0,
	saving: false,
	previewUrl: "",
	previewToken: 0,
	previewImg: null,
	previewNote: null,
	statusEl: null,
	switched2d: false,
	MAX_SNAPS: 40,
	
	REFINE_TYPES: [8, 41, 42, 43, 44, 45, 46, 47, 57, 58],
	DEFAULT_BOUNDS: { position: [-2, 2], rotation: [-180, 180], scale: [0.25, 2] },
	
	get historyOn() { try { return !!SETTINGS.get("avatar.itemHistory") } catch(ex) { return false } },
	get adjustOn() { try { return !!SETTINGS.get("avatar.adjustAccessories") } catch(ex) { return false } },
	get enabled() { return this.historyOn || this.adjustOn },
	
	readAll() { return new Promise(resolve => STORAGE.get([this.KEY], d => resolve(d?.[this.KEY] || {}))) },
	writeAll(all) { return new Promise(resolve => STORAGE.set({ [this.KEY]: all }, resolve)) },
	
	async save() {
		if(!this.data || !this.userId) { return }
		const all = await this.readAll()
		all[this.userId] = this.data
		await this.writeAll(all)
	},
	
	async init() {
		if(this.data) { return }
		this.userId = await resolveLoggedInUserId()
		if(!this.userId) { throw new Error("not signed in") }
		const all = await this.readAll()
		this.data = all[this.userId] || { snaps: [], names: {}, missing: {} }
		this.data.snaps ||= []
		this.data.names ||= {}
		this.data.missing ||= {}
	},
	
	async isOwned(id) {
		try {
			const res = await RobloxApi.inventory.isOwned(this.userId, id)
			return res === true ? true : res === false ? false : null
		} catch(ex) { return null }
	},
	
	nameOf(id) { return this.data?.names[id]?.name || `Item ${id}` },
	
	async learnName(id) {
		if(this.data.names[id]) { return }
		try {
			const d = await RobloxApi.economy.getAssetDetails(id)
			if(d?.Name) { this.data.names[id] = { name: d.Name, type: d.AssetTypeId } }
		} catch(ex) {}
	},
	
	// Record what you wear now, compare against the last record, and note what disappeared
	async snapshot() {
		await this.init()
		const avatar = await RobloxApi.avatar.getCurrentAvatar()
		if(!avatar?.assets) { throw new Error("no avatar data") }
		this.current = avatar
		
		const items = avatar.assets.map(a => ({ id: a.id, name: a.name, type: a.assetType?.name || "" }))
		for(const it of items) { this.data.names[it.id] = { name: it.name, type: it.type } }
		
		const last = this.data.snaps[this.data.snaps.length - 1]
		const ids = items.map(x => x.id).sort((a, b) => a - b).join(",")
		
		if(last && last.ids === ids) { await this.save(); return false }
		
		if(last) {
			const nowSet = new Set(items.map(x => x.id))
			for(const oldId of last.ids.split(",").filter(Boolean).map(Number)) {
				if(!nowSet.has(oldId)) {
					const owned = await this.isOwned(oldId)
					if(owned === false) { this.markMissing(oldId, "dropped off your avatar") }
				}
			}
		}
		
		this.data.snaps.push({ t: Date.now(), ids, items })
		if(this.data.snaps.length > this.MAX_SNAPS) { this.data.snaps.splice(0, this.data.snaps.length - this.MAX_SNAPS) }
		await this.save()
		return true
	},
	
	markMissing(id, why, outfit) {
		const m = this.data.missing[id] ||= { firstSeen: Date.now(), outfits: [] }
		m.why = why
		if(outfit && !m.outfits.includes(outfit)) { m.outfits.push(outfit) }
	},
	
	// Called when an outfit was worn; it names the items that could not be put on
	async onOutfitWorn({ outfitId, invalid }) {
		if(!this.historyOn) { return }
		try {
			await this.init()
			const details = await RobloxApi.avatar.getOutfitDetails(outfitId)
			const outfitName = details?.name || `Outfit ${outfitId}`
			const ids = new Set((invalid || []).map(x => +(x?.id ?? x)).filter(Boolean))
			
			for(const a of details?.assets || []) {
				if(a.id && a.name) { this.data.names[a.id] = { name: a.name, type: a.assetType?.name || "" } }
				if(!ids.has(a.id) && ids.size === 0) {
					// the page gave no list, so check what you still own
					if(await this.isOwned(a.id) === false) { ids.add(a.id) }
				}
			}
			
			if(!ids.size) { return }
			
			const names = []
			for(const id of ids) {
				await this.learnName(id)
				this.markMissing(id, "not in your inventory anymore", outfitName)
				names.push(this.nameOf(id))
			}
			await this.save()
			this.toast(`${outfitName}: missing ${names.join(", ")}`)
			this.render()
		} catch(ex) { console.warn("[BTRoblox²] outfit check failed", ex) }
	},
	
	async scanOutfits() {
		if(this.scanning) { return }
		this.scanning = true
		try {
			await this.init()
			// Roblox pages this list with a token now, and rejects some parameter combinations, so try a few
			const base = `https://avatar.roblox.com/v2/avatar/users/${this.userId}/outfits`
			const tries = [
				{ itemsPerPage: 25, isEditable: true },
				{ itemsPerPage: 25 },
				{},
				{ outfitType: "Avatar", itemsPerPage: 25, isEditable: true },
				{ page: 1, itemsPerPage: 25 }
			]
			let outfits = []
			let lastError = ""
			
			for(const params of tries) {
				if(outfits.length) { break }
				let token = ""
				
				for(let page = 1; page <= 12; page++) {
					const query = new URLSearchParams({ ...params, ...(token ? { paginationToken: token } : {}), ...("page" in params ? { page } : {}) })
					let json
					
					try {
						const res = await xsrfFetch(`${base}?${query}`, { credentials: "include" })
						if(!res.ok) {
							let detail = ""
							try { detail = (await res.json())?.errors?.[0]?.message || "" } catch(ex) {}
							lastError = `HTTP ${res.status}${detail ? ": " + detail : ""}`
							break
						}
						json = await res.json()
					} catch(ex) { lastError = String(ex?.message || ex); break }
					
					const rows = (json?.data || json?.outfits || []).filter(o => o?.id)
					outfits.push(...rows)
					
					token = json?.paginationToken || ""
					if(token) { continue }
					if("page" in params && rows.length >= 25) { continue }
					break
				}
			}
			
			outfits = [...new Map(outfits.map(o => [o.id, o])).values()]
			
			if(!outfits.length) {
				this.status = lastError ? `Couldn't load your outfits (${lastError}). Try again in a minute.` : "Roblox returned no saved outfits for your account."
				this.scanning = false
				this.render()
				return
			}
			
			const cap = Math.min(outfits.length, 60)
			let found = 0
			const checked = new Map()
			
			for(let i = 0; i < cap; i++) {
				this.status = `Checking outfit ${i + 1} of ${cap}…`
				this.render()
				
				const o = outfits[i]
				let d
				try { d = await RobloxApi.avatar.getOutfitDetails(o.id) } catch(ex) { continue }
				
				for(const a of d?.assets || []) {
					if(a.name) { this.data.names[a.id] = { name: a.name, type: a.assetType?.name || "" } }
					
					if(!checked.has(a.id)) {
						checked.set(a.id, await this.isOwned(a.id))
						await new Promise(r => setTimeout(r, 120))
					}
					
					if(checked.get(a.id) === false) {
						this.markMissing(a.id, "not in your inventory anymore", d.name || o.name)
						found++
					}
				}
			}
			
			this.status = found ? `Scan done: ${found} missing item(s) found.` : `Scan done: all items in your ${cap} outfit(s) are still yours.`
			await this.save()
		} catch(ex) {
			this.status = "Scan failed. Try again in a minute."
		}
		this.scanning = false
		this.render()
	},
	
	toast(text) {
		const t = document.createElement("div")
		t.className = "btr-rf-toast btr-avt-toast"
		t.textContent = text
		document.body.append(t)
		setTimeout(() => t.remove(), 9000)
	},
	
	isDark() { return EquipCounter.isDark() },
	
	start() {
		if(this.started) { return }
		this.started = true
		
		this.timers.push(setInterval(() => this.place(), 500))
		
		const onOutside = ev => {
			if(this.panel && ev.isTrusted && !ev.target.closest?.(".btr-avt-panel, .btr-avt-button")) { this.closePanel() }
		}
		const onKey = ev => { if(ev.key === "Escape" && this.panel) { this.closePanel() } }
		document.addEventListener("pointerdown", onOutside, true)
		document.addEventListener("keydown", onKey, true)
		this.cleanups.push(() => {
			document.removeEventListener("pointerdown", onOutside, true)
			document.removeEventListener("keydown", onKey, true)
		})
		
		injectScript.listen("avhOutfitWorn", data => this.onOutfitWorn(data))
		
		this.onSetting = () => { if(!this.enabled) { this.removeUi() } }
		SETTINGS.onChange("avatar.itemHistory", this.onSetting)
		SETTINGS.onChange("avatar.adjustAccessories", this.onSetting)
		
		if(this.historyOn) { this.snapshot().then(() => this.render()).catch(() => {}) }
	},
	
	stop() {
		if(!this.started) { return }
		this.started = false
		for(const t of this.timers) { clearInterval(t) }
		for(const c of this.cleanups) { c() }
		this.timers = []
		this.cleanups = []
		this.removeUi()
		this.data = null
	},
	
	removeUi() {
		this.closePanel()
		this.button?.remove()
		this.button = null
	},
	
	place() {
		if(!this.started) { return }
		if(!this.enabled) { if(this.button) { this.removeUi() } return }
		
		const heading = findAvatarHeading()
		const counter = EquipCounter.icon
		
		if(!heading) { this.button && (this.button.style.display = "none"); return }
		
		if(!this.button) {
			const b = document.createElement("button")
			b.type = "button"
			b.className = "btr-avt-button"
			b.title = "Item history, missing items and accessory adjuster"
			b.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 7v5l3 2"/><circle cx="12" cy="12" r="8"/></svg><span class="btr-avt-dot" hidden>!</span>`
			b.addEventListener("click", () => this.togglePanel())
			document.body.append(b)
			this.button = b
		}
		
		const hr = heading.getBoundingClientRect()
		
		if(hr.bottom < 70 || hr.top > window.innerHeight - 40) {
			this.button.style.display = "none"
			if(this.panel) { this.closePanel() }
			return
		}
		
		this.button.style.display = ""
		this.button.classList.toggle("btr-avt-dark", this.isDark())
		
		let left
		if(counter && counter.style.display !== "none") { left = counter.getBoundingClientRect().right + 6 }
		else {
			const tab = (AvatarSearch.box?.isConnected ? AvatarSearch.box : null) || findRecentTab()
			left = tab ? tab.getBoundingClientRect().left : hr.right + 18
		}
		
		this.button.style.left = `${Math.round(Math.max(8, Math.min(left, window.innerWidth - 46)))}px`
		this.button.style.top = `${Math.round(hr.top + hr.height / 2 - 15)}px`
		
		const dot = this.button.querySelector(".btr-avt-dot")
		const n = Object.keys(this.data?.missing || {}).length
		dot.hidden = !n
		dot.textContent = n > 9 ? "9+" : String(n)
		
		this.positionPanel()
	},
	
	positionPanel() {
		const p = this.panel
		if(!p || !this.button) { return }
		const r = this.button.getBoundingClientRect()
		p.classList.toggle("btr-avt-dark", this.isDark())
		p.style.top = `${Math.round(r.bottom + 8)}px`
		p.style.left = `${Math.round(Math.max(8, Math.min(r.left, window.innerWidth - p.offsetWidth - 8)))}px`
		p.style.maxHeight = `${Math.max(240, window.innerHeight - r.bottom - 24)}px`
	},
	
	async togglePanel() {
		if(this.panel) { this.closePanel(); return }
		const p = document.createElement("div")
		p.className = "btr-avt-panel"
		p.setAttribute("role", "dialog")
		document.body.append(p)
		this.panel = p
		this.tab = this.historyOn ? this.tab : "adjust"
		if(this.tab === "adjust" && !this.adjustOn) { this.tab = "history" }
		this.render()
		this.positionPanel()
		
		try {
			await this.init()
			if(this.historyOn) { await this.snapshot() } else { this.current = await RobloxApi.avatar.getCurrentAvatar() }
			if(this.adjustOn && !this.rules) { this.rules = await RobloxApi.avatar.getAvatarRules().catch(() => null) }
		} catch(ex) { this.status = "Could not load your avatar data." }
		this.render()
	},
	
	closePanel() {
		this.panel?.remove()
		this.panel = null
		this.stopViewer()
	},
	
	el(tag, cls, text) {
		const e = document.createElement(tag)
		if(cls) { e.className = cls }
		if(text != null) { e.textContent = text }
		return e
	},
	
	render() {
		const p = this.panel
		if(!p) { return }
		p.textContent = ""
		
		const tabs = this.el("div", "btr-avt-tabs")
		const mk = (id, label) => {
			const b = this.el("button", "btr-avt-tab" + (this.tab === id ? " active" : ""), label)
			b.type = "button"
			b.addEventListener("click", () => {
				this.tab = id
				this.status = ""
				if(id !== "adjust") { this.stopViewer() }
				this.render()
			})
			tabs.append(b)
		}
		if(this.historyOn) { mk("history", "History") }
		if(this.adjustOn) { mk("adjust", "Adjust") }
		p.append(tabs)
		
		if(this.tab === "adjust" && this.adjustOn) { this.renderAdjust(p) }
		else { this.renderHistory(p) }
		
		this.positionPanel()
	},
	
	link(id, text) {
		const a = this.el("a", "btr-avt-link", text)
		a.href = `/catalog/${id}`
		a.target = "_blank"
		a.rel = "noopener"
		return a
	},
	
	renderHistory(p) {
		const data = this.data
		if(!data) { p.append(this.el("div", "btr-avt-note", "Loading…")); return }
		
		const missing = Object.entries(data.missing)
		p.append(this.el("div", "btr-avt-head", `Missing items (${missing.length})`))
		
		if(!missing.length) {
			p.append(this.el("div", "btr-avt-note", "Nothing missing so far. When an outfit or your avatar loses an item you no longer own, it is listed here by name."))
		}
		
		for(const [id, m] of missing.sort((a, b) => b[1].firstSeen - a[1].firstSeen)) {
			const row = this.el("div", "btr-avt-row")
			row.append(this.link(id, this.nameOf(id)))
			const sub = this.el("div", "btr-avt-sub", `${m.why || "missing"}${m.outfits?.length ? " · in: " + m.outfits.join(", ") : ""} · ${new Date(m.firstSeen).toLocaleDateString()}`)
			row.append(sub)
			const x = this.el("button", "btr-avt-x", "×")
			x.type = "button"
			x.title = "Dismiss"
			x.addEventListener("click", () => { delete data.missing[id]; this.save(); this.render() })
			row.append(x)
			p.append(row)
		}
		
		const actions = this.el("div", "btr-avt-actions")
		const scan = this.el("button", "btr-avt-btn", this.scanning ? "Scanning…" : "Scan my outfits")
		scan.type = "button"
		scan.disabled = this.scanning
		scan.addEventListener("click", () => this.scanOutfits())
		actions.append(scan)
		p.append(actions)
		if(this.status) { p.append(this.el("div", "btr-avt-note", this.status)) }
		
		p.append(this.el("div", "btr-avt-head", "Avatar history"))
		const snaps = data.snaps.slice().reverse()
		
		if(!snaps.length) { p.append(this.el("div", "btr-avt-note", "History starts the first time this page loads with the feature on.")) }
		
		snaps.forEach((snap, i) => {
			const older = snaps[i + 1]
			const row = this.el("div", "btr-avt-snap")
			row.append(this.el("div", "btr-avt-sub", new Date(snap.t).toLocaleString() + ` · ${snap.items.length} items`))
			
			if(older) {
				const was = new Set(older.items.map(x => x.id)), now = new Set(snap.items.map(x => x.id))
				const added = snap.items.filter(x => !was.has(x.id))
				const gone = older.items.filter(x => !now.has(x.id))
				
				for(const it of added) {
					const d = this.el("div", "btr-avt-add"); d.append("+ ", this.link(it.id, it.name)); row.append(d)
				}
				for(const it of gone) {
					const d = this.el("div", "btr-avt-gone"); d.append("− ", this.link(it.id, it.name))
					if(data.missing[it.id]) { d.append(this.el("span", "btr-avt-tag", " no longer owned")) }
					row.append(d)
				}
				if(!added.length && !gone.length) { row.append(this.el("div", "btr-avt-sub", "Only adjustments changed")) }
			} else {
				row.append(this.el("div", "btr-avt-sub", snap.items.map(x => x.name).join(", ")))
			}
			p.append(row)
		})
	},
	
	bounds(typeId, cat, axis) {
		try {
			const r = this.rules
			const t = r.wearableAssetTypes.find(x => x.id === typeId)?.name.replace(/\s/, "")
			const lo = r.accessoryRefinementLowerBounds[t][cat][axis.toLowerCase()]
			const hi = r.accessoryRefinementUpperBounds[t][cat][axis.toLowerCase()]
			if(typeof lo === "number" && typeof hi === "number") { return [lo, hi] }
		} catch(ex) {}
		return this.DEFAULT_BOUNDS[cat]
	},
	
	renderAdjust(p) {
		const cur = this.current
		if(!cur) { p.append(this.el("div", "btr-avt-note", "Loading…")); return }
		
		const items = cur.assets.filter(a => this.REFINE_TYPES.includes(a.assetType?.id))
		p.append(this.el("div", "btr-avt-head", "Adjust worn accessories"))
		
		// Shown at the top so you can see right away whether Roblox accepted a change
		this.statusEl = this.el("div", "btr-avt-note btr-avt-status", this.status || "")
		p.append(this.statusEl)
		
		// Our own 3D view of your avatar: it moves the moment you touch a control and never spins by itself. Drag to turn it, scroll to zoom.
		const host = this.el("div", "btr-avt-viewer")
		this.viewerNote = this.el("div", "btr-avt-viewer-note", "Loading 3D view…")
		host.append(this.viewerNote)
		p.append(host)
		this.startViewer(host)
		
		p.append(this.el("div", "btr-avt-note", "Drag the 3D view to turn it. Sliders (or the number boxes) move, rotate and scale what you are wearing. Everything saves to your avatar automatically."))
		
		if(!items.length) { p.append(this.el("div", "btr-avt-note", "You are not wearing any adjustable accessories.")) }
		
		for(const a of items) {
			if(a.btrOriginal === undefined) { a.btrOriginal = a.meta ? JSON.parse(JSON.stringify(a.meta)) : null }
			
			if(a.btrNoMeta) {
				const skipped = this.el("div", "btr-avt-item")
				skipped.append(this.el("div", "btr-avt-name", a.name), this.el("div", "btr-avt-note", "Roblox does not allow adjusting this item."))
				p.append(skipped)
				continue
			}
			
			const meta = a.meta ||= { version: 1 }
			meta.position ||= { X: 0, Y: 0, Z: 0 }
			meta.rotation ||= { X: 0, Y: 0, Z: 0 }
			meta.scale ||= { X: 1, Y: 1, Z: 1 }
			
			const box = this.el("div", "btr-avt-item")
			box.append(this.el("div", "btr-avt-name", a.name))
			
			const slider = (cat, axis, step) => {
				const [lo, hi] = this.bounds(a.assetType.id, cat, axis)
				const line = this.el("label", "btr-avt-slider")
				line.append(this.el("span", "", cat === "scale" ? "Scale" : `${cat[0].toUpperCase()}${cat.slice(1, 3)} ${axis}`))
				const inp = document.createElement("input")
				inp.type = "range"; inp.min = lo; inp.max = hi; inp.step = step
				inp.value = meta[cat][axis]
				const val = document.createElement("input")
				val.type = "number"; val.className = "btr-avt-num"; val.step = step; val.min = lo; val.max = hi
				val.value = String(+(+inp.value).toFixed(2))
				
				const set = v => {
					v = Math.min(hi, Math.max(lo, v))
					if(cat === "scale") { meta.scale.X = meta.scale.Y = meta.scale.Z = v } else { meta[cat][axis] = v }
					this.queueSave()
				}
				
				inp.addEventListener("input", () => { set(+inp.value); val.value = String(+(+inp.value).toFixed(2)) })
				val.addEventListener("input", () => {
					if(val.value === "" || Number.isNaN(+val.value)) { return }
					set(+val.value)
					inp.value = String(Math.min(hi, Math.max(lo, +val.value)))
				})
				line.append(inp, val)
				box.append(line)
			}
			
			for(const ax of ["X", "Y", "Z"]) { slider("position", ax, 0.01) }
			for(const ax of ["X", "Y", "Z"]) { slider("rotation", ax, 1) }
			slider("scale", "X", 0.01)
			
			const reset = this.el("button", "btr-avt-btn", "Reset this item")
			reset.type = "button"
			reset.addEventListener("click", () => {
				meta.position = { X: 0, Y: 0, Z: 0 }
				meta.rotation = { X: 0, Y: 0, Z: 0 }
				meta.scale = { X: 1, Y: 1, Z: 1 }
				this.queueSave()
				this.render()
			})
			box.append(reset)
			p.append(box)
		}
		
	},
	
	setStatus(text) {
		this.status = text
		if(this.statusEl?.isConnected) { this.statusEl.textContent = text }
	},
	
	async refreshPreview(expectChange) {
		const token = ++this.previewToken
		const old = this.previewUrl
		try { await this.init() } catch(ex) { return }
		if(this.previewNote?.isConnected && this.previewUrl) { this.previewNote.textContent = "Updating picture..." }
		
		for(let i = 0; i < 14; i++) {
			if(token !== this.previewToken || !this.panel) { return }
			
			try {
				const res = await fetch(`https://thumbnails.roblox.com/v1/users/avatar?userIds=${this.userId}&size=420x420&format=Png&isCircular=false&_=${Date.now()}`, { credentials: "include", cache: "no-store" })
				const d = (await res.json())?.data?.[0]
				
				if(d?.state === "Completed" && d.imageUrl && (!expectChange || d.imageUrl !== old || i >= 9)) {
					this.previewUrl = d.imageUrl
					if(this.previewImg?.isConnected) { this.previewImg.src = d.imageUrl; this.previewImg.style.display = "" }
					if(this.previewNote?.isConnected) { this.previewNote.textContent = "" }
					return
				}
			} catch(ex) {}
			
			await new Promise(r => setTimeout(r, 1200))
		}
		
		if(this.previewNote?.isConnected && this.previewUrl) { this.previewNote.textContent = "The picture is taking a while to update." }
	},
	
	// ---- live 3D view ----
	
	async startViewer(host) {
		try {
			if(this.viewer) {
				host.append(this.viewer.container)
				this.viewerNote.remove()
				this.syncViewer()
				return
			}
			
			await loadOptionalFeature("previewer")
			if(!this.panel || this.tab !== "adjust") { return }
			
			const pv = new AvatarPreviewer({ defaultAnimationsDisabled: true })
			pv.container.className += " btr-avt-viewer-box"
			this.viewer = pv
			host.append(pv.container)
			this.viewerNote?.remove()
			
			// Load what you are wearing right now, straight from the data we already hold
			if(typeof outfitCache !== "undefined") { delete outfitCache.default }
			pv.setEnabled(true)
			
			this.viewerTimer = setInterval(() => this.syncViewer(), 250)
		} catch(ex) {
			console.warn("[BTRoblox²] 3D view failed", ex)
			if(this.viewerNote?.isConnected) { this.viewerNote.textContent = "The 3D view couldn't start. Your changes still save." }
		}
	},
	
	// Keeps the 3D view in step with the sliders
	syncViewer() {
		const pv = this.viewer
		if(!pv || !this.current) { return }
		if(!pv.container.isConnected) { return }
		
		let changed = false
		
		for(const a of this.current.assets) {
			if(!this.REFINE_TYPES.includes(a.assetType?.id) || !a.meta) { continue }
			const asset = [...pv.outfitAssets].find(x => x.id === a.id)
			if(!asset) { continue }
			
			const want = JSON.stringify({ p: a.meta.position, r: a.meta.rotation, s: a.meta.scale })
			if(asset.btrApplied === want) { continue }
			
			asset.btrApplied = want
			asset.meta = { ...(asset.meta || { version: 1 }), position: { ...a.meta.position }, rotation: { ...a.meta.rotation }, scale: { ...a.meta.scale } }
			changed = true
		}
		
		if(changed) { pv.avatar.shouldRefreshBodyParts = true }
	},
	
	stopViewer() {
		clearInterval(this.viewerTimer)
		this.viewerTimer = 0
		
		if(this.viewer) {
			try { this.viewer.setEnabled(false) } catch(ex) {}
			this.viewer.container.remove()
			this.viewer = null
		}
	},
	
	// The editor's 3D view spins all the time. While adjusting, switch it to the still 2D view, and switch back afterwards.
	findViewToggle(label) {
		const words = label.toLowerCase()
		return [...document.querySelectorAll("button, a, [role=button]")].find(el => {
			if(el.closest(".btr-avt-panel")) { return false }
			if((el.textContent || "").trim().toLowerCase() !== words) { return false }
			const r = el.getBoundingClientRect()
			return r.width > 0 && r.height > 0
		})
	},
	
	findViewer() {
		const spots = [...document.querySelectorAll("canvas")].filter(c => !c.closest(".btr-avt-panel"))
		return spots.find(c => { const r = c.getBoundingClientRect(); return r.width > 80 && r.height > 80 })
	},
	
	// Touching the 3D view (without dragging) makes Roblox's viewer stop its automatic spin, so the avatar stays still while you adjust
	freezeView() {
		const stop = () => {
			try {
				const canvas = this.findViewer()
				if(!canvas) { return }
				const r = canvas.getBoundingClientRect()
				const init = { bubbles: true, cancelable: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, button: 0, pointerId: 1, pointerType: "mouse", isPrimary: true }
				for(const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"]) {
					const Ctor = type.startsWith("pointer") ? PointerEvent : MouseEvent
					canvas.dispatchEvent(new Ctor(type, init))
				}
			} catch(ex) {}
		}
		stop()
		setTimeout(stop, 1200) // the viewer may still be loading the first time
	},
	
	// Same effect as pressing the editor's own "Redraw" link, so its big picture shows the change
	redrawEditor() {
		try {
			const link = [...document.querySelectorAll("a, button")].find(el => !el.closest(".btr-avt-panel") && (el.textContent || "").trim().toLowerCase() === "redraw")
			link?.click()
		} catch(ex) {}
	},
	
	// Fallback if the 3D view keeps spinning: the editor's still 2D view
	toggle2d() {
		const label = this.switched2d ? "3D" : "2D"
		const el = [...document.querySelectorAll("button, a, [role=button]")].find(e => !e.closest(".btr-avt-panel") && (e.textContent || "").trim() === label)
		if(el) { el.click(); this.switched2d = !this.switched2d }
	},
	
	unfreezeView() {
		if(this.switched2d) { this.toggle2d() }
	},
	
	queueSave() {
		clearTimeout(this.adjustTimer)
		this.adjustTimer = setTimeout(() => this.applyAdjust(), 350)
	},
	
	// Only items you actually moved (or that already had an adjustment) get position data sent
	touched(a) {
		if(a.btrNoMeta) { return false }
		if(a.btrOriginal) { return true }
		const m = a.meta
		if(!m) { return false }
		const off = c => c && (c.X !== 0 || c.Y !== 0 || c.Z !== 0)
		return !!(off(m.position) || off(m.rotation) || (m.scale && (m.scale.X !== 1 || m.scale.Y !== 1 || m.scale.Z !== 1)))
	},
	
	async applyAdjust(retry = 0) {
		if(this.saving) { this.queueSave(); return }
		this.saving = true
		if(!retry) { this.setStatus("Saving...") }
		
		const round = n => Math.round(n * 1000) / 1000
		const clean = c => c && { X: round(+c.X), Y: round(+c.Y), Z: round(+c.Z) }
		let again = false
		
		try {
			const assets = this.current.assets.map(a => {
				const o = { id: a.id }
				
				if(a.meta && this.touched(a)) {
					o.meta = { version: a.meta.version || 1 }
					if(a.meta.order != null) { o.meta.order = a.meta.order }
					if(a.meta.puffiness != null) { o.meta.puffiness = a.meta.puffiness }
					if(a.meta.position) { o.meta.position = clean(a.meta.position) }
					if(a.meta.rotation) { o.meta.rotation = clean(a.meta.rotation) }
					if(a.meta.scale) { o.meta.scale = clean(a.meta.scale) }
				}
				
				return o
			})
			
			const res = await RobloxApi.avatar.setWearingAssets(assets)
			const problems = Array.isArray(res?.ValidationErrors) ? res.ValidationErrors : []
			const inapplicable = problems.filter(e => /InapplicableMeta/i.test(e.Message || "")).map(e => +e.FieldData)
			
			if(inapplicable.length && retry < 3) {
				// Roblox says these items cannot take position data, so leave them out and save the rest
				const names = []
				for(const a of this.current.assets) {
					if(inapplicable.includes(a.id)) { a.btrNoMeta = true; a.meta = null; names.push(a.name) }
				}
				this.setStatus(`Roblox does not allow adjusting ${names.join(", ")}. Saving your other changes…`)
				this.render()
				again = true
			} else if(res?.success === false || res?.errors || problems.length) {
				const why = res.errors?.[0]?.message || problems.map(e => e.Message).join(", ") || JSON.stringify(res).slice(0, 160)
				this.setStatus(`Roblox did not accept that change: ${why}`)
			} else {
				injectScript.send("avsRefreshThumbnail")
				this.redrawEditor()
				
				// Ask Roblox what it kept, so "Saved" means it really saved
				let kept = null
				try { kept = await RobloxApi.avatar.getCurrentAvatar() } catch(ex) {}
				
				const mismatch = kept?.assets && this.current.assets.find(a => {
					if(!this.touched(a) || !a.meta?.position) { return false }
					const now = kept.assets.find(k => k.id === a.id)?.meta?.position
					return !now || Math.abs((now.X || 0) - a.meta.position.X) > 0.02 || Math.abs((now.Y || 0) - a.meta.position.Y) > 0.02 || Math.abs((now.Z || 0) - a.meta.position.Z) > 0.02
				})
				
				if(Array.isArray(res?.invalidAssetIds) && res.invalidAssetIds.length) {
					this.setStatus("Saved, but Roblox rejected: " + res.invalidAssetIds.map(i => this.nameOf(i)).join(", "))
				} else if(mismatch) {
					this.setStatus(`Roblox did not keep the position of ${mismatch.name}. It answered: ${JSON.stringify(res).slice(0, 120)}`)
				} else {
					const skipped = this.current.assets.filter(a => a.btrNoMeta).map(a => a.name)
					this.setStatus(skipped.length ? `Saved. Roblox does not allow adjusting: ${skipped.join(", ")}.` : "Saved.")
				}
			}
		} catch(ex) { this.setStatus(`Could not save (${String(ex?.message || ex).slice(0, 80)}).`) }
		
		this.saving = false
		if(again) { this.applyAdjust(retry + 1) }
	}
}

pageInit.avatar = () => {
	if(!SETTINGS.get("avatar.enabled")) { return }
	
	onPageReset(() => { EquipCounter.stop(); AvatarTools.stop(); AvatarSearch.stop() })
	onPageLoad(() => document.$watch("body", () => { EquipCounter.start(); AvatarTools.start(); AvatarSearch.start() }))
	
	injectScript.call("avatarHistory", () => {
		hijackXHR(request => {
			const m = request.url.match(/\/outfits\/(\d+)\/wear/)
			if(request.method === "POST" && m) {
				request.onResponse.push(json => {
					contentScript.send("avhOutfitWorn", { outfitId: +m[1], invalid: json?.invalidAssetIds || json?.invalidAssets || [] })
				})
			}
		})
	})
	
	injectScript.call("avatar", () => {
		let openAdvancedAccessories
		
		reactHook.hijackConstructor(
			props => !openAdvancedAccessories && "openAdvancedAccessories" in props,
			(target, thisArg, args) => {
				openAdvancedAccessories = args[0].openAdvancedAccessories
				return target.apply(thisArg, args)
			}
		)
		
		reactHook.inject(".redraw-avatar", redraw => {
			redraw.classList.add("btr-redraw-avatar")
			
			redraw.append(
				reactHook.createElement("a", {
					className: "text-link btr-advanced-button",
					onClick: () => openAdvancedAccessories(),
				}, "Advanced")
			)
		})
	})
	
	if(SETTINGS.get("avatar.assetRefinement")) {
		onPageReset(() => {
			document.body?.classList.remove("btr-avatar-refinement")
		})
		
		onPageLoad(() => {
			document.$watch("body", body => body.classList.add("btr-avatar-refinement"))
		})
		
		modifyAngularTemplate("avatar-base", template => {
			template.$find(".redraw-avatar").after(
				html`
				<div class=btr-avatar-refinement-container>
					<div ng-repeat="item in btrWearingAssets" ng-if="item.meta.position" ng-init="item.btrScale=item.meta.scale.X">
						<div class="scale-container">
							<div class="text-label font-subheader-1" style="width:100%" title="{{item.name}} ({{item.id}})">{{item.name}} ({{item.id}})</div>
							
							<div class="text-label font-subheader-1">Position</div>
							<div class="scale-label font-body">({{item.meta.position.X}}, {{item.meta.position.Y}}, {{item.meta.position.Z}})</div>
							<div style="width:100%;clear:both">
								<input type="range" class="pr0" step="0.01"
									style="width:32%;--btr-input-perc:{{(item.meta.position.X-btrBounds[item.assetType.id].position.X.min)/(btrBounds[item.assetType.id].position.X.max-btrBounds[item.assetType.id].position.X.min)*100}}%;"
									min="{{btrBounds[item.assetType.id].position.X.min}}"
									max="{{btrBounds[item.assetType.id].position.X.max}}"
									ng-model="item.meta.position.X"
									on-input-finished="btrUpdateItem(item)">
								<input type="range" class="pr0" step="0.01"
									style="width:32%;margin-left:2%;margin-right:2%;--btr-input-perc:{{(item.meta.position.Y-btrBounds[item.assetType.id].position.Y.min)/(btrBounds[item.assetType.id].position.Y.max-btrBounds[item.assetType.id].position.Y.min)*100}}%;"
									min="{{btrBounds[item.assetType.id].position.Y.min}}"
									max="{{btrBounds[item.assetType.id].position.Y.max}}"
									ng-model="item.meta.position.Y"
									on-input-finished="btrUpdateItem(item)">
								<input type="range" class="pr0" step="0.01"
									style="width:32%;--btr-input-perc:{{(item.meta.position.Z-btrBounds[item.assetType.id].position.Z.min)/(btrBounds[item.assetType.id].position.Z.max-btrBounds[item.assetType.id].position.Z.min)*100}}%;"
									min="{{btrBounds[item.assetType.id].position.Z.min}}"
									max="{{btrBounds[item.assetType.id].position.Z.max}}"
									ng-model="item.meta.position.Z"
									on-input-finished="btrUpdateItem(item)">
							</div>
							
							<div class="text-label font-subheader-1">Rotation</div>
							<div class="scale-label font-body">({{item.meta.rotation.X}}, {{item.meta.rotation.Y}}, {{item.meta.rotation.Z}})</div>
							<div style="width:100%;clear:both">
								<input type="range" class="pr0" step="1"
									style="width:32%;--btr-input-perc:{{(item.meta.rotation.X-btrBounds[item.assetType.id].rotation.X.min)/(btrBounds[item.assetType.id].rotation.X.max-btrBounds[item.assetType.id].rotation.X.min)*100}}%;"
									min="{{btrBounds[item.assetType.id].rotation.X.min}}"
									max="{{btrBounds[item.assetType.id].rotation.X.max}}"
									ng-model="item.meta.rotation.X"
									on-input-finished="btrUpdateItem(item)">
								<input type="range" class="pr0" step="1"
									style="width:32%;margin-left:2%;margin-right:2%;--btr-input-perc:{{(item.meta.rotation.Y-btrBounds[item.assetType.id].rotation.Y.min)/(btrBounds[item.assetType.id].rotation.Y.max-btrBounds[item.assetType.id].rotation.Y.min)*100}}%;"
									min="{{btrBounds[item.assetType.id].rotation.Y.min}}"
									max="{{btrBounds[item.assetType.id].rotation.Y.max}}"
									ng-model="item.meta.rotation.Y"
									on-input-finished="btrUpdateItem(item)">
								<input type="range" class="pr0" step="1"
									style="width:32%;--btr-input-perc:{{(item.meta.rotation.Z-btrBounds[item.assetType.id].rotation.Z.min)/(btrBounds[item.assetType.id].rotation.Z.max-btrBounds[item.assetType.id].rotation.Z.min)*100}}%;"
									min="{{btrBounds[item.assetType.id].rotation.Z.min}}"
									max="{{btrBounds[item.assetType.id].rotation.Z.max}}"
									ng-model="item.meta.rotation.Z"
									on-input-finished="btrUpdateItem(item)">
							</div>
							
							<div class="text-label font-subheader-1">Scale</div>
							<div class="scale-label font-body">{{item.btrScale}}</div>
							<input type="range" class="pr0" step="0.01"
								style="--btr-input-perc:{{(item.btrScale-btrBounds[item.assetType.id].scale.X.min)/(btrBounds[item.assetType.id].scale.X.max-btrBounds[item.assetType.id].scale.X.min)*100}}%;"
								min="{{btrBounds[item.assetType.id].scale.X.min}}"
								max="{{btrBounds[item.assetType.id].scale.X.max}}"
								ng-model="item.btrScale"
								on-input-finished="btrUpdateItem(item)">
						</div>
					</div>
				</div>`
			)
		})
		
		injectScript.call("assetRefinement", () => {
			onSet(window, "Roblox", Roblox => {
				onSet(Roblox, "AvatarAccoutrementService", AvatarAccoutrementService => {
					let wearingAssets
					let avatarRules
					
					hijackFunction(AvatarAccoutrementService, "removeAssetFromAvatar", (target, thisArg, args) => {
						if(args[0] === "btrGetWearingAssets") {
							wearingAssets = args[1]
							throw "BTRoblox: abort (this should never be visible)"
						}
						
						return target.apply(thisArg, args)
					})
					
					angularHook.hijackModule("avatar", {
						avatarController(target, thisArg, args, argsMap) {
							const result = target.apply(thisArg, args)
							
							try {
								const { $scope, avatarConstantService } = argsMap
								
								const updateWearingAssets = () => {
									if(!wearingAssets || !avatarRules) { return }
									
									for(const item of wearingAssets) {
										if(avatarRules.accessoryRefinementTypes.includes(item.assetType.id)) {
											if(!item.meta) { item.meta = { version: 1 } }
											if(!item.meta.position) { item.meta.position = { X: 0, Y: 0, Z: 0 } }
											if(!item.meta.rotation) { item.meta.rotation = { X: 0, Y: 0, Z: 0 } }
											if(!item.meta.scale) { item.meta.scale = { X: 1, Y: 1, Z: 1 } }
										}
									}
								}
								
								$scope.btrUpdateItem = item => {
									if(item.meta?.scale && item.btrScale) {
										item.meta.scale.X = item.btrScale
										item.meta.scale.Y = item.btrScale
										item.meta.scale.Z = item.btrScale
									}
									
									$scope.onHatSlotClicked({ id: -1, assetType: { id: 8, name: "Hat" } })
								}
								
								$scope.btrRefreshWearingAssets = () => {
									try { $scope.onHatSlotClicked("btrGetWearingAssets") }
									catch(ex) {}
									
									$scope.btrWearingAssets = wearingAssets || []
									updateWearingAssets()
								}
								
								$scope.btrRefreshWearingAssets()
								
								$scope.$on(avatarConstantService.events.wornAssetsChanged, (event, assetIds) => {
									$scope.btrRefreshWearingAssets()
								})
								
								$scope.$on(avatarConstantService.events.avatarRulesLoaded, (event, rules) => {
									$scope.btrAvatarRules = avatarRules = rules
									$scope.btrBounds = {}
									
									for(const [assetTypeName, lowerBounds] of Object.entries(avatarRules.accessoryRefinementLowerBounds)) {
										const upperBounds = avatarRules.accessoryRefinementUpperBounds[assetTypeName]
										
										const wearableAssetType = avatarRules.wearableAssetTypes.find(x => x.name.replace(/\s/, "") === assetTypeName)
										const assetBounds = $scope.btrBounds[wearableAssetType?.id] = {}
										
										for(const [category, values] of Object.entries(lowerBounds)) {
											const bounds = assetBounds[category] = {}
											
											for(const [key, value] of Object.entries(values)) {
												bounds[key.slice(0, 1).toUpperCase()] = {
													min: value,
													max: upperBounds[category][key]
												}
											}
										}
									}
									
									updateWearingAssets()
								})
								
							} catch(ex) {
								console.error(ex)
								if(IS_DEV_MODE) { alert("hijackAngular Error") }
							}
							
							return result
						}
					})
				})
			})
		})
	}
	
	if(SETTINGS.get("avatar.fullRangeBodyColors")) {
		injectScript.call("fullRangeBodyColors", () => {
			let forceRefreshThumbnail
			
			reactHook.hijackConstructor(
				props => !forceRefreshThumbnail && "forceRefreshThumbnail" in props,
				(target, thisArg, args) => {
					forceRefreshThumbnail = args[0].forceRefreshThumbnail
					return target.apply(thisArg, args)
				}
			)
			
			contentScript.listen("forceRefreshThumbnail", () => {
				forceRefreshThumbnail?.()
			})
			
			contentScript.listen("skinColorError", () => {
				Roblox.BootstrapWidgets.ToggleSystemMessage($(".alert-warning"), 100, 2000, "Failed to update skin tone.")
			})
			
			hijackXHR(request => {
				if(request.url.endsWith("/set-body-colors")) {
					request.onResponse.push(() => {
						contentScript.send("updateBodyColors")
					})
				}
			})
		})
		
		document.$watch("#bodyColors", async cont => {
			const bodyColor3s = (await RobloxApi.avatar.getCurrentAvatar()).bodyColor3s
			
			const selector = html`
			<div class=btr-color-selector>
				<input type=color class=btr-color-head></input>
				<input type=color class=btr-color-torso></input>
				<input type=color class=btr-color-leftArm></input>
				<input type=color class=btr-color-rightArm></input>
				<input type=color class=btr-color-leftLeg></input>
				<input type=color class=btr-color-rightLeg></input>
			</div>`
			
			const inputs = {}
			let debounce = 0
			
			const updateBodyColors = async () => {
				const deb = ++debounce
				const newColor3s = (await RobloxApi.avatar.getCurrentAvatar()).bodyColor3s
				
				if(debounce === deb) {
					for(const [name, oldColor] of Object.entries(bodyColor3s)) {
						const newColor = newColor3s[name]
						
						if(newColor.toLowerCase() !== oldColor.toLowerCase()) {
							bodyColor3s[name] = newColor
							inputs[name.slice(0, -6)].value = `#${newColor}`
						}
					}
				}
				
			}
			const setBodyColors = async () => {
				const json = await RobloxApi.avatar.setBodyColors(bodyColor3s)
				
				if(json && !json.errors) {
					injectScript.send("forceRefreshThumbnail")
				} else {
					injectScript.send("skinColorError")
				}
			}
			
			for(const input of selector.children) {
				const name = input.className.slice(10)
				
				input.value = `#${bodyColor3s[`${name}Color3`]}`
				inputs[name] = input
				
				input.$on("change", () => {
					const color = input.value.slice(1)
					
					if(bodyColor3s[`${name}Color3`].toLowerCase() !== color.toLowerCase()) {
						bodyColor3s[`${name}Color3`] = color
						setBodyColors()
					}
				})
			}
			
			injectScript.listen("updateBodyColors", updateBodyColors)
			
			cont.$find(".section-content").prepend(selector, html`<hr style=margin-top:40px;margin-bottom:30px;>`)
		})
	}
}