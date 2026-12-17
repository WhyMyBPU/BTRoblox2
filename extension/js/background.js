"use strict"

// Service worker wont run on browser startup unless these have listeners

chrome.runtime.onStartup.addListener(() => {})
chrome.runtime.onInstalled.addListener(() => {})

//

const contentScript = {
	listenersByName: [],
	ports: [],
	
	onPortAdded(port) {
		this.ports.push(port)

		port.onMessage.addListener(msg => this.onPortMessage(port, msg))
		port.onDisconnect.addListener(() => this.onPortRemoved(port))
	},
	
	onPortRemoved(port) {
		const index = this.ports.indexOf(port)
		if(index !== -1) { this.ports.splice(index, 1) }
	},

	onPortMessage(port, msg) {
		const listener = this.listenersByName[msg.name]

		if(!listener) {
			throw new Error(`Received unknown message ${msg.name}`)
		}

		let final = false

		const respond = (response, hasMore) => {
			if(!final && "id" in msg) {
				final = !(hasMore === true)

				port.postMessage({
					id: msg.id,
					data: response,
					final
				})
			}
		}

		respond.cancel = () => {
			if(!final && "id" in msg) {
				final = true
				port.postMessage({ id: msg.id, final, cancel: true })
			}
		}

		listener(msg.data, respond, port)
	},
	
	listen(name, callback) {
		if(typeof name === "object") {
			for(const [key, fn] of Object.entries(name)) {
				this.listen(key, fn)
			}
			return
		}

		if(!this.listenersByName[name]) {
			this.listenersByName[name] = callback
		} else {
			console.warn(`Listener '${name}' already exists`)
		}
	}
}

chrome.runtime.onConnect.addListener(port => contentScript.onPortAdded(port))

//

const getRequiredPermissions = () => {
	const manifest = chrome.runtime.getManifest()
	
	return {
		origins: [
			...(IS_MANIFEST_V3 ? manifest.host_permissions : manifest.permissions.filter(x => x.includes("://"))),
			...manifest.content_scripts[0].matches
		]
	}
}

const browserAction = IS_MANIFEST_V3 ? chrome.action : chrome.browserAction

const openSettingsInNewTab = () => chrome.tabs.create({ url: "https://www.roblox.com/home?btr_settings_open=true" })

browserAction.onClicked.addListener(tab => {
	// Only ask for permissions when something is actually missing
	try {
		const needed = getRequiredPermissions()
		chrome.permissions.contains(needed, has => {
			void chrome.runtime.lastError
			if(!has) { chrome.permissions.request(needed, () => { void chrome.runtime.lastError }) }
		})
	} catch(ex) { console.warn("[BTRoblox²] permission check failed", ex) }
	
	const onRoblox = /^https:\/\/([^/]+\.)?roblox\.com\//i.test(tab.url || "")
	
	// 1. Ask the page's content script to open the settings window (no reload)
	chrome.tabs.sendMessage(tab.id, { btrOpenSettings: true }, response => {
		if(!chrome.runtime.lastError && response === true) { return }
		
		// 2. Older route: run a small script in the page
		try {
			chrome.scripting.executeScript({
				target: { tabId: tab.id },
				func: () => {
					if(typeof SettingsModal !== "undefined" && SettingsModal.enabled) {
						SettingsModal.openSafe()
						return true
					}
				}
			}, results => {
				void chrome.runtime.lastError
				if(results?.[0]?.result === true) { return }
				
				// 3. Not on Roblox: open a Roblox tab with settings showing. On Roblox, never reload the page, just say what is wrong.
				if(!onRoblox) { openSettingsInNewTab(); return }
				
				try {
					chrome.scripting.executeScript({
						target: { tabId: tab.id },
						func: () => {
							const box = document.createElement("div")
							box.style.cssText = "position:fixed;top:70px;left:50%;transform:translateX(-50%);z-index:2147483000;max-width:560px;padding:12px 16px;border-radius:10px;background:#7a1717;color:#fff;font:13px/1.4 sans-serif;box-shadow:0 6px 24px rgba(0,0,0,.5);cursor:pointer"
							box.textContent = "BTRoblox² isn't running on this page yet. Reload the page once, then click the button again. (click to dismiss)"
							box.addEventListener("click", () => box.remove())
							document.body.append(box)
							setTimeout(() => box.remove(), 12000)
						}
					}, () => void chrome.runtime.lastError)
				} catch(ex) {}
			})
		} catch(ex) {
			if(!onRoblox) { openSettingsInNewTab() }
		}
	})
})

contentScript.listen({
	async checkPermissions(_, respond) {
		// Can't check all at once because it doesn't handle overlapping permissions properly.
		// i.e. checking for both *.roblox.com and www.roblox.com will return true even if
		// we don't have www.roblox.com permission (which we explicitly need on Chrome to
		// disable extension click-to-enable functionality).
		
		for(const host of getRequiredPermissions().origins) {
			const contains = await new Promise(resolve => chrome.permissions.contains({ origins: [host] }, resolve))
			if(!contains) { return respond(false) }
		}
		
		respond(true)
	},
	
	requestPermissions(_, respond) {
		chrome.permissions.request(getRequiredPermissions(), respond)
	},
	
	// Ask the browser to look for a newer version of this add-on and install it
	requestUpdate(_, respond) {
		try {
			const api = typeof browser !== "undefined" ? browser : chrome
			Promise.resolve(api.runtime.requestUpdateCheck())
				.then(result => respond({ status: result?.status || String(result), version: result?.version || result?.details?.version || "" }))
				.catch(() => respond({ status: "error" }))
		} catch(ex) { respond({ status: "error" }) }
	}
})