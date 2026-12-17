"use strict"

// Warns (only when RoSeal is also running) that the two extensions overlap. RoSeal is no longer maintained.

const RosealWarning = {
	KEY: "btrRosealWarning",
	banner: null,
	checks: 0,
	timer: 0,
	
	// RoSeal marks <html> with data-rosealfe-* attributes and uses roseal-* class names
	detected() {
		const root = document.documentElement
		if(!root) { return false }
		
		for(const attr of root.attributes) {
			if(attr.name.startsWith("data-rosealfe-") || attr.name.startsWith("data-roseal-")) { return true }
		}
		
		return !!document.querySelector('[class*="roseal-"], [data-roseal-export]')
	},
	
	start() {
		if(window !== window.top) { return }
		
		let enabled = true
		try { enabled = SETTINGS.get("general.rosealWarning") !== false } catch(ex) {}
		if(!enabled) { return }
		
		chrome.storage.local.get([this.KEY], data => {
			if(data?.[this.KEY]?.dismissed) { return }
			
			// RoSeal adds its markers a moment after the page starts, so look for a while
			const look = () => {
				if(this.detected()) { this.show(); return }
				if(++this.checks < 15) { this.timer = setTimeout(look, 2000) }
			}
			
			look()
		})
	},
	
	show() {
		if(this.banner?.isConnected || !document.body) { return }
		
		const el = (tag, cls, text) => {
			const e = document.createElement(tag)
			if(cls) { e.className = cls }
			if(text != null) { e.textContent = text }
			return e
		}
		
		const banner = el("div", "btr-roseal-warning")
		banner.setAttribute("role", "alert")
		banner.append(
			el("div", "btr-rw-title", "BTRoblox² and RoSeal are both running"),
			el("div", "btr-rw-text", "They overlap on several features (avatar search, friends, servers, navigation and more), which can cause doubled or broken features. RoSeal is no longer being updated, so we recommend turning it off. In Firefox, open Add-ons and Themes (about:addons) and disable RoSeal.")
		)
		
		const row = el("div", "btr-rw-actions")
		const later = el("button", "", "Remind me later")
		const never = el("button", "btr-rw-never", "Don't show again")
		later.type = never.type = "button"
		later.addEventListener("click", () => banner.remove())
		never.addEventListener("click", () => {
			chrome.storage.local.set({ [this.KEY]: { dismissed: true } })
			banner.remove()
		})
		row.append(later, never)
		banner.append(row)
		
		document.body.append(banner)
		this.banner = banner
	}
}

if(document.readyState === "loading") {
	document.addEventListener("DOMContentLoaded", () => SETTINGS.load(() => RosealWarning.start()))
} else {
	SETTINGS.load(() => RosealWarning.start())
}
