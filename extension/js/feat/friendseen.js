"use strict"

// "Last seen" panel on the Friends page, with a bell to get an alert when a friend comes online.

const FriendSeen = {
	KEY: "btrFriendSeen",
	button: null,
	panel: null,
	state: null,
	
	get enabled() { try { return SETTINGS.get("friends.lastSeen") !== false } catch(ex) { return false } },
	
	ago(ms) {
		if(!ms) { return "unknown" }
		const s = Math.max(0, Math.floor((Date.now() - ms) / 1000))
		if(s < 90) { return "just now" }
		if(s < 3600) { return `${Math.floor(s / 60)}m ago` }
		if(s < 86400) { return `${Math.floor(s / 3600)}h ago` }
		if(s < 86400 * 60) { return `${Math.floor(s / 86400)}d ago` }
		return `${Math.floor(s / 86400 / 30)}mo ago`
	},
	
	load() { return new Promise(resolve => chrome.storage.local.get([this.KEY], d => resolve(this.state = d?.[this.KEY] || null))) },
	
	init() {
		if(window !== window.top) { return }
		
		chrome.storage.onChanged.addListener((changes, area) => {
			if(area === "local" && changes[this.KEY]) {
				this.state = changes[this.KEY].newValue || null
				if(this.panel) { this.render() }
			}
		})
		
		// The Last seen button is gone from the Friends page. The background check keeps running,
		// and last online now shows on each profile.
		const sync = () => {
			if(!this.enabled) { return }
			try { backgroundScript.send("btrCheckFriendSeen") } catch(ex) {}
		}
		
		sync()
		SETTINGS.onChange("friends.lastSeen", sync)
	},
	
	// Sits to the right of the Removed friends button
	place() {
		const b = this.button
		if(!b) { return }
		
		const rf = document.querySelector(".btr-rf-launch:not(.btr-fs-launch)")
		const r = rf?.getBoundingClientRect()
		
		if(r && r.width) {
			b.style.display = ""
			b.style.left = `${Math.round(Math.max(8, r.left - b.offsetWidth - 8))}px`
			b.style.top = `${Math.round(r.top)}px`
		} else {
			const head = [...document.querySelectorAll("h1, h2")].find(h => /friends|connections/i.test(h.textContent))
			const hr = head?.getBoundingClientRect()
			if(!hr) { b.style.display = "none"; return }
			b.style.display = ""
			b.style.left = `${Math.round(hr.right + 150)}px`
			b.style.top = `${Math.round(hr.top)}px`
		}
		
		if(this.panel) { this.positionPanel() }
	},
	
	positionPanel() {
		const p = this.panel, r = this.button?.getBoundingClientRect()
		if(!p || !r) { return }
		const w = Math.min(380, window.innerWidth - 24)
		p.style.width = `${w}px`
		p.style.left = `${Math.max(12, Math.min(Math.round(r.left), window.innerWidth - w - 12))}px`
		p.style.top = `${Math.round(r.bottom + 8)}px`
		p.style.maxHeight = `${Math.max(240, window.innerHeight - r.bottom - 24)}px`
	},
	
	async openPanel() {
		if(this.panel) { return }
		const p = document.createElement("div")
		p.className = "btr-rf-panel btr-fs-panel"
		document.body.append(p)
		this.panel = p
		this.positionPanel()
		await this.load()
		this.render()
		try { backgroundScript.send("btrCheckFriendSeen") } catch(ex) {}
	},
	
	closePanel() { this.panel?.remove(); this.panel = null },
	
	toggleWatch(id) {
		this.load().then(state => {
			state ||= {}
			const w = new Set(state.watched || [])
			w.has(id) ? w.delete(id) : w.add(id)
			state.watched = [...w]
			chrome.storage.local.set({ [this.KEY]: state })
		})
	},
	
	render() {
		const p = this.panel
		if(!p) { return }
		
		const el = (tag, cls, text) => { const e = document.createElement(tag); if(cls) { e.className = cls }; if(text != null) { e.textContent = text }; return e }
		const list = Object.entries(this.state?.friends || {})
		
		p.replaceChildren(el("div", "btr-rf-title", "Last seen"))
		
		let alertsOn = false
		try { alertsOn = SETTINGS.get("friends.onlineAlerts") === true } catch(ex) {}
		
		p.append(el("div", "btr-rf-sub", list.length
			? `Checked ${this.ago(this.state.checkedAt)}. ${alertsOn ? "Tap the bell to get an alert when a friend comes online." : "Turn on \"Online Alerts for Chosen Friends\" in settings to use the bell."}`
			: "Checking your friends... this can take a moment the first time."))
		
		list.sort((a, b) => (b[1].t > 0) - (a[1].t > 0) || b[1].seen - a[1].seen)
		const watched = new Set(this.state?.watched || [])
		
		for(const [id, f] of list.slice(0, 300)) {
			const row = el("div", "btr-fs-row")
			const name = el("a", "btr-fs-name", f.d || f.n)
			name.href = `https://www.roblox.com/users/${id}/profile`
			
			const status = f.t === 2 ? `Playing${f.loc ? `: ${f.loc}` : ""}` : f.t === 3 ? "In Studio" : f.t === 1 ? "Online" : `Seen ${this.ago(f.seen)}`
			const st = el("span", "btr-fs-status" + (f.t > 0 ? " on" : ""), status)
			
			const bell = el("button", "btr-fs-bell" + (watched.has(+id) ? " on" : ""), "🔔")
			bell.type = "button"
			bell.title = "Alert me when this friend comes online"
			bell.addEventListener("click", () => this.toggleWatch(+id))
			
			row.append(name, st, bell)
			p.append(row)
		}
	}
}


// "Last online" on a person's profile, next to their follower counts
const ProfileLastOnline = {
	text: "",
	title: "",
	observer: null,
	timer: 0,
	token: 0,
	
	stop() {
		this.token++
		document.querySelectorAll(".btr-last-online-bell").forEach(el => el.remove())
		this.observer?.disconnect()
		this.observer = null
		clearTimeout(this.timer)
		document.querySelectorAll(".btr-last-online").forEach(el => el.remove())
	},
	
	async start(userId) {
		this.stop()
		const token = this.token
		
		if(!userId || SETTINGS.get("friends.profileLastOnline") === false) { return }
		
		try {
			const me = await resolveLoggedInUserId()
			if(!me || me === userId || token !== this.token) { return }
			
			let res = await new Promise(resolve => {
				const timer = setTimeout(() => resolve(null), 5000)
				try { backgroundScript.send("btrGetPresence", [userId], r => { clearTimeout(timer); resolve(r) }) }
				catch(ex) { clearTimeout(timer); resolve(null) }
			})
			if(!res?.userPresences) { try { res = await RobloxApi.presence.getPresence([userId]) } catch(ex) {} }
			const p = res?.userPresences?.[0]
			if(token !== this.token) { return }
			
			let when = p?.lastOnline ? Date.parse(p.lastOnline) : 0
			if(when && new Date(when).getFullYear() < 2006) { when = 0 } // Roblox sends a blank date when it is hidden
			
			if(p?.userPresenceType === 2) { this.text = `Playing now${p.lastLocation ? `: ${p.lastLocation}` : ""}` }
			else if(p?.userPresenceType === 3) { this.text = "Online now (in Studio)" }
			else if(p?.userPresenceType === 1) { this.text = "Online now" }
			else if(when) { this.text = `Last online ${FriendSeen.ago(when)}` }
			else {
				// Fall back to what the background check remembered for friends
				const state = await new Promise(resolve => chrome.storage.local.get(["btrFriendSeen"], d => resolve(d?.btrFriendSeen || null)))
				const seen = state?.friends?.[userId]?.seen
				if(seen) {
					this.text = `Last online ${FriendSeen.ago(seen)}`
					when = seen
				} else {
					// Roblox hides this for people whose privacy settings don't share it, so say so instead of showing nothing
					this.text = p ? "Last online: hidden by Roblox for this user" : "Last online: couldn't load"
				}
			}
			
			this.userId = userId
			const fs = await FriendSeen.load()
			this.isFriend = !!fs?.friends?.[userId]
			this.watched = (fs?.watched || []).includes(userId)
			
			this.title = when ? new Date(when).toLocaleString([], { dateStyle: "long", timeStyle: "short" }) : ""
			if(token !== this.token) { return }
			
			this.place()
			this.observer = new MutationObserver(() => {
				clearTimeout(this.timer)
				this.timer = setTimeout(() => this.place(), 200)
			})
			this.observer.observe(document.body, { childList: true, subtree: true })
		} catch(ex) { console.error("BTR last online", ex) }
	},
	
	findRow() {
		const header = document.querySelector(".user-profile-header, .profile-header, [class*='profile-header']")
		if(!header) { return null }
		
		// the "55 Friends · 454 Followers · 9 Following" line, whatever tag Roblox uses for it
		for(const el of header.querySelectorAll("a, button, span, div")) {
			if(el.children.length > 2) { continue }
			if(/followers?/i.test(el.textContent) && el.textContent.length < 24) { return el.parentElement }
		}
		
		return null
	},
	
	place() {
		const row = this.findRow()
		if(!row) { return }
		
		let el = row.querySelector(".btr-last-online")
		
		if(!el) {
			el = document.createElement("span")
			el.className = "btr-last-online"
			row.append(el)
		}
		
		if(el.textContent !== this.text) { el.textContent = this.text }
		if(el.title !== this.title) { el.title = this.title }
		
		// Friends you can choose to be alerted about, when online alerts are switched on
		let bell = row.querySelector(".btr-last-online-bell")
		
		if(SETTINGS.get("friends.onlineAlerts") && this.isFriend) {
			if(!bell) {
				bell = document.createElement("button")
				bell.type = "button"
				bell.className = "btr-last-online-bell"
				bell.addEventListener("click", () => {
					FriendSeen.toggleWatch(this.userId)
					this.watched = !this.watched
					this.place()
				})
				row.append(bell)
			}
			
			const label = this.watched ? "🔔 Alerts on" : "🔕 Alert me"
			if(bell.textContent !== label) { bell.textContent = label }
			bell.title = this.watched ? "You'll get a notification when they come online. Click to turn off." : "Get a notification when they come online"
		} else {
			bell?.remove()
		}
	}
}
