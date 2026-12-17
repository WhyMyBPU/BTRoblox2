"use strict"

const DEFAULT_SETTINGS = {
	_version: 2,
	general: {
		theme: { value: "default", validValues: ["default", "simblk", "sky", "red"] },
		themeHotReload: { value: false, hidden: "devOnly" },

		hideAds: { value: false },
		rosealWarning: { value: true },
		hideChat: { value: false },
		smallChatButton: { value: true },
		fastSearch: { value: true },

		robuxToUSDRate: { value: "none", hidden: true },

		hoverPreview: { value: true },
		hoverPreviewMode: { value: "always", validValues: ["always", "never"] },
		previewLayeredClothing: { value: true },
		
		cacheRobuxAmount: { value: true },
		higherRobuxPrecision: { value: true },
		enableContextMenus: { value: true },
		
		fixFirefoxLocalStorageIssue: { value: false },
		experiments: { value: "", hidden: true }
	},
	create: {
		enabled: { value: true, version: 2 },
		assetOptions: { value: false },
		downloadVersion: { value: true }
	},
	friends: {
		uncappedRequests: { value: false },
		removedAlerts: { value: true },
		lastSeen: { value: true },
		profileLastOnline: { value: true },
		onlineAlerts: { value: false }
	},
	
	home: {
		friendsShowUsername: { value: false },
		friendsSecondRow: { value: false },
		friendPresenceLinks: { value: true },
		favoritesAtTop: { value: false },
		continueAtTop: { value: false },
		mergeRecommended: { value: false },
		hideFriendActivity: { value: false },
		instantGameHoverAction: { value: false },
		showRecommendationPlayerCount: { value: true }
	},
	navigation: {
		enabled: { value: true },
		noHamburger: { value: true },
		hidePlusPromo: { value: false },
		elements: { value: "", hidden: true },
		sidebarOrder: { value: "", hidden: true }
	},
	avatar: {
		enabled: { value: true },
		equipCounter: { value: true },
		inventorySearch: { value: true },
		itemHistory: { value: true },
		adjustAccessories: { value: true },
		removeAccessoryLimits: { value: true },
		removeLayeredLimits: { value: true },
		fullRangeBodyColors: { value: true },
		assetRefinement: { value: false }
	},
	catalog: {
		enabled: { value: true },
		showOwnedAssets: { value: false }
	},
	itemdetails: {
		enabled: { value: true },
		itemPreviewer: { value: true },
		itemPreviewerMode: { value: "always", validValues: ["always", "animations", "never"] },

		explorerButton: { value: true },
		downloadButton: { value: true },
		contentButton: { value: true },

		showSales: { value: true },
		showCreatedAndUpdated: { value: true },
		showAvailability: { value: true },

		addOwnersList: { value: true, hidden: true }
	},
	gamedetails: {
		enabled: { value: true },
		showBadgeOwned: { value: true },
		addServerPager: { value: true },
		showServerRegion: { value: "none", validValues: ["none", "ping", "region", "both", "combined"] },
		compactBadgeStats: { value: true }
	},
	groups: {
		enabled: { value: true },
		modifyLayout: { value: true },
	},
	inventory: {
		enabled: { value: true },
		inventoryTools: { value: true },
		search: { value: true },
		itemDates: { value: true }
	},
	profile: {
		enabled: { value: true },
		friendsSecondRow: { value: false },
		friendsShowUsername: { value: false },
		showItemsButton: { value: true },
		gameStatus: { value: true },
		moreButton: { value: true },
		supporterBadges: { value: true },
		layout: { value: "", hidden: true },
		hideRobloxSections: { value: true },
		embedInventoryEnabled: { value: true },
	},
}

for(const list of Object.values(DEFAULT_SETTINGS)) {
	if(list instanceof Object) {
		for(const setting of Object.values(list)) {
			setting.default = true
		}
	}
}

const SETTINGS = {
	_onChangeListeners: [],
	_loadPromise: new Promise(),
	
	firstLoad: false,
	loaded: false,
	
	loadedSettings: JSON.parse(JSON.stringify(
		DEFAULT_SETTINGS,
		(key, value) => (key === "validValues" || key === "hidden" ? undefined : value)
	)),
	
	_save() {
		if(IS_BACKGROUND_PAGE && this.loaded && !this.loadError) {
			STORAGE.set({ settings: this.loadedSettings })
		}
	},
	
	_load(data) {
		if(data && data._version === DEFAULT_SETTINGS._version) {
			for(const [groupName, group] of Object.entries(data)) {
				if(!(group instanceof Object)) { continue }
				
				for(const [settingName, loadedSetting] of Object.entries(group)) {
					const settingPath = `${groupName}.${settingName}`
					const defaultSetting = this._getSetting(settingPath, DEFAULT_SETTINGS)
					
					if(defaultSetting && !loadedSetting.default && loadedSetting.version === defaultSetting.version) {
						this._set(settingPath, loadedSetting.value, loadedSetting.default, false)
					}
				}
			}
		}

		// The friends carousel options used to live under Home and applied to the profile too.
		// Carry an existing choice over to the new profile options so nothing changes for anyone.
		if(data && data._version === DEFAULT_SETTINGS._version) {
			for(const key of ["friendsSecondRow", "friendsShowUsername"]) {
				const stored = data.profile?.[key]
				const old = data.home?.[key]
				
				if(!(stored && !stored.default) && old && !old.default && old.value === true) {
					this._set(`profile.${key}`, true, false, false)
				}
			}
		}

		if(IS_BACKGROUND_PAGE) {
			this._save()
		}
		
		if(!this.loaded) {
			this.loaded = true
			this._loadPromise.$resolve(this.loadedSettings)
		}
	},

	load(fn) {
		if(!this.firstLoad) {
			this.firstLoad = true
			
			if(IS_BACKGROUND_PAGE) {
				STORAGE.get(["settings"], data => {
					this.loadError = chrome.runtime.lastError
					this._load(data?.settings)
				})
			}
		}

		this._loadPromise.then(fn)
	},
	
	serialize() {
		if(!this.loaded) { throw new Error("Settings are not loaded") }
		
		const settings = JSON.parse(JSON.stringify(this.loadedSettings))
		delete settings._version

		// Change settings to be name: value
		for(const group of Object.values(settings)) {
			for(const [name, setting] of Object.entries(group)) {
				group[name] = setting.value
			}
		}

		return settings
	},

	_getSetting(path, root) {
		const index = path.indexOf(".")
		if(index === -1) { return }

		const groupName = path.slice(0, index)
		const settingName = path.slice(index + 1)

		const group = root[groupName]
		if(!(group instanceof Object)) {
			return
		}

		const setting = group[settingName]
		if(!(setting instanceof Object && "value" in setting)) {
			return
		}

		return setting
	},

	_isValid(settingPath, value) {
		const setting = this._getSetting(settingPath, this.loadedSettings)

		if(!setting) {
			return false // Invalid setting
		}

		if(typeof value !== typeof setting.value) {
			return false // Type mismatch
		}

		const defaultSetting = this._getSetting(settingPath, DEFAULT_SETTINGS)
		if(defaultSetting.validValues && !defaultSetting.validValues.includes(value)) {
			return false // Invalid value
		}

		return true
	},

	_set(settingPath, value, isDefault = false, shouldSave = false) {
		if(!this._isValid(settingPath, value)) {
			return false
		}

		const setting = this._getSetting(settingPath, this.loadedSettings)

		if(setting.value === value && !!isDefault === setting.default) {
			return false
		}

		setting.value = value
		setting.default = !!isDefault

		if(this.loaded) {
			if(shouldSave) {
				if(IS_BACKGROUND_PAGE) {
					this._save()
				} else {
					backgroundScript.send("setSetting", { path: settingPath, value, default: !!isDefault })
				}
			}

			const listeners = [...(this._onChangeListeners[settingPath] ?? []), ...(this._onChangeListeners["*"] ?? [])]
			for(const fn of listeners) {
				try { fn(setting.value, setting.default, settingPath) }
				catch(ex) { console.error(ex) }
			}
		}

		return true
	},

	hasSetting(settingPath) {
		return !!this._getSetting(settingPath, this.loadedSettings)
	},
	
	get(settingPath) {
		if(!this.loaded) { throw new Error("Settings are not loaded") }
		
		const setting = this._getSetting(settingPath, this.loadedSettings)
		if(!setting) {
			throw new TypeError(`'${settingPath}' is not a valid setting`)
		}

		return setting.value
	},

	set(settingPath, value) {
		if(!this.loaded) { throw new Error("Settings are not loaded") }

		if(!this._isValid(settingPath, value)) {
			throw new Error(`Invalid value '${typeof value} ${String(value)}' to '${settingPath}'`)
		}

		this._set(settingPath, value, false, true)
	},

	getIsDefault(settingPath) {
		if(!this.loaded) { throw new Error("Settings are not loaded") }
		
		const setting = this._getSetting(settingPath, this.loadedSettings)
		if(!setting) {
			throw new TypeError(`'${settingPath}' is not a valid setting`)
		}

		return setting.default
	},
	
	reset(settingPath) {
		if(!this.loaded) { throw new Error("Settings are not loaded") }

		const defaultSetting = this._getSetting(settingPath, DEFAULT_SETTINGS)
		if(!defaultSetting) {
			throw new TypeError(`'${settingPath}' is not a valid setting`)
		}

		const value = defaultSetting.value
		if(!this._isValid(settingPath, value)) {
			throw new Error(`Invalid value '${typeof value} ${String(value)}' to '${settingPath}'`)
		}

		this._set(settingPath, value, true, true)
	},
	
	resetToDefault() {
		if(!this.loaded) { throw new Error("Settings are not loaded") }

		for(const [groupName, group] of Object.entries(DEFAULT_SETTINGS)) {
			if(!(group instanceof Object)) { continue }
			
			for(const [settingName, setting] of Object.entries(group)) {
				this._set(`${groupName}.${settingName}`, setting.value, true, true)
			}
		}

		if(IS_BACKGROUND_PAGE) {
			this.loadError = false
			this._save()
		}
	},

	onChange(settingPath, fn) {
		if(settingPath instanceof Function) {
			fn = settingPath
			settingPath = "*"
		}
		
		if(!this._onChangeListeners[settingPath]) {
			this._onChangeListeners[settingPath] = []
		}

		this._onChangeListeners[settingPath].push(fn)
	}
}

if(IS_BACKGROUND_PAGE) {
	contentScript.listen({
		setSetting(data, respond) {
			SETTINGS.load(() => {
				SETTINGS._set(data.path, data.value, data.default, true)
			})

			respond()
		}
	})
	
	SETTINGS.load(() => SHARED_DATA.set("settings", SETTINGS.loadedSettings))
	SETTINGS.onChange(() => SHARED_DATA.set("settings", SETTINGS.loadedSettings))
} else {
	SHARED_DATA.load(() => {
		if(!SHARED_DATA.get("settings")) { return }
		SETTINGS._load(SHARED_DATA.get("settings"))
	})
}