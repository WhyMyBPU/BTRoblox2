"use strict"

// Remembers when your friends were last online and (optionally) alerts you when chosen friends come online.
// Runs in the background so it works without a Roblox tab open.

const FriendSeenBg = {
	KEY: "btrFriendSeen",
	ALARM: "btrFriendSeenCheck",
	running: false,
	
	get(key) { return new Promise(resolve => chrome.storage.local.get([key], d => resolve(d?.[key]))) },
	set(obj) { return new Promise(resolve => chrome.storage.local.set(obj, resolve)) },
	
	settings() {
		return new Promise(resolve => SETTINGS.load(() => resolve({
			seen: SETTINGS.get("friends.lastSeen") !== false,
			alerts: SETTINGS.get("friends.onlineAlerts") === true
		})))
	},
	
	async check() {
		if(this.running) { return }
		this.running = true
		
		try {
			const prefs = await this.settings()
			if(!prefs.seen) { return }
			
			const meRes = await fetch("https://users.roblox.com/v1/users/authenticated", { credentials: "include", cache: "no-store" })
			if(!meRes.ok) { return }
			const me = await meRes.json()
			if(!me?.id) { return }
			
			const list = await RobloxApi.friends.getFriends(me.id)
			const friends = Array.isArray(list?.data) ? list.data.filter(f => f?.id) : null
			if(!friends?.length) { return }
			
			const state = (await this.get(this.KEY)) || {}
			if(state.userId !== me.id) { state.userId = me.id; state.friends = {}; state.watched = []; state.ready = false }
			state.friends ||= {}
			state.watched ||= []
			
			const presence = []
			for(let i = 0; i < friends.length; i += 100) {
				const res = await RobloxApi.presence.getPresence(friends.slice(i, i + 100).map(f => f.id))
				if(Array.isArray(res?.userPresences)) { presence.push(...res.userPresences) }
			}
			if(!presence.length) { return }
			
			const byId = new Map(presence.map(p => [p.userId, p]))
			const now = Date.now()
			const alerts = []
			const next = {}
			
			for(const f of friends) {
				const p = byId.get(f.id)
				const prev = state.friends[f.id]
				const entry = { n: String(f.name ?? ""), d: String(f.displayName ?? f.name ?? ""), t: prev?.t ?? 0, seen: prev?.seen ?? 0, loc: prev?.loc || "" }
				
				if(p) {
					entry.t = p.userPresenceType ?? 0
					entry.loc = String(p.lastLocation || "")
					const last = p.lastOnline ? Date.parse(p.lastOnline) : 0
					
					if(entry.t > 0) { entry.seen = now }
					else if(last && last > entry.seen) { entry.seen = last }
					
					if(state.ready && (prev?.t ?? 0) === 0 && entry.t > 0 && state.watched.includes(f.id)) { alerts.push({ id: f.id, entry }) }
				}
				
				next[f.id] = entry
			}
			
			state.friends = next
			state.ready = true
			state.checkedAt = now
			state.watched = state.watched.filter(id => next[id])
			await this.set({ [this.KEY]: state })
			
			if(prefs.alerts) { this.notify(alerts) }
		} catch(ex) {
			console.warn("[BTRoblox²] friend check failed", ex)
		} finally {
			this.running = false
		}
	},
	
	notify(alerts) {
		if(!alerts.length || !chrome.notifications) { return }
		
		for(const { id, entry } of alerts.slice(0, 3)) {
			const text = entry.t === 2 ? `is playing${entry.loc ? `: ${entry.loc}` : ""}` : entry.t === 3 ? "is in Roblox Studio" : "is now online"
			try {
				chrome.notifications.create(`btr-friend-${id}`, {
					type: "basic",
					iconUrl: chrome.runtime.getURL("res/icon_96.png"),
					title: entry.d || entry.n,
					message: `${entry.d || entry.n} ${text}`
				})
			} catch(ex) {}
		}
	}
}

chrome.alarms?.create(FriendSeenBg.ALARM, { delayInMinutes: 2, periodInMinutes: 5 })
chrome.alarms?.onAlarm.addListener(alarm => { if(alarm.name === FriendSeenBg.ALARM) { FriendSeenBg.check() } })
chrome.notifications?.onClicked.addListener(id => {
	if(id.startsWith("btr-friend-")) {
		chrome.tabs.create({ url: `https://www.roblox.com/users/${id.slice(11)}/profile` })
		chrome.notifications.clear(id)
	}
})
setTimeout(() => FriendSeenBg.check(), 6000)

contentScript.listen("btrCheckFriendSeen", (_, respond) => {
	FriendSeenBg.check().then(() => respond(true))
})

// Profile pages ask here for someone's presence, because the background is not limited by the page's own request rules
contentScript.listen("btrGetPresence", (userIds, respond) => {
	RobloxApi.presence.getPresence(userIds).then(res => respond(res || null)).catch(() => respond(null))
})
