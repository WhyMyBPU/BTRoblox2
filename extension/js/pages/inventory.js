"use strict"

// Search box and "got it on" dates for the inventory page
const InventoryExtras = {
	started: false,
	query: "",
	typeMaps: new Map(),
	
	userId: 0,
	
	async start() {
		if(this.started) { return }
		this.started = true
		
		// Your own inventory is /users/inventory with no number in the address
		this.userId = +(location.pathname.match(/\/users\/(\d+)\/inventory/)?.[1] || 0)
		if(!this.userId) {
			try { this.userId = +(await resolveLoggedInUserId()) || 0 } catch(ex) {}
		}
		if(!this.userId || this.userId < 0) { return }
		
		if(SETTINGS.get("inventory.search")) {
			setInterval(() => { this.ensureBox(); this.filter() }, 700)
		}
		
		if(SETTINGS.get("inventory.itemDates")) {
			document.addEventListener("mouseover", ev => {
				const card = this.cardOf(ev.target)
				if(card) { this.addDate(card) }
			}, true)
		}
	},
	
	ensureBox() {
		if(document.querySelector(".btr-inv-search")) { return }
		const target = document.querySelector("#assetsItems") || document.querySelector(".assets-explorer-title")
		if(!target) { return }
		
		const wrap = document.createElement("div")
		wrap.className = "btr-inv-search"
		wrap.innerHTML = `<input type="text" placeholder="Search this inventory page" autocomplete="off" spellcheck="false" aria-label="Search this inventory page">`
		wrap.firstChild.addEventListener("input", ev => { this.query = ev.target.value.trim().toLowerCase(); this.filter() })
		
		if(target.id === "assetsItems") { target.before(wrap) } else { target.after(wrap) }
	},
	
	filter() {
		for(const card of document.querySelectorAll("#assetsItems .item-card, .assets-explorer-container .item-card")) {
			const name = (card.querySelector(".item-card-name")?.textContent || card.textContent || "").toLowerCase()
			const hide = this.query && !name.includes(this.query)
			const host = card.closest(".item-card-container, li, .list-item") || card
			if(host.classList.contains("btr-inv-hide") !== !!hide) { host.classList.toggle("btr-inv-hide", !!hide) }
		}
	},
	
	// Roblox has renamed these cards over time, so find the card from the item link instead of a fixed class
	cardOf(target) {
		if(!target?.closest) { return null }
		const link = target.closest("a[href*='/catalog/'], a[href*='/library/'], a[href*='/badges/']")
		const card = (link || target).closest(".list-item, .item-card, .item-card-container, li")
		if(!card || !card.querySelector("a[href*='/catalog/'], a[href*='/library/'], a[href*='/badges/']")) { return null }
		return card
	},
	
	idOf(card) {
		const href = card.querySelector("a[href]")?.getAttribute("href") || ""
		const asset = href.match(/\/(?:catalog|library)\/(\d+)/)
		if(asset) { return { kind: "item", id: +asset[1] } }
		const badge = href.match(/\/badges\/(\d+)/)
		if(badge) { return { kind: "badge", id: +badge[1] } }
		return null
	},
	
	// The inventory list wants asset type names, not the numbers the item details give
	TYPE_NAMES: {
		1: "Image", 2: "TShirt", 3: "Audio", 4: "Mesh", 8: "Hat", 9: "Place", 10: "Model", 11: "Shirt", 12: "Pants", 13: "Decal",
		17: "Head", 18: "Face", 19: "Gear", 21: "Badge", 24: "Animation", 32: "Package", 34: "GamePass", 38: "Plugin", 40: "MeshPart",
		41: "HairAccessory", 42: "FaceAccessory", 43: "NeckAccessory", 44: "ShoulderAccessory", 45: "FrontAccessory", 46: "BackAccessory",
		47: "WaistAccessory", 48: "ClimbAnimation", 49: "DeathAnimation", 50: "FallAnimation", 51: "IdleAnimation", 52: "JumpAnimation",
		53: "RunAnimation", 54: "SwimAnimation", 55: "WalkAnimation", 56: "PoseAnimation", 59: "LocalizationTableManifest", 61: "EmoteAnimation",
		62: "Video", 64: "TShirtAccessory", 65: "ShirtAccessory", 66: "PantsAccessory", 67: "JacketAccessory", 68: "SweaterAccessory",
		69: "ShortsAccessory", 70: "LeftShoeAccessory", 71: "RightShoeAccessory", 72: "DressSkirtAccessory", 76: "EyebrowAccessory",
		77: "EyelashAccessory", 78: "MoodAnimation", 79: "DynamicHead"
	},
	
	async loadType(type) {
		if(this.typeMaps.has(type)) { return this.typeMaps.get(type) }
		
		const promise = (async () => {
			const map = new Map()
			const name = this.TYPE_NAMES[type] || type
			let cursor = ""
			
			for(let page = 0; page < 40; page++) {
				const json = await RobloxApi.inventory.getUserInventory(this.userId, { assetTypes: name, limit: 100, sortOrder: "Desc", cursor })
				
				if(!Array.isArray(json?.data)) {
					if(!page) { throw new Error(json?.errors?.[0]?.message || "inventory not available") }
					break
				}
				
				for(const row of json.data) {
					if(row.created) { map.set(row.assetId, row.created) } // newest first, so the last copy seen is the oldest
				}
				
				cursor = json.nextPageCursor || ""
				if(!cursor) { break }
			}
			
			return map
		})()
		
		this.typeMaps.set(type, promise)
		promise.catch(() => this.typeMaps.delete(type)) // don't remember a failed load
		return promise
	},
	
	async badgeDate(id) {
		this.badgeDates ||= new Map()
		if(!this.badgeDates.has(id)) {
			const promise = fetch(`https://badges.roblox.com/v1/users/${this.userId}/badges/awarded-dates?badgeIds=${id}`, { credentials: "include" })
				.then(res => res.ok ? res.json() : null)
				.then(json => json?.data?.find(row => row.badgeId === id)?.awardedDate || null)
				.catch(() => null)
			this.badgeDates.set(id, promise)
		}
		return this.badgeDates.get(id)
	},
	
	async addDate(card) {
		if(card.dataset.btrDate) { return }
		const ref = this.idOf(card)
		if(!ref) { return }
		card.dataset.btrDate = "loading"
		
		const thumb = card.querySelector(".item-card-thumb-container") || card.querySelector("img")?.parentElement
		const show = text => {
			for(const el of [card, card.querySelector("a[href]"), thumb]) { if(el) { el.title = text } }
			if(!thumb) { return }
			if(getComputedStyle(thumb).position === "static") { thumb.style.position = "relative" }
			let tag = thumb.querySelector(".btr-inv-date")
			if(!tag) {
				tag = document.createElement("div")
				tag.className = "btr-inv-date"
				thumb.append(tag)
			}
			tag.textContent = text
		}
		show("Loading date...")
		
		try {
			let when
			if(ref.kind === "badge") {
				when = await this.badgeDate(ref.id)
			} else {
				const info = await RobloxApi.economy.getAssetDetails(ref.id)
				if(!info?.AssetTypeId) { throw new Error("item details unavailable") }
				when = (await this.loadType(info?.AssetTypeId)).get(ref.id)
			}
			
			const label = ref.kind === "badge" ? "Awarded" : "Got it"
			const text = when ? `${label} ${new Date(when).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}` : "Date not available"
			card.dataset.btrDate = "done"
			show(text)
		} catch(ex) { delete card.dataset.btrDate; show(`Could not load the date (${String(ex?.message || ex).slice(0, 60)}). Hover again to retry.`) }
	}
}



pageInit.inventory = () => {
	if(window.parent !== window) {
		const iframe = window.top.document.querySelector("#btr-injected-inventory")

		if(iframe.contentWindow === window) {
			document
				.$watch("head", head => head.append(html`<base target="_top"></base>`))
				.$watch("body", body => {
					body.classList.add("btr-embed")

					let requested = false
					let lastHeight

					const updateHeight = () => {
						if(!requested) {
							requested = true

							$.setImmediate(() => {
								const height = `${body.clientHeight}px`
								if(lastHeight !== height) {
									lastHeight = iframe.style.height = height
								}

								requested = false
							})
						}
					}

					$.ready(() => {
						updateHeight()
						$.onDomChanged(updateHeight)
					})
				}).$then()
					.$watch("#chat-container", chat => chat.remove())
			
			//
			
			const scripts = document.getElementsByTagName("script")
			const checked = new WeakSet()
			
			const checkForScripts = () => {
				for(let i = scripts.length; i--;) {
					const script = scripts[i]
					
					if(!checked.has(script)) {
						checked.add(script)
						
						if(script.src) {
							continue
						}
						
						const content = script.innerHTML
						
						if(
							content.includes("Roblox.DeveloperConsoleWarning.showWarning()") ||
							content.match(/top.location\s*=\s*self.location/)
						) {
							script.innerHTML = ""
							script.remove()
						}
					}
				}
			}
			
			const listener = $.onDomChanged(checkForScripts)
			checkForScripts()
			
			$.ready(() => {
				listener.disconnect()
				checkForScripts()
			})
		}
	}

	if(SETTINGS.get("general.hoverPreview")) {
		loadOptionalFeature("previewer").then(() => {
			HoverPreview.register(".item-card", ".item-card-thumb-container")
		})
	}

	InventoryExtras.start() // also inside the inventory shown on other people's profiles (an embedded frame)
	
	if(!SETTINGS.get("inventory.enabled")) { return }

	if(SETTINGS.get("inventory.inventoryTools")) {
		const validAssetTypes = [
			10, 13, 40, 3, 24,
			2, 11, 12, 21
		]

		modifyAngularTemplate("assets-explorer", template => {
			const visibility = `$ctrl.staticData.isOwnPage && (${
				validAssetTypes
					.map(x => `$ctrl.currentData.AssetTypeId === ${x}`)
					.join(" || ")
			})`

			for(const title of template.$findAll(".assets-explorer-title")) {
				title.after(html`
				<div class="header-content" ng-show="${visibility}">
					<a class="btn btn-secondary-sm btr-it-btn btr-it-remove disabled" style="float:right;margin-left:10px;">Remove</a>
				</div>`)
			}

			for(const cont of template.$findAll("#assetsItems .item-card-container")) {
				cont.append(html`
				<span class="checkbox btr-it-checkbox" ng-if="item.Creator.Id !== 1 && ${visibility}">
					<input type="checkbox" id="btr-it-box{{$index}}" class="btr-it-box" data-index="{{$index}}">
					<label for="btr-it-box{{$index}}" style="position:absolute;left:6px;top:6px;width:auto;"></label>
				</span>`)
			}
		})
		
		let isRemoving = false
		let lastPressed = null

		const updateButtons = function() {
			$(".btr-it-btn")?.classList.toggle("disabled", !$(".btr-it-box:checked"))
		}

		injectScript.listen("inventoryUpdateEnd", updateButtons)
		
		injectScript.call("inventoryTools", () => {
			angularHook.hijackModule("inventory", {
				inventoryContentController(target, thisArg, args, argsMap) {
					const result = target.apply(thisArg, args)
					
					try {
						const { $scope } = argsMap
						
						$scope.$watch("$ctrl.assets", () => {
							setTimeout(() => contentScript.send("inventoryUpdateEnd"), 0)
						})
						
					} catch(ex) {
						console.error(ex)
						if(IS_DEV_MODE) { alert("hijackAngular Error") }
					}
					
					return result
				}
			})
		})

		document
			.$on("change", ".btr-it-box", e => { updateButtons() })
			.$on("click", ".btr-it-checkbox", e => {
				const checkbox = e.currentTarget.$find(".btr-it-box")
				const id = +checkbox.dataset.index

				if(e.shiftKey && lastPressed != null && id !== lastPressed) {
					const from = Math.min(id, lastPressed)
					const to = Math.max(id, lastPressed)
					const value = !checkbox.checked

					for(let i = from; i <= to; i++) {
						const box = $(`#btr-it-box${i}`)
						if(box) { box.checked = value }
					}
					
					updateButtons()
					e.preventDefault()
				}

				lastPressed = id
			})
			.$on("click", ".item-card-link", () => {
				if($(".btr-it-box:checked") != null) { return false }
			})
			.$on("click", ".btr-it-remove", () => {
				if(isRemoving) { return }

				const checked = $.all(".btr-it-box:checked")
				if(!checked.length) { return }

				isRemoving = true
				const items = []
				for(let i = 0; i < checked.length; i++) {
					const self = checked[i].closest(".item-card")
					const matches = self.$find(".item-card-link").href.match(/(?:\/(catalog|library|game-pass|badges)\/|[?&]id=)(\d+)/)

					if(matches && Number.isSafeInteger(+matches[2])) {
						items.push({
							obj: self,
							assetType: matches[1].toLowerCase(),
							assetId: matches[2]
						})
					}
				}

				let itemsLeft = items.length

				function removeItem(index) {
					const item = items[index]
					if(!item) { return }
					
					const done = () => {
						item.obj.remove()
						
						if(--itemsLeft === 0) {
							isRemoving = false
							
							injectScript.call("refreshInventory", () => {
								const scope = angular.element(document.querySelector("assets-explorer")).scope()
								const ctrl = scope?.$parent?.$ctrl
								
								if(ctrl) {
									const real1 = ctrl.cursorPager.loadPreviousPage
									const real2 = ctrl.assetsPager.canLoadPreviousPage
									
									ctrl.cursorPager.loadPreviousPage = ctrl.cursorPager.reloadCurrentPage
									ctrl.assetsPager.canLoadPreviousPage = () => true
									
									try { ctrl.assetsPager.loadPreviousPage() }
									catch(ex) {}
									
									ctrl.cursorPager.loadPreviousPage = real1
									ctrl.assetsPager.canLoadPreviousPage = real2
								}
							})
						}
					}
					
					if(item.assetType === "badges") {
						RobloxApi.badges.deleteBadge(item.assetId).then(done)
					} else {
						RobloxApi.economy.getAssetDetails(item.assetId).then(data => {
							if(validAssetTypes.indexOf(data.AssetTypeId) === -1) {
								return console.log("Bad assetType", data)
							}
							
							RobloxApi.www.deleteAssetFromInventory(item.assetId).then(done)
						})
					}

					setTimeout(removeItem, 250, index + 1)
				}

				removeItem(0)
			})
	}
}