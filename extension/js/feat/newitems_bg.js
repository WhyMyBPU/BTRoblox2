"use strict"

// Checks Roblox's own catalog for new or changed limited/off-sale items in the background,
// so it works without a Roblox tab being open. Results are saved to storage for the sidebar list.

const NewItemsBg = {
	KEY: "btrNewItems",
	PREFS: "btrNewItemsPrefs",
	ALARM: "btrNewItemsCheck",
	MAX_NEW: 8,
	MAX_ITEMS: 20,
	running: false,
	
	get(key) { return new Promise(resolve => chrome.storage.local.get([key], d => resolve(d?.[key]))) },
	set(obj) { return new Promise(resolve => chrome.storage.local.set(obj, resolve)) },
	
	classify(item) {
		const restrictions = Array.isArray(item.itemRestrictions) ? item.itemRestrictions : []
		const status = Array.isArray(item.itemStatus) ? item.itemStatus.join(" ") : ""
		return {
			l: restrictions.some(v => /limited|collectible/i.test(String(v))),
			o: /off\s*sale/i.test(String(item.priceStatus ?? "")) || /off\s*sale/i.test(status)
		}
	},
	
	// Roblox only accepts a few page sizes (10, 28, 30), so use 30 and read two pages
	async fetchList(sortType) {
		const items = []
		let cursor = ""
		
		for(let page = 0; page < 2; page++) {
			const params = { creatorTargetId: 1, creatorType: "User", includeNotForSale: "true", sortType, limit: 30 }
			if(cursor) { params.cursor = cursor }
			
			const res = await fetch(`https://catalog.roblox.com/v1/search/items/details?${new URLSearchParams(params)}`, { credentials: "include", cache: "no-store" })
			if(!res.ok) {
				if(page > 0) { break }
				throw new Error(`HTTP ${res.status}`)
			}
			
			const json = await res.json()
			items.push(...(Array.isArray(json?.data) ? json.data : []).filter(i => Number.isSafeInteger(i?.id)))
			
			cursor = json?.nextPageCursor || ""
			if(!cursor) { break }
		}
		
		return items
	},
	
	async check() {
		if(this.running) { return }
		this.running = true
		
		try {
			const prefs = (await this.get(this.PREFS)) || {}
			if(prefs.enabled === false) { return }
			
			const updated = await this.fetchList(3)
			let published = []
			try { published = await this.fetchList(6) } catch(ex) {}
			
			const newest = new Set((published.length ? published : updated.slice(0, 40)).map(i => i.id))
			const all = new Map()
			for(const i of [...updated, ...published]) { all.set(i.id, i) }
			if(!all.size) { return }
			
			const state = (await this.get(this.KEY)) || { ready: false, sig: {}, items: [] }
			state.sig ||= {}
			state.items ||= []
			
			const events = []
			
			for(const item of all.values()) {
				const cur = this.classify(item)
				const prev = state.sig[item.id]
				const kinds = []
				
				if(!prev) {
					if(newest.has(item.id)) {
						if(cur.l) { kinds.push("limited") }
						if(cur.o) { kinds.push("offsale") }
					}
				} else {
					if(prev.o && !cur.o) { kinds.push("onsale"); if(cur.l) { kinds.push("limited") } }
					else if(!prev.l && cur.l) { kinds.push("limited") }
					else if(!prev.o && cur.o) { kinds.push("offsale") }
				}
				
				state.sig[item.id] = { l: cur.l ? 1 : 0, o: cur.o ? 1 : 0 }
				if(kinds.length) { events.push({ item, kinds }) }
			}
			
			const added = []
			
			if(state.ready && events.length <= this.MAX_NEW + 4) {
				for(const { item, kinds } of events.reverse()) {
					const entry = { id: item.id, name: String(item.name || `Item ${item.id}`), kinds, at: Date.now(), unread: true }
					state.items.unshift(entry)
					added.push(entry)
				}
			}
			
			state.ready = true
			state.items = state.items.slice(0, this.MAX_ITEMS)
			
			const ids = Object.keys(state.sig)
			if(ids.length > 800) { for(const id of ids.slice(0, ids.length - 800)) { delete state.sig[id] } }
			
			state.checkedAt = Date.now()
			await this.set({ [this.KEY]: state })
			
			this.notify(added, prefs)
		} catch(ex) {
			console.warn("[BTRoblox²] new item check failed", ex)
		} finally {
			this.running = false
		}
	},
	
	notify(added, prefs) {
		if(!added.length || !chrome.notifications || prefs.desktop === false) { return }
		
		const wanted = added.filter(e =>
			(e.kinds.includes("limited") && prefs.limited !== false) ||
			(e.kinds.includes("offsale") && prefs.offsale !== false) ||
			(e.kinds.includes("onsale") && (prefs.limited !== false || prefs.offsale !== false))
		)
		if(!wanted.length) { return }
		
		const label = e => e.kinds.includes("onsale") ? "now on sale" : e.kinds.includes("limited") ? "limited" : "off-sale"
		
		try {
			chrome.notifications.create("btr-newitem-" + wanted[0].id, {
				type: "basic",
				iconUrl: chrome.runtime.getURL("res/icon_96.png"),
				title: wanted.length === 1 ? "New Roblox item" : `${wanted.length} new Roblox items`,
				message: wanted.slice(0, 3).map(e => `${e.name} (${label(e)})`).join("\n")
			})
		} catch(ex) {}
	}
}

chrome.alarms?.create(NewItemsBg.ALARM, { delayInMinutes: 1, periodInMinutes: 5 })
chrome.alarms?.onAlarm.addListener(alarm => { if(alarm.name === NewItemsBg.ALARM) { NewItemsBg.check() } })
chrome.notifications?.onClicked.addListener(id => {
	if(id.startsWith("btr-newitem-")) {
		chrome.tabs.create({ url: `https://www.roblox.com/catalog/${id.slice(12)}` })
		chrome.notifications.clear(id)
	}
})
chrome.runtime.onStartup.addListener(() => NewItemsBg.check())
setTimeout(() => NewItemsBg.check(), 4000)

contentScript.listen("btrCheckNewItems", (_, respond) => {
	NewItemsBg.check().then(() => respond(true))
})
