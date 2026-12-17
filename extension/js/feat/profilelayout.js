"use strict"

// Profile layout: choose which sections show on a profile, which column they sit in, and their order.
// The layout is saved as JSON in the "profile.layout" setting and only changes how the page is arranged.

const ProfileLayout = {
	SECTIONS: {
		about: { label: "About", sel: [".btr-profile-about"], col: "left" },
		playerbadges: { label: "Badges", sel: [".btr-profile-playerbadges"], col: "left" },
		groups: { label: "Communities", sel: [".btr-profile-groups"], col: "left" },
		games: { label: "Experiences", sel: [".btr-profile-games"], col: "right" },
		friends: { label: "Friends", sel: [".btr-wrapper-Friends", ".placeholder-friends"], col: "right" },
		favorites: { label: "Favorites", sel: [".btr-profile-favorites"], col: "right" },
		posts: { label: "Posts", sel: [".placeholder-posts"], col: "bottom" },
		store: { label: "Store", sel: [".btr-wrapper-Store", ".placeholder-store"], col: "bottom" },
		collections: { label: "Collections", sel: [".btr-wrapper-Collections", ".placeholder-collections"], col: "bottom" },
		inventory: { label: "Inventory", sel: [".btr-profile-inventory"], col: "bottom" }
	},
	COLUMNS: { left: "Left column", right: "Right column", bottom: "Full width" },
	
	cont: null,
	observer: null,
	timer: 0,
	panel: null,
	
	DEFAULT_ORDER: ["currently-wearing", "btr-block"],
	
	defaults() {
		const cols = { left: [], right: [], bottom: [] }
		for(const [key, s] of Object.entries(this.SECTIONS)) { cols[s.col].push(key) }
		// The standard arrangement: Currently Wearing first, then the BTRoblox block (About, Badges, Communities / Experiences, Favorites…), then anything else Roblox adds
		return { cols, hidden: [], native: { order: this.DEFAULT_ORDER.slice(), hidden: [] } }
	},
	
	// Saved layout, cleaned up so unknown or missing sections can't break anything
	get() {
		const out = this.defaults()
		let saved = null
		try { saved = JSON.parse(SETTINGS.get("profile.layout") || "null") } catch(ex) {}
		if(!saved || typeof saved !== "object") { return out }
		
		const placed = new Set()
		const cols = { left: [], right: [], bottom: [] }
		
		for(const col of Object.keys(cols)) {
			for(const key of saved.cols?.[col] || []) {
				if(this.SECTIONS[key] && !placed.has(key)) { cols[col].push(key); placed.add(key) }
			}
		}
		for(const [key, s] of Object.entries(this.SECTIONS)) {
			if(!placed.has(key)) { cols[s.col].push(key) }
		}
		
		const strings = list => (Array.isArray(list) ? list : []).filter(k => typeof k === "string").slice(0, 60)
		
		return {
			cols,
			hidden: (saved.hidden || []).filter(k => this.SECTIONS[k]),
			native: { order: strings(saved.native?.order).length ? strings(saved.native?.order) : this.DEFAULT_ORDER.slice(), hidden: strings(saved.native?.hidden) }
		}
	},
	
	save(layout) { SETTINGS.set("profile.layout", JSON.stringify(layout)) },
	
	find(key) {
		for(const sel of this.SECTIONS[key].sel) {
			const el = this.cont.querySelector(sel)
			if(el) { return el }
		}
		return null
	},
	
	attach(cont) {
		this.detach()
		this.cont = cont
		
		const queue = () => {
			clearTimeout(this.timer)
			this.timer = setTimeout(() => this.apply(), 60)
		}
		
		this.observer = new MutationObserver(queue)
		this.observer.observe(cont, { childList: true, subtree: true })
		
		this.ensureListening()
		this.apply()
	},
	
	ensureListening() {
		if(this.listening) { return }
		this.listening = true
		
		SETTINGS.onChange((value, isDefault, path) => {
			if(path === "profile.layout" || path === "profile.hideRobloxSections") { this.apply(); this.applyNative(); this.renderEditor() }
		})
	},
	
	// ---- Roblox's own profile blocks (.profile-content), found by their headings ----
	
	nativeRoot: null,
	nativeObserver: null,
	nativeTimer: 0,
	nativeInterval: 0,
	nativeSig: "",
	
	slug(text) { return String(text || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") },
	
	nativeSections() {
		const root = this.nativeRoot
		if(!root?.isConnected) { return [] }
		
		const found = []
		const seen = new Set()
		
		for(const el of root.children) {
			if(el === this.cont) {
				found.push({ key: "btr-block", title: "BTRoblox sections (About, Experiences, Badges…)", el })
				seen.add("btr-block")
				continue
			}

			if(!el.textContent.trim() && !el.querySelector("img, canvas")) { continue }
			
			// the heading's own words only: add-on badges inside it (the Robux total) must not change the section's name, or its saved place is lost
			let title = ""
			const headEl = el.querySelector("h1, h2, h3, [role=heading]")
			if(headEl) {
				const copy = headEl.cloneNode(true)
				copy.querySelectorAll(".btr-wear-value").forEach(x => x.remove())
				title = copy.textContent.trim().replace(/\s+/g, " ")
			}
			
			if(!title) {
				const cls = [...el.classList].find(c => /^profile-/.test(c))
				title = cls ? cls.replace(/^profile-/, "").replace(/-/g, " ") : ""
				title = title.charAt(0).toUpperCase() + title.slice(1)
			}
			
			const key = this.slug(title)
			if(!key || seen.has(key)) { continue }
			seen.add(key)
			found.push({ key, title, el })
		}
		
		return found
	},
	
	// Roblox's own copies of what the add-on already shows (About, Badges, Experiences...) can all be hidden with one setting
	isDuplicate(key) { return /^(about|games|experiences|badges|favorites|favourites|communities|groups|collections|friends|statistics|creations)/.test(key) },
	
	nativeHidden(layout, key) {
		if(layout.native.hidden.includes(key)) { return true }
		return SETTINGS.get("profile.hideRobloxSections") === true && !!this.cont?.isConnected && this.isDuplicate(key)
	},
	
	// A block Roblox leaves blank on this profile (no games, no favorites…) takes no space, so moving past it would look like nothing happened
	emptyCache: {},
	isEmpty(sec, hiddenByUs) {
		if(hiddenByUs) { return this.emptyCache[sec.key] === true }
		const r = sec.el.getBoundingClientRect()
		const empty = r.height < 12 || getComputedStyle(sec.el).display === "none"
		this.emptyCache[sec.key] = empty
		return empty
	},
	
	// Sections in the order they will show: your saved order first, anything new after, in page order
	orderedNative(layout) {
		if(this.nativeRoot?.isConnected && this.cont?.isConnected && this.cont.parentElement !== this.nativeRoot) { this.nativeRoot.append(this.cont) }
		const sections = this.nativeSections()
		const order = layout.native.order
		const known = sections.filter(sec => order.includes(sec.key)).sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key))
		const fresh = sections.filter(sec => !order.includes(sec.key))
		// a standard section you've never placed yourself (Currently Wearing) keeps its standard spot at the top
		const top = this.DEFAULT_ORDER.map(key => fresh.find(sec => sec.key === key)).filter(Boolean)
		return [...top, ...known, ...fresh.filter(sec => !top.includes(sec))]
	},
	
	attachNative(root) {
		this.detachNative()
		this.nativeRoot = root
		this.ensureListening()
		
		this.nativeObserver = new MutationObserver(() => {
			clearTimeout(this.nativeTimer)
			this.nativeTimer = setTimeout(() => this.applyNative(), 80)
		})
		this.nativeObserver.observe(root, { childList: true, subtree: true })
		
		// Roblox redraws its sections as data arrives, so keep the arrangement in place
		this.nativeInterval = setInterval(() => this.applyNative(), 1500)
		this.applyNative()
	},
	
	detachNative() {
		this.nativeObserver?.disconnect()
		this.nativeObserver = null
		clearTimeout(this.nativeTimer)
		clearInterval(this.nativeInterval)
		this.nativeRoot = null
		this.nativeSig = ""
	},
	
	applyNative() {
		const root = this.nativeRoot
		if(!root?.isConnected) { return }
		
		const layout = this.get()
		const list = this.orderedNative(layout)
		
		this.nativeObserver?.disconnect()
		
		try {
			root.classList.add("btr-pl-native")
			
			// The add-on's own block (About, Experiences...) joins the same list so it can go anywhere, including above Currently Wearing
			if(this.cont?.isConnected && this.cont.parentElement !== root) { root.append(this.cont) }
			
			list.forEach((sec, i) => {
				const hide = this.nativeHidden(layout, sec.key)
				if(sec.el.style.order !== String(i)) { sec.el.style.order = String(i) }
				sec.el.classList.toggle("btr-pl-hidden", hide)
				
				if(hide) { sec.el.style.setProperty("display", "none", "important") }
				else if(sec.el.style.display === "none") { sec.el.style.removeProperty("display") }
				
				this.isEmpty(sec, hide)
			})
		} finally {
			this.nativeObserver?.observe(root, { childList: true, subtree: true })
		}
		
		const sig = list.map(sec => sec.key + (this.emptyCache[sec.key] ? "~" : "")).join("|")
		if(sig !== this.nativeSig) { this.nativeSig = sig; this.renderEditor() }
	},
	
	detach() {
		this.observer?.disconnect()
		this.observer = null
		clearTimeout(this.timer)
		this.cont = null
	},
	
	apply() {
		const cont = this.cont
		if(!cont?.isConnected) { return }
		
		const layout = this.get()
		const hidden = new Set(layout.hidden)
		const visible = { left: 0, right: 0, bottom: 0 }
		
		this.observer?.disconnect()
		
		try {
			for(const [col, keys] of Object.entries(layout.cols)) {
				const target = cont.querySelector(`.btr-profile-${col}`)
				if(!target) { continue }
				
				let index = 0
				
				for(const key of keys) {
					const el = this.find(key)
					if(!el) { continue }
					
					if(target.children[index] !== el) { target.insertBefore(el, target.children[index] || null) }
					index++
					
					const isHidden = hidden.has(key)
					el.classList.toggle("btr-pl-hidden", isHidden)
					if(!isHidden) { visible[col]++ }
				}
			}
			
			// A column with nothing in it shouldn't leave a blank half of the page
			cont.classList.toggle("btr-pl-single", !visible.left || !visible.right)
			cont.classList.toggle("btr-pl-no-left", !visible.left)
			cont.classList.toggle("btr-pl-no-right", !visible.right)
		} finally {
			this.observer?.observe(cont, { childList: true, subtree: true })
		}
	},
	
	// Floating editor, so the profile can be watched changing behind it
	openEditor() {
		if(this.panel) { return }
		
		const panel = document.createElement("div")
		panel.className = "btr-pl-editor"
		document.body.append(panel)
		this.panel = panel
		this.renderEditor()
		
		try { SettingsModal.toggle(false) } catch(ex) {}
	},
	
	closeEditor() {
		this.panel?.remove()
		this.panel = null
	},
	
	renderEditor() {
		const panel = this.panel
		if(!panel) { return }
		
		const layout = this.get()
		const make = (tag, cls, text) => {
			const e = document.createElement(tag)
			if(cls) { e.className = cls }
			if(text != null) { e.textContent = text }
			return e
		}
		
		const head = make("div", "btr-pl-head")
		head.append(make("b", "", "Profile layout"))
		const done = make("button", "btr-pl-btn", "Done")
		done.type = "button"
		done.addEventListener("click", () => this.closeEditor())
		head.append(done)
		
		const info = make("div", "btr-pl-info", (this.cont?.isConnected || this.nativeRoot?.isConnected)
			? "Changes show on this profile right away."
			: "Open a profile page to see changes live. They apply to every profile you view.")
		
		const legacy = !!this.cont?.isConnected && Object.keys(this.SECTIONS).some(key => this.find(key))
		panel.replaceChildren(head, info)
		
		const commit = fn => { fn(layout); this.save(layout) }
		
		// Roblox's own sections: reorder them, or hide the ones you don't want
		const full = this.orderedNative(layout)
		const hiddenNow = sec => this.nativeHidden(layout, sec.key)
		const native = full.filter(sec => !this.isEmpty(sec, hiddenNow(sec)))
		
		if(native.length) {
			panel.append(make("div", "btr-pl-col", "Sections on this profile"))
			
			// What is really on screen, top to bottom: a move jumps over anything hidden or blank so it always shows
			const onScreen = native.filter(sec => !hiddenNow(sec))
			
			native.forEach((sec, i) => {
				const row = make("div", "btr-pl-row")
				
				const eye = document.createElement("input")
				eye.type = "checkbox"
				eye.checked = !hiddenNow(sec)
				eye.title = "Show this section"
				const forced = !layout.native.hidden.includes(sec.key) && hiddenNow(sec)
				if(forced) { eye.disabled = true; eye.title = "Hidden by the setting \"Hide Roblox's Own Profile Sections\"" }
				eye.addEventListener("change", () => commit(l => {
					l.native.hidden = l.native.hidden.filter(k => k !== sec.key)
					if(!eye.checked) { l.native.hidden.push(sec.key) }
				}))
				
				// the neighbour this row would swap with: the next one on screen in that direction (or the next row, if this one is hidden)
				const neighbour = delta => {
					const pool = hiddenNow(sec) ? native : onScreen
					const at = pool.indexOf(sec)
					return pool[at + delta] || null
				}
				
				const move = delta => commit(l => {
					const other = neighbour(delta)
					if(!other) { return }
					const keys = full.map(x => x.key)
					const a = keys.indexOf(sec.key), b = keys.indexOf(other.key)
					;[keys[a], keys[b]] = [keys[b], keys[a]]
					l.native.order = keys
				})
				
				const up = make("button", "btr-pl-small", "▲"); up.type = "button"; up.disabled = !neighbour(-1)
				const down = make("button", "btr-pl-small", "▼"); down.type = "button"; down.disabled = !neighbour(1)
				up.addEventListener("click", () => move(-1))
				down.addEventListener("click", () => move(1))
				
				row.append(eye, make("span", "btr-pl-name", sec.title), up, down)
				panel.append(row)
			})
		} else if(!legacy) {
			panel.append(make("div", "btr-pl-empty", "No sections found yet. Open a profile page and wait for it to finish loading."))
		}
		
		if(legacy) {
			const hideRow = make("label", "btr-pl-hide")
			const hideBox = document.createElement("input")
			hideBox.type = "checkbox"
			hideBox.checked = SETTINGS.get("profile.hideRobloxSections") === true
			hideBox.addEventListener("change", () => SETTINGS.set("profile.hideRobloxSections", hideBox.checked))
			hideRow.append(hideBox, " Hide Roblox's own copies of About, Badges, Experiences, Communities, Favorites… in one go")
			panel.append(hideRow)
			
			panel.append(make("div", "btr-pl-col btr-pl-sub", "Inside the BTRoblox sections block"))
			
			for(const [col, label] of Object.entries(this.COLUMNS)) {
				panel.append(make("div", "btr-pl-col", label))
				
				if(!layout.cols[col].length) { panel.append(make("div", "btr-pl-empty", "Empty")) }
				
				layout.cols[col].forEach((key, i) => {
					const row = make("div", "btr-pl-row")
					
					const eye = document.createElement("input")
					eye.type = "checkbox"
					eye.checked = !layout.hidden.includes(key)
					eye.title = "Show this section"
					eye.addEventListener("change", () => commit(l => {
						l.hidden = l.hidden.filter(k => k !== key)
						if(!eye.checked) { l.hidden.push(key) }
					}))
					
					const name = make("span", "btr-pl-name", this.SECTIONS[key].label)
					
					const move = delta => commit(l => {
						const list = l.cols[col], j = i + delta
						if(j < 0 || j >= list.length) { return }
						;[list[i], list[j]] = [list[j], list[i]]
					})
					const up = make("button", "btr-pl-small", "▲"); up.type = "button"; up.disabled = i === 0
					const down = make("button", "btr-pl-small", "▼"); down.type = "button"; down.disabled = i === layout.cols[col].length - 1
					up.addEventListener("click", () => move(-1))
					down.addEventListener("click", () => move(1))
					
					const sel = document.createElement("select")
					for(const [c, l] of Object.entries(this.COLUMNS)) {
						const o = document.createElement("option")
						o.value = c; o.textContent = l; o.selected = c === col
						sel.append(o)
					}
					sel.addEventListener("change", () => commit(l => {
						l.cols[col] = l.cols[col].filter(k => k !== key)
						l.cols[sel.value].push(key)
					}))
					
					row.append(eye, name, up, down, sel)
					panel.append(row)
				})
			}
		}
		
		const reset = make("button", "btr-pl-btn btr-pl-reset", "Reset to default")
		reset.type = "button"
		reset.addEventListener("click", () => this.save(this.defaults()))
		panel.append(reset)
	}
}


// The Robux total next to the Currently Wearing heading: it adds up the prices shown under the items, so it always matches what you see
const WearingValue = {
	timer: 0,
	
	stop() {
		clearInterval(this.timer)
		this.timer = 0
		document.querySelectorAll(".btr-wear-value").forEach(el => el.remove())
	},
	
	start() {
		this.stop()
		this.timer = setInterval(() => this.place(), 1000) // prices and the carousel fill in as the page loads
		this.place()
	},
	
	parse(text) {
		const m = String(text).replace(/,/g, "").trim().match(/^(\d+(?:\.\d+)?)\s*([KMB])?\+?$/i)
		if(!m) { return 0 }
		return Math.round(+m[1] * ({ K: 1e3, M: 1e6, B: 1e9 }[(m[2] || "").toUpperCase()] || 1))
	},
	
	place() {
		const section = ProfileLayout.nativeSections().find(sec => sec.key === "currently-wearing")
		const heading = section?.el.querySelector("h1, h2, h3, [role=heading]")
		if(!heading) { return }
		
		let total = 0, priced = 0, other = 0
		
		for(const card of section.el.querySelectorAll(".profile-item-card, .item-card")) {
			const value = this.parse(card.querySelector(".item-card-price .text-robux-tile, .text-robux-tile")?.textContent || "")
			if(value > 0) { total += value; priced++ } else { other++ }
		}
		
		let chip = heading.querySelector(".btr-wear-value")
		
		if(!priced) { chip?.remove(); return }
		
		if(!chip) {
			chip = document.createElement("span")
			chip.className = "btr-wear-value"
			
			// Roblox's own Robux icon, so it matches the prices under each item
			const icon = document.createElement("span")
			icon.className = "icon-robux-16x16 btr-wear-icon"
			chip.append(icon, document.createElement("span"))
			heading.append(chip) // inside the heading itself, so it sits right beside the words and moves with the section
		}
		
		const text = total.toLocaleString()
		if(chip.lastChild.textContent !== text) { chip.lastChild.textContent = text }
		
		const note = `Adds up the prices shown under the items (${priced} priced, ${other} free or off-sale not counted)`
		if(chip.title !== note) { chip.title = note }
	}
}
