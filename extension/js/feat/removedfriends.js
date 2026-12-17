"use strict"

// Removed friends: Roblox has no "someone unfriended you" notification, so this keeps a copy of your friends
// list in the browser and compares it with the live list every so often (at most once every 20 minutes while
// you browse Roblox). Anyone who has disappeared is shown in a popout on the Friends page, and a small toast
// appears when it spots one.
//
// Roblox does not say WHO ended a friendship. A friend who is missing may have removed you, or you may have
// removed them (on the app, say). Removals you make on the website are noticed and ignored. For anything else
// the list has an "I removed them" button.

const RemovedFriends = {
	KEY: "btrFriendsWatch",
	CHECK_EVERY: 20 * 60 * 1000,
	MAX_KEPT: 200,
	
	started: false,
	checking: false,
	userId: null,
	timer: 0,
	
	// UI
	button: null,
	panel: null,
	observer: null,
	onOutside: null,
	
	get enabled() {
		try { return SETTINGS.get("friends.removedAlerts") !== false }
		catch(ex) { return false }
	},
	
	wait: ms => new Promise(resolve => setTimeout(resolve, ms)),
	
	// ---------- storage (one record per Roblox account)
	
	readAll() {
		return new Promise(resolve => STORAGE.get([this.KEY], data => resolve(data?.[this.KEY] || {})))
	},
	
	writeAll(all) {
		return new Promise(resolve => STORAGE.set({ [this.KEY]: all }, resolve))
	},
	
	async update(fn) {
		const userId = this.userId ?? await resolveLoggedInUserId()
		if(!userId) { return null }
		
		const all = await this.readAll()
		const mine = all[userId] ||= { startedAt: 0, checkedAt: 0, friends: null, removed: [] }
		if(!Array.isArray(mine.removed)) { mine.removed = [] }
		
		fn(mine)
		await this.writeAll(all)
		return mine
	},
	
	async getMine() {
		const userId = this.userId ?? await resolveLoggedInUserId()
		if(!userId) { return null }
		
		const mine = (await this.readAll())[userId]
		if(mine && !Array.isArray(mine.removed)) { mine.removed = [] }
		return mine || null
	},
	
	// ---------- detection
	
	start() {
		if(this.started || window !== window.top) { return }
		this.started = true
		
		// Removals you make on the website are not "someone removed you". Remember them so they are skipped.
		injectScript.call("removedFriends", () => {
			hijackXHR(request => {
				const match = request.method === "POST" && request.url.match(/^https:\/\/friends\.roblox\.com\/v1\/users\/(\d+)\/unfriend/i)
				
				if(match) {
					request.onResponse.push(json => {
						if(!json?.errors) { contentScript.send("btrSelfUnfriend", match[1]) }
					})
				}
			})
		})
		
		injectScript.listen("btrSelfUnfriend", id => this.noteSelfRemoval(String(id)))
		
		const tick = () => this.check()
		setTimeout(tick, 4000)
		this.timer = setInterval(tick, 5 * 60 * 1000) // a check only runs when the last one is old enough
	},
	
	async noteSelfRemoval(id) {
		await this.update(mine => {
			if(mine.friends) { delete mine.friends[id] }
			mine.removed = mine.removed.filter(x => x.id !== id)
		})
		
		this.refreshUi()
	},
	
	async check(force = false) {
		if(this.checking || !this.enabled) { return { skipped: true } }
		this.checking = true
		
		try {
			const userId = this.userId = await resolveLoggedInUserId()
			if(!userId) { return { skipped: true } }
			
			const existing = (await this.readAll())[userId]
			
			if(!force && existing && Date.now() - (existing.checkedAt || 0) < this.CHECK_EVERY) { return { skipped: true } }
			
			// claim this window now so a second tab doesn't check at the same moment
			await this.update(mine => { mine.checkedAt = Date.now() })
			
			const json = await RobloxApi.friends.getFriends(userId)
			if(!Array.isArray(json?.data)) { return { error: true } }
			
			const current = new Map()
			for(const entry of json.data) {
				if(entry?.id) { current.set(String(entry.id), [String(entry.name ?? ""), String(entry.displayName ?? entry.name ?? "")]) }
			}
			
			const mine = (await this.getMine()) || {}
			
			// First run: nothing to compare with yet, just remember today's list
			if(!mine.friends) {
				await this.update(m => { m.friends = Object.fromEntries(current); m.startedAt = Date.now() })
				this.refreshUi()
				return { baseline: true }
			}
			
			const before = mine.friends
			const gone = Object.keys(before).filter(id => !current.has(id))
			
			// A huge drop at once means a bad or partial answer from Roblox, not a mass unfriending
			if(Object.keys(before).length > 5 && current.size === 0) { return { error: true } }
			if(gone.length > 20 && gone.length > Object.keys(before).length * 0.5) { return { error: true } }
			
			const removed = gone.length ? await this.confirmRemoved(userId, gone, before) : []
			
			await this.update(m => {
				m.friends = Object.fromEntries(current)
				
				// someone who is a friend again drops off the list
				m.removed = m.removed.filter(x => !current.has(x.id))
				
				for(const entry of removed) {
					if(!m.removed.some(x => x.id === entry.id)) { m.removed.unshift(entry) }
				}
				
				m.removed = m.removed.slice(0, this.MAX_KEPT)
			})
			
			if(removed.length) { this.toast(removed) }
			this.refreshUi()
			return { removed }
		} catch(ex) {
			console.error(ex)
			return { error: true }
		} finally {
			this.checking = false
		}
	},
	
	// Double-checks the people who vanished from the list and looks up their current names
	async confirmRemoved(userId, gone, before) {
		const stillFriends = new Set()
		
		try {
			const res = await RobloxApi.friends.getStatuses(userId, gone.slice(0, 100))
			
			if(res.ok) {
				const body = await res.json()
				for(const entry of body?.data || []) {
					if(String(entry.status) === "Friends") { stillFriends.add(String(entry.id)) }
				}
			}
		} catch(ex) {}
		
		const out = []
		
		for(const id of gone.slice(0, 40)) {
			if(stillFriends.has(id)) { continue }
			
			let name = before[id]?.[0] || ""
			let displayName = before[id]?.[1] || name
			let state = "removed"
			
			try {
				const res = await RobloxApi.users.getUser(id)
				
				if(res.status === 404) {
					state = "unavailable"
				} else if(res.ok) {
					const user = await res.json()
					if(user?.isBanned) { state = "unavailable" }
					if(user?.name) { name = String(user.name) }
					if(user?.displayName) { displayName = String(user.displayName) }
				}
			} catch(ex) {}
			
			out.push({ id, name, displayName: displayName || name, at: Date.now(), seen: false, state })
			await this.wait(150)
		}
		
		return out
	},
	
	// ---------- toast (any Roblox page)
	
	toast(removed) {
		const real = removed.filter(x => x.state === "removed")
		if(!real.length) { return }
		
		const el = document.createElement("div")
		el.className = "btr-rf-toast"
		
		const text = document.createElement("div")
		text.className = "btr-rf-toast-text"
		
		if(real.length === 1) {
			text.textContent = `${real[0].displayName || real[0].name} (@${real[0].name}) is no longer on your friends list.`
		} else {
			text.textContent = `${real.length} people are no longer on your friends list.`
		}
		
		const link = document.createElement("a")
		link.href = "/users/friends"
		link.textContent = "See who"
		
		const close = document.createElement("button")
		close.type = "button"
		close.setAttribute("aria-label", "Dismiss")
		close.textContent = "×"
		close.addEventListener("click", () => el.remove())
		
		el.append(text, link, close)
		document.body.append(el)
		setTimeout(() => el.remove(), 15000)
	},
	
	// ---------- popout on the Friends page
	
	timeAgo(ms) {
		const mins = Math.max(0, Math.round((Date.now() - ms) / 60000))
		if(mins < 2) { return "just now" }
		if(mins < 60) { return `${mins} minutes ago` }
		const hours = Math.round(mins / 60)
		if(hours < 48) { return `${hours} hour${hours === 1 ? "" : "s"} ago` }
		const days = Math.round(hours / 24)
		return `${days} days ago`
	},
	
	findAnchor() {
		const label = /^\s*friends?\s*\(\s*[\d,]+\+?\s*\)\s*$/i
		
		for(const el of document.body.querySelectorAll("h1, h2, h3, h4, h5, span, a, p, li, div, button")) {
			if(el.closest(".btr-rf-panel, .btr-fh-btn, .btr-fr-overlay, .btr-fr-launch") || el.childElementCount > 3) { continue }
			if(el.textContent.length > 40 || !label.test(el.textContent)) { continue }
			if(!el.getClientRects().length) { continue }
			
			let best = el
			while(best.childElementCount === 1 && label.test(best.firstElementChild.textContent)) { best = best.firstElementChild }
			return best
		}
		
		return null
	},
	
	// The search box on the Friends page; the button sits just to its left
	findSearch() {
		for(const input of document.querySelectorAll("input")) {
			if(input.closest(".btr-rf-panel, .btr-fh-btn")) { continue }
			if(!/search\s+friends/i.test(input.placeholder || input.getAttribute("aria-label") || "")) { continue }
			if(input.getClientRects().length) { return input }
		}
		return null
	},
	
	placeButton() {
		const button = this.button
		if(!button) { return }
		
		const input = this.findSearch()
		
		if(!input) {
			button.style.display = "none"
			this.closePanel()
			return
		}
		
		// Use the outer box of the search field (the rounded frame around the input)
		let frame = input
		for(let up = input.parentElement, i = 0; up && i < 4; up = up.parentElement, i++) {
			const box = up.getBoundingClientRect()
			if(box.width > 460 || box.height > 64) { break }
			frame = up
		}
		const r = frame.getBoundingClientRect()
		
		button.style.display = ""
		button.style.height = `${Math.round(r.height)}px`
		button.style.top = `${Math.round(r.top)}px`
		button.style.left = `${Math.round(Math.max(8, r.left - button.offsetWidth - 10))}px`
		
		if(this.panel) { this.positionPanel() }
	},
	
	syncUi() {
		if(!this.enabled) {
			this.observer?.disconnect()
			this.observer = null
			clearInterval(this.placeTimer)
			this.button?.remove()
			this.button = null
			this.closePanel()
			return
		}
		
		if(this.button) { return }
		
		const button = document.createElement("button")
		button.type = "button"
		button.className = "btr-fh-btn"
		button.title = "Friends who may have removed you (BTRoblox²)"
		button.innerHTML = `<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="M3 12a9 9 0 1 0 3-6.7M3 4v5h5M12 7v5l3 2"/></svg><span>Friend history</span><span class="btr-rf-badge" hidden></span>`
		button.addEventListener("click", () => this.panel ? this.closePanel() : this.openPanel())
		
		this.button = button
		document.body.append(button)
		this.placeButton()
		this.refreshUi()
		this.check() // look right away when the Friends page opens
		
		let timer = null
		this.observer = new MutationObserver(() => {
			if(timer) { return }
			timer = setTimeout(() => { timer = null; this.placeButton() }, 700)
		})
		this.observer.observe(document.body, { childList: true, subtree: true })
		this.placeTimer = setInterval(() => this.placeButton(), 600)
		window.addEventListener("resize", () => this.placeButton())
		window.addEventListener("scroll", () => this.placeButton(), true)
		
		this.onOutside = ev => {
			if(this.panel && !ev.target.closest?.(".btr-rf-panel, .btr-fh-btn")) { this.closePanel() }
		}
		document.addEventListener("pointerdown", this.onOutside, true)
		document.addEventListener("keydown", ev => { if(ev.key === "Escape") { this.closePanel() } }, true)
	},
	
	initUi() {
		if(window !== window.top) { return }
		this.syncUi()
		
		SETTINGS.onChange((value, isDefault, path) => {
			if(path === "friends.removedAlerts") { this.syncUi() }
		})
	},
	
	async refreshUi() {
		if(!this.button) { return }
		
		const mine = await this.getMine()
		const unseen = (mine?.removed || []).filter(x => !x.seen && x.state === "removed").length
		const badge = this.button.querySelector(".btr-rf-badge")
		
		badge.hidden = !unseen
		badge.textContent = unseen > 99 ? "99+" : String(unseen)
		this.placeButton() // the badge changes the button's width
		
		if(this.panel) { this.renderPanel(mine) }
	},
	
	positionPanel() {
		const panel = this.panel, button = this.button
		if(!panel || !button) { return }
		
		const rect = button.getBoundingClientRect()
		const width = Math.min(380, window.innerWidth - 24)
		
		panel.style.width = `${width}px`
		panel.style.left = `${Math.max(12, Math.min(Math.round(rect.left), window.innerWidth - width - 12))}px`
		panel.style.top = `${Math.round(rect.bottom + 8)}px`
		panel.style.transformOrigin = "top left"
		panel.style.maxHeight = `${Math.max(240, window.innerHeight - rect.bottom - 24)}px`
	},
	
	async openPanel() {
		if(this.panel) { return }
		
		const panel = document.createElement("div")
		panel.className = "btr-rf-panel btr-fh-panel"
		panel.setAttribute("role", "dialog")
		panel.setAttribute("aria-label", "Friend history")
		document.body.append(panel)
		this.panel = panel
		
		this.positionPanel()
		
		const mine = await this.getMine()
		this.renderPanel(mine)
		
		// everything shown has now been seen
		if((mine?.removed || []).some(x => !x.seen)) {
			await this.update(m => { for(const entry of m.removed) { entry.seen = true } })
			this.refreshBadgeOnly()
		}
	},
	
	async refreshBadgeOnly() {
		const badge = this.button?.querySelector(".btr-rf-badge")
		if(badge) { badge.hidden = true }
	},
	
	closePanel() {
		this.panel?.remove()
		this.panel = null
	},
	
	renderPanel(mine) {
		const panel = this.panel
		if(!panel) { return }
		
		const removed = (mine?.removed || []).filter(x => x.state === "removed")
		
		const header = document.createElement("div")
		header.className = "btr-fh-header"
		
		const titles = document.createElement("div")
		const title = document.createElement("div")
		title.className = "btr-fh-title"
		title.textContent = "Friend history"
		const sub = document.createElement("div")
		sub.className = "btr-fh-sub"
		sub.textContent = removed.length ? `${removed.length} ${removed.length === 1 ? "person" : "people"} may have removed you` : "Friends who may have removed you"
		sub.title = "Roblox doesn't say who ended a friendship. If you removed someone yourself, use the ✕ to take them off the list."
		titles.append(title, sub)
		
		const checkBtn = document.createElement("button")
		checkBtn.type = "button"
		checkBtn.className = "btr-fh-ghost"
		checkBtn.textContent = "Check now"
		checkBtn.addEventListener("click", async () => {
			checkBtn.disabled = true
			checkBtn.textContent = "Checking…"
			await this.check(true)
			checkBtn.textContent = "Checked ✓"
			setTimeout(() => { checkBtn.disabled = false; checkBtn.textContent = "Check now" }, 8000)
		})
		
		header.append(titles, checkBtn)
		
		const list = document.createElement("div")
		list.className = "btr-rf-list btr-fh-list"
		for(const entry of removed) { list.append(this.makeRow(entry)) }
		
		const empty = document.createElement("div")
		empty.className = "btr-fh-empty"
		empty.hidden = removed.length > 0
		
		if(!mine?.friends) {
			empty.innerHTML = "<b>Getting your friends list…</b><span>Anyone who leaves it from now on will show up here.</span>"
		} else {
			const since = new Date(mine.startedAt || Date.now()).toLocaleDateString()
			const count = Object.keys(mine.friends).length
			empty.innerHTML = `<b>Nobody has removed you</b><span>Watching ${count.toLocaleString()} friends since ${since}.</span>`
		}
		
		const foot = document.createElement("div")
		foot.className = "btr-fh-foot"
		
		if(removed.length) {
			const clear = document.createElement("button")
			clear.type = "button"
			clear.className = "btr-fh-ghost"
			clear.textContent = "Clear list"
			clear.addEventListener("click", async () => {
				await this.update(m => { m.removed = (m.removed || []).filter(x => x.state !== "removed") })
				this.refreshUi()
			})
			foot.append(clear)
		}
		
		panel.replaceChildren(header, list, empty, foot)
		this.loadThumbs(list)
	},
	
	makeRow(entry) {
		const row = document.createElement("div")
		row.className = "btr-rf-row btr-fh-row"
		row.dataset.userId = entry.id
		
		const img = document.createElement("img")
		img.className = "btr-rf-avatar"
		img.alt = ""
		
		const info = document.createElement("div")
		info.className = "btr-rf-info"
		
		const name = document.createElement("a")
		name.className = "btr-rf-name"
		name.href = `/users/${encodeURIComponent(entry.id)}/profile`
		name.textContent = entry.displayName || entry.name || entry.id
		
		const user = document.createElement("div")
		user.className = "btr-rf-user"
		user.textContent = entry.name ? `@${entry.name}` : `User ${entry.id}`
		
		const when = document.createElement("div")
		when.className = "btr-rf-when"
		when.textContent = `Noticed ${this.timeAgo(entry.at)}`
		when.title = new Date(entry.at).toLocaleString()
		
		info.append(name, user, when)
		
		const dismiss = document.createElement("button")
		dismiss.type = "button"
		dismiss.className = "btr-fh-x"
		dismiss.textContent = "✕"
		dismiss.setAttribute("aria-label", "I removed them")
		dismiss.title = "I removed them myself, take them off the list"
		dismiss.addEventListener("click", async () => {
			await this.update(m => { m.removed = m.removed.filter(x => x.id !== entry.id) })
			this.refreshUi()
		})
		
		row.append(img, info, dismiss)
		return row
	},
	
	loadThumbs(list) {
		for(const img of list.querySelectorAll("img.btr-rf-avatar:not([data-requested])")) {
			img.dataset.requested = "1"
			const id = img.closest(".btr-rf-row").dataset.userId
			
			RobloxApi.thumbnails.getAvatarHeadshots.batch(id).then(json => {
				const url = json?.data?.find(x => String(x.targetId) === id)?.imageUrl
				if(url) { img.src = url }
			}).catch(() => {})
		}
	}
}
