
"use strict"

const Navigation = {
	elements: {},

	// The friends/messages header icons are taken out of the header's layout flow (see main.css)
	// and placed to the left of the notification bell, so they can't push Roblox's own icons around.
	layoutHeaderIcons() {
		const nodes = [document.querySelector("#btr-navbar-messages"), document.querySelector("#btr-navbar-friends")] // right to left
			.filter(node => node?.isConnected)
		
		if(!nodes.length) { return }
		
		const header = document.querySelector("#header")
		const headerPosition = header ? getComputedStyle(header).position : "fixed"
		const position = headerPosition === "fixed" || headerPosition === "sticky" ? "fixed" : "absolute"
		
		const bell = document.querySelector("#navbar-stream")
		const bellRect = bell?.getBoundingClientRect()
		let anchorLeft, centerY
		
		if(bellRect?.width && bellRect?.height) {
			anchorLeft = bellRect.left
			centerY = bellRect.top + bellRect.height / 2
		} else {
			const headerRect = header?.getBoundingClientRect()
			anchorLeft = window.innerWidth - 220
			centerY = headerRect?.height ? headerRect.top + headerRect.height / 2 : 18
		}
		
		let cursor = anchorLeft - 6
		
		for(const node of nodes) {
			if(node.style.display === "none") { continue }
			
			node.style.position = position
			node.style.left = "0px"
			node.style.top = "0px"
			node.style.right = "auto"
			node.style.bottom = "auto"
			node.style.transform = ""
			
			// Measure where left:0/top:0 actually lands, so this works whatever the containing block is
			const origin = node.getBoundingClientRect()
			if(!origin.width) { continue }
			
			const left = cursor - origin.width
			const top = centerY - origin.height / 2
			
			node.style.left = `${left - origin.left}px`
			node.style.top = `${top - origin.top}px`
			node.style.visibility = "visible"
			
			cursor = left - 4
		}
	},
	
	scheduleHeaderIconLayout() {
		const run = () => this.layoutHeaderIcons()
		
		run()
		
		for(const timer of this._headerLayoutTimers || []) { clearTimeout(timer) }
		this._headerLayoutTimers = [100, 400, 1000, 2500, 5000].map(delay => setTimeout(run, delay))
		
		if(!this._headerLayoutBound) {
			this._headerLayoutBound = true
			
			window.addEventListener("resize", run)
			
			document.$watch("#header", header => {
				let queued = false
				
				const queue = () => {
					if(queued) { return }
					queued = true
					requestAnimationFrame(() => {
						queued = false
						run()
					})
				}
				
				new MutationObserver(queue).observe(header, { childList: true, subtree: true })
				
				if(window.ResizeObserver) {
					new ResizeObserver(queue).observe(header)
				}
			})
		}
	},
	
	getElementStates() {
		const data = SETTINGS.get("navigation.elements")
		let elements = {}
		
		try { elements = JSON.parse(data || "[]") }
		catch(ex) { console.error(ex) }
		
		return Array.isArray(elements) ? {} : elements
	},
	
	register(name, elementInfo) {
		const enabledByDefault = elementInfo.enabled !== false
		
		const element = this.elements[name] = {
			nodeSelector: `.btr-nav-node-${name}`,
			class: name,
			
			update(node) {
				node.style.display = this.enabled ? "" : "none"
			},
			
			...elementInfo,
			settings: {},
			name: name,
			
			enabledByDefault: enabledByDefault,
			enabled: enabledByDefault,
			isDefault: true,
			
			saveState() {
				const states = Navigation.getElementStates()
				const prevState = states[this.name]
				let state
				
				if(!this.isDefault) {
					if(!state) { state = {} }
					state.enabled = this.enabled
				}
				
				if(JSON.stringify(prevState) !== JSON.stringify(state)) {
					states[this.name] = state
					SETTINGS.set("navigation.elements", JSON.stringify(states))
				}
			},
			
			setEnabled(enabled) {
				if(typeof enabled === "boolean") {
					this.enabled = enabled
					this.isDefault = false
				} else {
					this.enabled = this.enabledByDefault
					this.isDefault = true
				}
				
				this.saveState()
				this.updateAll()
			},
			
			updateAll() {
				for(const node of document.querySelectorAll(this.nodeSelector)) {
					this.updateNode(node)
					this.update?.(node)
				}
			},
			
			updateNode(node) {
				let className = this.class
				let enabled = this.enabled
				
				if(className[0] === "!") {
					className = className.slice(1)
					enabled = !enabled
				}
				
				node.classList.toggle(`btr-nav-${className}`, enabled)
			},
			
			addNode(node) {
				node.classList.add(this.nodeSelector.slice(1))
				
				this.updateNode(node)
				this.nodeAdded?.(node)
				this.update?.(node)
				
				for(const setting of Object.values(this.settings)) {
					if(setting.nodeSelector === this.nodeSelector) {
						setting.addNode?.(node)
					}
				}
			}
		}
		
		if(element.parent) {
			let settingName = element.name
			
			if(settingName.startsWith(`${element.parent.name}_`)) {
				settingName = settingName.slice(element.parent.name.length + 1)
			}
			
			element.parent.settings[settingName] = element
		}
		
		if(elementInfo.settings) {
			for(const [name, setting] of Object.entries(elementInfo.settings)) {
				setting.nodeSelector = element.nodeSelector
				setting.parent = element
				setting.class ??= name
				setting.update ??= null
				Navigation.register(`${element.name}_${name}`, setting)
			}
		}
		
		let state = this.getElementStates()[element.name]
		if(typeof state === "boolean") { state = { enabled: state } }
		
		if(typeof state?.enabled === "boolean") {
			element.enabled = state.enabled
			element.isDefault = false
		}
		
		if(SETTINGS.get("navigation.enabled") && location.host !== "create.roblox.com") {
			const attach = async () => {
				if(name !== "header_home" && name !== "header_robux") {
					await loggedInUserPromise
					if(loggedInUser === -1) { return }
				}
				
				if(element.selector) {
					const add = node => {
						if(element.html) {
							const newNode = element.html.cloneNode(true)
							node.replaceWith(newNode)
							node = newNode
						}
						
						element.addNode(node)
					}
					
					document.$watch(element.selector, root => {
						if(element.selector2) {
							new MutationObserver(records => {
								for(const record of records) {
									for(const node of record.addedNodes) {
										if(node.matches(element.selector2)) {
											add(node)
										}
									}
								}
							}).observe(root, { childList: true })
							
							for(const node of root.children) {
								if(node.matches(element.selector2)) {
									add(node)
								}
							}
						} else {
							add(root)
						}
					})
				}
				
				try { element.init?.() }
				catch(ex) { console.error(ex) }
			}
			
			attach()
		}
		
		return element
	},
	
	init() {
		// Always on (even when logged out)
		
		Navigation.register("header_home", {
			label: "Show Home",
			
			init() {
				document.$watch("#header").$then().$watch("ul.rbx-navbar", navbar => {
					const button = html`<li class=cursor-pointer style="order:-1"><a class="font-header-2 nav-menu-title text-header" href=/home>Home</a></li>`
					navbar.append(button)
					this.addNode(button)
				}, { continuous: true })
			}
		})
		
		/*
		Navigation.register("header_charts_rename", {
			label: "Rename Charts to Discover",
			enabled: false,
			
			update(node) {
				if(node.nodeName === "TITLE") {
					if(location.pathname.toLowerCase().startsWith("/charts")) {
						if(this.enabled) {
							if(document.title.includes("Charts")) {
								this.replacedTitle = true
								document.title = document.title.replace(/Charts/, "Discover")
							}
						} else {
							if(this.replacedTitle && document.title.includes("Discover")) {
								document.title = document.title.replace(/Discover/, "Charts")
							}
						}
					}
				} else {
					if(this.enabled) {
						if(node.textContent === "Charts") {
							node.classList.add("btr-charts-rename")
							node.textContent = "Discover"
						}
					} else {
						if(node.classList.contains("btr-charts-rename") && node.textContent === "Discover") {
							node.textContent = "Charts"
						}
					}
				}
			},
			
			init() {
				document.$watch("#header").$then().$watch("ul.rbx-navbar", navbar => {
					const chartsButton = navbar.$find(`.rbx-navbar a[href^="/charts"]`)
					
					if(chartsButton) {
						this.addNode(chartsButton)
					}
				}, { continuous: true })
				
				document.$watch("title", title => this.addNode(title))
			}
		})
		*/
		
		Navigation.register("header_charts", {
			label: "Show Charts",
			enabled: true,
			
			init() {
				document.$watch("#header").$then().$watch("ul.rbx-navbar", navbar => {
					const btn = navbar.$find(`#nav-charts-md-link, #nav-charts-sm-link`)?.parentNode
					
					if(btn) {
						this.addNode(btn)
					}
				}, { continuous: true })
			}
		})
		
		Navigation.register("header_marketplace", {
			label: "Show Marketplace",
			enabled: true,
			
			init() {
				document.$watch("#header").$then().$watch("ul.rbx-navbar", navbar => {
					const btn = navbar.$find(`#nav-marketplace-md-link, #nav-marketplace-sm-link`)?.parentNode
					
					if(btn) {
						this.addNode(btn)
					}
				}, { continuous: true })
			}
		})
		
		Navigation.register("header_create", {
			label: "Show Create",
			enabled: true,
			
			init() {
				document.$watch("#header").$then().$watch("ul.rbx-navbar", navbar => {
					const btn = navbar.$find(`#header-develop-md-link, #header-develop-sm-link`)?.parentNode
					
					if(btn) {
						this.addNode(btn)
					}
				}, { continuous: true })
			}
		})
		
		Navigation.register("header_robux", {
			label: "Show Robux",
			enabled: false,
			
			init() {
				document.$watch("#header").$then().$watch("ul.rbx-navbar", navbar => {
					const btn = navbar.$find(`.rbx-navbar a[href^="/robux"], .rbx-navbar a[href^="/upgrades/robux"]`)?.parentNode || navbar.$find(`#navigation-robux-container, #navigation-robux-mobile-container`)
					
					if(btn) {
						this.addNode(btn)
					}
				}, { continuous: true })
			}
		})
		
		// Header
		
		Navigation.register("header_agebracket", {
			label: "Show Age Bracket",
			selector: ".age-bracket-label",
			enabled: false
		})
		
		Navigation.register("header_notifications", {
			label: "Show Notifications",
			
			settings: {
				reduce_margins: { label: "Reduce Margin", enabled: true }
			},
			
			selector: "#navbar-stream",
			enabled: true
		})
		
		Navigation.register("header_friends", {
			label: "Show Friends",
			
			settings: {
				show_notifs: { label: "Show Requests", enabled: true, class: "!hide_notifs" }
			},
			
			selector: "#btr-placeholder-friends",
			html: html`
				<li id="btr-navbar-friends" class="navbar-icon-item">
					<a class="rbx-menu-item" href="/users/friends">
						<span class="icon-nav-friend-btr"></span>
						<span class=btr-nav-notif style="display:none;"></span>
					</a>
				</li>`,
			
			update(node) {
				node.style.display = this.enabled ? "" : "none"
				if(!this.enabled) { return }
				
				Navigation.scheduleHeaderIconLayout()
				
				const sidebar = $(".btr-nav-sidebar_friends > a")
				const sidebarNotif = sidebar?.$find("span .text-label-small")
				
				const notif = node.$find(".btr-nav-notif")
				const link = node.$find("a")
				
				link.href = sidebar?.href ?? link.href
				notif.textContent = sidebarNotif ? sidebarNotif.textContent.trim() : ""
				notif.style.display = sidebarNotif ? "" : "none"
			}
		})
		
		Navigation.register("header_messages", {
			label: "Show Messages",
			
			settings: {
				show_notifs: { label: "Show Unread", enabled: true, class: "!hide_notifs" }
			},
			
			selector: "#btr-placeholder-messages",
			html: html`
				<li id="btr-navbar-messages" class="navbar-icon-item">
					<a class="rbx-menu-item" href="/my/messages">
						<span class="icon-nav-message-btr"></span>
						<span class=btr-nav-notif style="display:none;"></span>
					</a>
				</li>`,
			
			update(node) {
				node.style.display = this.enabled ? "" : "none"
				if(!this.enabled) { return }
				
				Navigation.scheduleHeaderIconLayout()
				
				const sidebar = $(".btr-nav-sidebar_messages > a")
				const sidebarNotif = sidebar?.$find("span .text-label-small")
				
				const notif = node.$find(".btr-nav-notif")
				const link = node.$find("a")
				
				link.href = sidebar?.href ?? link.href
				notif.textContent = sidebarNotif ? sidebarNotif.textContent.trim() : ""
				notif.style.display = sidebarNotif ? "" : "none"
			}
		})
		
		// Sidebar
		
		Navigation.register("sidebar_home", {
			label: "Show Home",
			
			selector: ".left-nav ul",
			selector2: "li:has(a[href*='roblox.com/home'])",
			
			enabled: false,
			
			update(node) {
				node.style.display = this.enabled ? "" : "none"
			}
		})
		
		Navigation.register("sidebar_profile", {
			label: "Show Profile",
			
			selector: ".left-nav ul",
			selector2: "li:has(a[href*='roblox.com/users/profile'])",
			
			enabled: true,
			
			update(node) {
				node.style.display = this.enabled ? "" : "none"
			}
		})
		
		Navigation.register("sidebar_plus", {
			label: "Show Roblox Plus",
			
			selector: ".left-nav ul",
			selector2: "li:not(.padding-top-xsmall):has(a[href*='roblox.com/plus'])",
			
			enabled: true,
			
			update(node) {
				node.style.display = this.enabled ? "" : "none"
			}
		})
		
		Navigation.register("sidebar_messages", {
			label: "Show Messages",
			
			settings: {
				show_notifs: { label: "Show Unread", enabled: true, class: "!hide_notifs" }
			},
			
			selector: ".left-nav ul",
			selector2: "li:has(a[href*='roblox.com/my/messages'])",
			
			enabled: true,
			
			update(node) {
				node.style.display = this.enabled ? "" : "none"
			},
			
			nodeAdded(node) {
				const update = () => Navigation.elements.header_messages.updateAll()
				
				new MutationObserver(update).observe(node, {
					childList: true,
					subtree: true,
					characterData: true,
					attributeFilter: ["href"]
				})
				
				update()
			}
		})
		
		Navigation.register("sidebar_friends", {
			label: "Show Friends",
			
			settings: {
				show_notifs: { label: "Show Requests", enabled: true, class: "!hide_notifs" }
			},
			
			selector: ".left-nav ul",
			selector2: "li:has(a[href*='roblox.com/users/friends'])",
			
			enabled: true,
			
			update(node) {
				node.style.display = this.enabled ? "" : "none"
			},
			
			nodeAdded(node) {
				const update = () => Navigation.elements.header_friends.updateAll()
				
				new MutationObserver(update).observe(node, {
					childList: true,
					subtree: true,
					characterData: true,
					attributeFilter: ["href"]
				})
				
				update()
			}
		})
		
		Navigation.register("sidebar_communities", {
			label: "Rename Communities to Groups",
			
			selector: ".left-nav ul",
			selector2: "li:has(a[href*='/communities'])",
			
			enabled: true,
			
			nodeAdded(node) {
				// Roblox re-renders this label sometimes, so keep reapplying
				new MutationObserver(() => this.update(node)).observe(node, { childList: true, subtree: true, characterData: true })
			},
			
			update(node) {
				const from = this.enabled ? "Communities" : "Groups"
				const to = this.enabled ? "Groups" : "Communities"
				
				if(!this.enabled && !node._btrRenamed) { return }
				
				const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT)
				
				while(walker.nextNode()) {
					const textNode = walker.currentNode
					
					if(textNode.nodeValue.trim() === from) {
						textNode.nodeValue = textNode.nodeValue.replace(from, to)
						node._btrRenamed = this.enabled
					}
				}
			}
		})
		
		Navigation.register("sidebar_avatar", {
			label: "Show Avatar",
			
			selector: ".left-nav ul",
			selector2: "li:has(a[href*='roblox.com/my/avatar'])",
			
			enabled: true,
			
			update(node) {
				node.style.display = this.enabled ? "" : "none"
			}
		})
		
		Navigation.register("sidebar_inventory", {
			label: "Show Inventory",
			
			selector: ".left-nav ul",
			selector2: "li:has(a[href*='roblox.com/users/inventory'])",
			
			enabled: true,
			
			update(node) {
				node.style.display = this.enabled ? "" : "none"
			}
		})
		
		Navigation.register("sidebar_trade", {
			label: "Show Trade",
			
			settings: {
				show_notifs: { label: "Show Pending Trades", enabled: true, class: "!hide_trade_notifs" },
				sound: { label: "Play Sound on New Trade", enabled: true, class: "sound" }
			},
			
			selector: ".left-nav ul",
			selector2: "li:has(a[href*='roblox.com/trades'])",
			
			enabled: true,
			
			nodeAdded(node) {
				TradeNotifier.start()
			},
			
			update(node) {
				node.style.display = this.enabled ? "" : "none"
				TradeNotifier.render()
			}
		})
		
		Navigation.register("sidebar_newitems", {
			label: "Show New Items (new official limited / off-sale items)",
			
			settings: {
				limited: { label: "Notify on New Limited Items", enabled: true, class: "notify_limited" },
				offsale: { label: "Notify on New Off-sale Items", enabled: true, class: "notify_offsale" },
				badge: { label: "Show Unseen Count", enabled: true, class: "!hide_badge" },
				sound: { label: "Play Sound on New Item", enabled: true, class: "sound" }
			},
			
			selector: "#btr-placeholder-newitems",
			html: html`
				<li id=btr-nav-newitems>
					<a id=nav-newitems role=button tabindex=0 style="cursor:pointer" title="New limited and off-sale items posted by Roblox" class="content-emphasis text-title-large flex items-center gap-small padding-left-xsmall padding-right-xxsmall radius-medium relative clip group/interactable focus-visible:outline-focus disabled:outline-none">
						<div role="presentation" class="absolute inset-[0] transition-colors group-hover/interactable:bg-[var(--color-state-hover)] group-active/interactable:bg-[var(--color-state-press)] group-disabled/interactable:bg-none"></div>
						<span class="size-1000 grow-0 shrink-0 basis-auto flex justify-center items-center">
							<svg viewBox="0 0 24 24" aria-hidden="true" fill="currentColor" style="width:var(--icon-size-large,24px);height:var(--icon-size-large,24px)"><path d="M12 2l2.4 6.6L21 11l-6.6 2.4L12 20l-2.4-6.6L3 11l6.6-2.4z"/></svg>
						</span>
						<span class="min-width-0 text-truncate-end text-no-wrap">New Items</span>
					</a>
				</li>`,
			
			nodeAdded(node) {
				const link = node.querySelector("a")
				
				link.addEventListener("click", ev => {
					ev.preventDefault()
					if(SidebarOrder.editing) { return }
					ItemWatcher.toggle(node)
				})
				
				link.addEventListener("keydown", ev => {
					if(ev.key === "Enter" || ev.key === " ") {
						ev.preventDefault()
						if(!SidebarOrder.editing) { ItemWatcher.toggle(node) }
					}
				})
				
				ItemWatcher.start()
			},
			
			update(node) {
				node.style.display = this.enabled ? "" : "none"
				if(!this.enabled) { ItemWatcher.closePanel() }
				ItemWatcher.savePrefs()
				ItemWatcher.render()
			}
		})
		
		Navigation.register("sidebar_money", {
			label: "Show Transactions",
			enabled: false,
			
			selector: "#btr-placeholder-money",
			html: html`
				<li id=btr-nav-money>
					<a href="/transactions" id=nav-money class="content-emphasis text-title-large flex items-center gap-small padding-left-xsmall padding-right-xxsmall radius-medium relative clip group/interactable focus-visible:outline-focus disabled:outline-none ${location.pathname.startsWith("/transactions") ? "bg-surface-300" : ""}">
						<div role="presentation" class="absolute inset-[0] transition-colors group-hover/interactable:bg-[var(--color-state-hover)] group-active/interactable:bg-[var(--color-state-press)] group-disabled/interactable:bg-none"></div>
						<span class="size-1000 grow-0 shrink-0 basis-auto flex justify-center items-center">
							<span role="presentation" class="grow-0 shrink-0 basis-auto icon icon-regular-hand-two-arrows-horizontal size-[var(--icon-size-large)]"></span>
						</span>
						<span class="min-width-0 text-truncate-end text-no-wrap">Transactions</span>
					</a>
				</li>`,
		})
		
		Navigation.register("sidebar_blog", {
			label: "Show Newsroom (also hides its feed)",
			
			selector: ".left-nav ul",
			selector2: "li:has(a[href*='blog.roblox.com']), li:has(a[href*='/newsroom'])",
			
			enabled: true,
			
			update(node) {
				node.style.display = this.enabled ? "" : "none"
				Navigation.elements.sidebar_blogfeed?.updateAll()
			}
		})
		
		Navigation.register("sidebar_blogfeed", {
			label: "Show Newsroom Feed",
			
			selector: "#btr-placeholder-blogfeed",
			html: html`<div id=btr-blogfeed-container><li id=btr-blogfeed></li></div>`,
			
			update(node) {
				const visible = this.enabled && (Navigation.elements.sidebar_blog?.enabled ?? true)
				node.style.display = visible ? "" : "none"
				
				if(visible && !this.loadedFeed) {
					this.loadedFeed = true
					
					const blogfeed = node.$find("#btr-blogfeed")
					const parser = new DOMParser()
					
					const updateBlogFeed = blogFeedData => {
						blogfeed.replaceChildren()
						
						for(const item of blogFeedData) {
							blogfeed.append(html`
							<a class="btr-feed group/interactable radius-medium text-title-small" href="${item.url}">
								<div role="presentation" class="absolute inset-[0] transition-colors group-hover/interactable:bg-[var(--color-state-hover)] group-active/interactable:bg-[var(--color-state-press)] group-disabled/interactable:bg-none"></div>
								<div class="btr-feedtitle content-emphasis">
									${item.title.trim() + " "}
									<span class="btr-feeddate content-default">(${$.dateSince(item.date)})</span>
								</div>
								<div class="btr-feeddesc content-muted">${
									parser.parseFromString(item.desc, "text/html").documentElement.textContent.replace(/\s+/g, " ").trim().slice(0, 300)
								}</div>
							</a>`)
						}
					}
					
					backgroundScript.send("requestBlogFeed", data => updateBlogFeed(data))
					
					if(SHARED_DATA.get("blogfeed")) {
						updateBlogFeed(SHARED_DATA.get("blogfeed"))
					}
				}
			},
		})
		
		Navigation.register("sidebar_shop", {
			label: "Show Official Store",
			
			selector: ".left-nav ul",
			selector2: "li:has(.icon-regular-building-store)",
			
			enabled: true,
			
			update(node) {
				node.style.display = this.enabled ? "" : "none"
			}
		})
		
		Navigation.register("sidebar_giftcards", {
			label: "Show Buy Gift Cards",
			
			selector: ".left-nav ul",
			selector2: "li:has(a[href*='roblox.com/giftcards'])",
			
			enabled: true,
			
			update(node) {
				node.style.display = this.enabled ? "" : "none"
			}
		})
		
		Navigation.register("sidebar_fit", {
			label: "Transparent Space Below Sidebar Buttons",
			
			selector: "body",
			class: "fit",
			
			enabled: true,
			
			nodeAdded() {
				SidebarFit.start()
			},
			
			update() {
				SidebarFit.apply()
			}
		})
		
		Navigation.register("sidebar_plus_card", {
			label: "Show Roblox Plus Card",
			
			selector: ".left-nav ul",
			selector2: "li.padding-top-xsmall:has(a[href*='/plus'])",
			
			enabled: true,
			
			update(node) {
				node.style.display = this.enabled ? "" : "none"
			}
		})
		
		// Navigation.register("sidebar_events", {
		// 	label: "Show Events",
			
		// 	selector: ".left-col-list > .rbx-platform-event-container",
		// 	enabled: true
		// })
		
		if(SETTINGS.get("navigation.enabled") && location.host !== "create.roblox.com") {
			SidebarOrder.init()
			
			injectScript.call("navigation", () => {
				reactHook.inject("ul.navbar-right", elem => {
					const robux = elem.find(x => "robuxAmount" in x.props)
					
					if(robux) {
						robux.before(
							reactHook.createElement("div", {
								id: "btr-placeholder-friends",
								style: { display: "none" },
								dangerouslySetInnerHTML: { __html: "" }
							}),
							reactHook.createElement("div", {
								id: "btr-placeholder-messages",
								style: { display: "none" },
								dangerouslySetInnerHTML: { __html: "" }
							}),
						)
					}
				})
				
				reactHook.inject("ul.flex-col", elem => {
					const trade = elem.find(x => x.props.path?.startsWith("/trades"))
					if(trade) {
						trade.after(
							reactHook.createElement("div", {
								id: "btr-placeholder-money",
								style: { display: "none" },
								dangerouslySetInnerHTML: { __html: "" }
							}),
							reactHook.createElement("div", {
								id: "btr-placeholder-newitems",
								style: { display: "none" },
								dangerouslySetInnerHTML: { __html: "" }
							}),
						)
					}

					if(!trade) { return } // matched some other element?
					
					const blog = elem.find(x => x.props.path?.toString().includes("blog.roblox.com"))
					if(blog) {
						blog.after(
							reactHook.createElement("div", {
								id: "btr-placeholder-blogfeed",
								style: { display: "none" },
								dangerouslySetInnerHTML: { __html: "" }
							}),
						)
					}
				})
			})
		}
	}
}


// Pending trade badge + sound

const TradeNotifier = {
	started: false,
	count: null,
	prevCount: null,
	audioContext: null,
	storageKey: "btr-trade-inbound-count",
	
	start() {
		if(this.started) { return }
		this.started = true
		
		// Browsers only allow sound after the person has interacted with the page,
		// so set the audio up on their first click or key press.
		const unlock = () => {
			document.removeEventListener("pointerdown", unlock, true)
			document.removeEventListener("keydown", unlock, true)
			this.getAudioContext()
		}
		
		document.addEventListener("pointerdown", unlock, true)
		document.addEventListener("keydown", unlock, true)
		
		// Roblox re-renders the sidebar sometimes, so put the badge back if it goes missing
		document.$watch(".left-nav ul", ul => {
			new MutationObserver(() => this.render()).observe(ul, { childList: true, subtree: true })
		}, { continuous: true })
		
		this.poll()
		setInterval(() => this.poll(), 60 * 1000)
		
		document.addEventListener("visibilitychange", () => {
			if(document.visibilityState === "visible") { this.poll() }
		})
	},
	
	get showEnabled() { return Navigation.elements.sidebar_trade_show_notifs?.enabled !== false },
	get soundEnabled() { return Navigation.elements.sidebar_trade_sound?.enabled !== false },
	async poll() {
		if(document.visibilityState === "hidden") { return }
		if(!Navigation.elements.sidebar_trade?.enabled) { return }
		
		let json
		try { json = await RobloxApi.trades.getInboundCount() }
		catch(ex) { return }
		
		const count = Number(json?.count)
		if(!Number.isSafeInteger(count) || count < 0) { return }
		
		// The last count is shared between tabs so several open tabs don't all beep for the same trade
		let previous = this.prevCount
		
		try {
			const stored = localStorage.getItem(this.storageKey)
			if(stored !== null && Number.isSafeInteger(Number(stored))) {
				previous = Number(stored)
			}
			
			localStorage.setItem(this.storageKey, String(count))
		} catch(ex) {}
		
		this.prevCount = count
		this.count = count
		
		const isNew = previous !== null && count > previous
		this.render(isNew)
		
		if(isNew && this.soundEnabled) {
			this.playSound()
		}
	},
	
	render(isNew) {
		const link = document.querySelector(".btr-nav-node-sidebar_trade > a, .btr-nav-node-sidebar_trade a")
		if(!link) { return }
		
		let badge = link.querySelector(":scope > .btr-trade-badge")
		
		if(!this.count || !this.showEnabled) {
			badge?.remove()
			return
		}
		
		if(!badge) {
			badge = html`<span class=btr-trade-badge></span>`
			link.append(badge)
		}
		
		const text = this.count > 99 ? "99+" : String(this.count)
		
		if(badge.textContent !== text) { badge.textContent = text }
		
		const title = `${this.count} pending inbound trade${this.count === 1 ? "" : "s"}`
		if(badge.title !== title) { badge.title = title }
		
		if(isNew === true) {
			badge.classList.remove("btr-trade-badge-new")
			void badge.offsetWidth
			badge.classList.add("btr-trade-badge-new")
			setTimeout(() => badge.classList.remove("btr-trade-badge-new"), 5000)
		}
	},
	
	getAudioContext() {
		if(!this.audioContext) {
			const AudioContextClass = window.AudioContext || window.webkitAudioContext
			if(!AudioContextClass) { return null }
			
			try { this.audioContext = new AudioContextClass() }
			catch(ex) { return null }
		}
		
		if(this.audioContext.state === "suspended") {
			this.audioContext.resume().catch(() => {})
		}
		
		return this.audioContext
	},
	
	// A short two-note chime made in code, so there's no sound file to ship
	playSound(notes = [[880, 0], [1318.5, 0.15]]) {
		try {
			const ctx = this.getAudioContext()
			if(!ctx) { return }
			
			const start = ctx.currentTime + 0.02
			
			for(const [frequency, delay] of notes) {
				const osc = ctx.createOscillator()
				const gain = ctx.createGain()
				
				osc.type = "sine"
				osc.frequency.value = frequency
				
				gain.gain.setValueAtTime(0.0001, start + delay)
				gain.gain.exponentialRampToValueAtTime(0.2, start + delay + 0.02)
				gain.gain.exponentialRampToValueAtTime(0.0001, start + delay + 0.4)
				
				osc.connect(gain)
				gain.connect(ctx.destination)
				
				osc.start(start + delay)
				osc.stop(start + delay + 0.45)
			}
		} catch(ex) {
			console.error(ex)
		}
	}
}


// Sidebar reordering
//
// The order is applied with the CSS "order" property, so Roblox's own sidebar elements are never
// moved or rebuilt. Each item is identified by the page its link goes to, so every item still links
// where it did before.

const SidebarOrder = {
	editing: false,
	draft: null, // the order being worked on while editing; only saved when the person clicks the checkmark
	stateListeners: [],
	dragItem: null,
	drop: null,
	list: null,
	
	getPersisted() {
		try {
			const saved = JSON.parse(SETTINGS.get("navigation.sidebarOrder") || "[]")
			return Array.isArray(saved) ? [...new Set(saved.filter(key => typeof key === "string"))] : []
		} catch(ex) {
			return []
		}
	},
	
	getSaved() {
		return this.editing && this.draft ? this.draft : this.getPersisted()
	},
	
	hasCustomOrder() {
		return this.getPersisted().length > 0
	},
	
	notify() {
		for(const fn of this.stateListeners) {
			try { fn() }
			catch(ex) { console.error(ex) }
		}
	},
	
	save(keys) {
		SETTINGS.set("navigation.sidebarOrder", JSON.stringify(keys))
	},
	
	getList() {
		return document.querySelector(".left-nav ul")
	},
	
	getItems(list) {
		const used = new Map()
		
		return [...list.children].filter(el => el.tagName === "LI").map(li => {
			const link = li.querySelector("a[href]")
			let key
			
			if(link) {
				try {
					const url = new URL(link.getAttribute("href"), location.origin)
					key = (url.host === location.host ? "" : url.host) + url.pathname
				} catch(ex) {
					key = link.getAttribute("href")
				}
				
				key = key.toLowerCase().replace(/\/+$/, "") || "/"
			} else {
				key = `text:${li.textContent.trim().toLowerCase().slice(0, 40)}`
			}
			
			const seen = used.get(key) ?? 0
			used.set(key, seen + 1)
			
			return { li, key: seen ? `${key}#${seen}` : key }
		})
	},
	
	// The items in the order they should currently appear
	getSequence(list, items) {
		const present = new Set(items.map(item => item.key))
		const result = this.getSaved().filter(key => present.has(key))
		const included = new Set(result)
		
		// Items the saved order doesn't know about (new ones) go after whatever came before them
		let previous = null
		
		for(const item of items) {
			if(!included.has(item.key)) {
				result.splice(previous ? result.indexOf(previous) + 1 : 0, 0, item.key)
				included.add(item.key)
			}
			
			previous = item.key
		}
		
		return result
	},
	
	clearStyles(list) {
		for(const el of list.children) {
			if(el.style.order) { el.style.order = "" }
		}
		
		list.classList.remove("btr-sidebar-forcecol")
	},
	
	apply() {
		const list = this.getList()
		if(!list) { return }
		
		if(!this.getSaved().length && !this.editing) {
			this.clearStyles(list)
			return
		}
		
		const style = getComputedStyle(list)
		
		if(style.display === "block") {
			list.classList.add("btr-sidebar-forcecol")
		} else if(style.display === "flex" && !style.flexDirection.startsWith("column")) {
			list.classList.add("btr-sidebar-forcecol")
		}
		
		const items = this.getItems(list)
		const sequence = this.getSequence(list, items)
		const orderOf = new Map(sequence.map((key, index) => [key, index * 2]))
		
		for(const { li, key } of items) {
			const order = String(orderOf.get(key))
			if(li.style.order !== order) { li.style.order = order }
		}
		
		// The newsroom feed stays directly under the Newsroom link
		const blog = items.find(item => item.li.classList.contains("btr-nav-node-sidebar_blog"))
		const feed = list.querySelector(":scope > #btr-blogfeed-container")
		
		if(feed) {
			const order = blog ? String(orderOf.get(blog.key) + 1) : ""
			if(feed.style.order !== order) { feed.style.order = order }
		}
		
		if(this.editing) { this.decorate(list) }
	},
	
	decorate(list) {
		for(const li of list.children) {
			if(li.tagName !== "LI") { continue }
			
			if(!li.draggable) { li.draggable = true }
			
			for(const link of li.querySelectorAll("a, img")) {
				if(link.draggable !== false) { link.draggable = false }
			}
		}
	},
	
	undecorate(list) {
		for(const li of list.querySelectorAll(":scope > li")) {
			li.draggable = false
			li.classList.remove("btr-dragging", "btr-grabbed", "btr-drop-before", "btr-drop-after")
			
			for(const link of li.querySelectorAll("a, img")) {
				link.removeAttribute("draggable")
			}
		}
	},
	
	// Back to Roblox's normal order
	reset() {
		this.draft = null
		this.save([])
		this.setEditing(false)
		this.apply()
		this.notify()
	},
	
	// Checkmark: keep the order that's on screen
	saveEdit() {
		if(!this.editing) { return }
		
		this.save(this.draft ?? [])
		this.setEditing(false)
		this.notify()
	},
	
	// Leaving without saving (Escape, or closing the settings window) drops the changes
	cancel() {
		if(!this.editing) { return }
		
		this.setEditing(false)
		this.notify()
	},
	
	setEditing(on) {
		const list = this.getList()
		
		if(on && !list) { return false }
		
		this.editing = on
		this.draft = on ? this.getPersisted() : null
		document.body.classList.toggle("btr-sidebar-editing", on)
		
		if(!on && list) {
			this.undecorate(list)
		}
		
		this.apply()
		this.notify()
		
		return true
	},
	
	clearDropMarks() {
		for(const el of document.querySelectorAll(".btr-drop-before, .btr-drop-after")) {
			el.classList.remove("btr-drop-before", "btr-drop-after")
		}
		
		this.drop = null
	},
	
	findDropTarget(ev) {
		const el = ev.target.closest?.(".left-nav ul > li, .left-nav ul > #btr-blogfeed-container")
		if(!el) { return null }
		
		if(el.id === "btr-blogfeed-container") {
			const blog = el.parentNode.querySelector(":scope > .btr-nav-node-sidebar_blog")
			return blog ? { li: blog, after: true } : null
		}
		
		// Dropping on an item puts the dragged one directly above it. The one exception is the
		// lower half of the very last item, otherwise nothing could ever be moved to the bottom.
		const visible = [...el.parentNode.children].filter(child => child.tagName === "LI" && getComputedStyle(child).display !== "none")
		const last = visible.reduce((best, child) => !best || (Number(child.style.order) || 0) >= (Number(best.style.order) || 0) ? child : best, null)
		
		const rect = el.getBoundingClientRect()
		return { li: el, after: el === last && ev.clientY > rect.top + rect.height / 2 }
	},
	
	commitDrop() {
		const list = this.getList()
		
		if(!list || !this.dragItem || !this.drop || this.drop.li === this.dragItem) { return }
		
		const items = this.getItems(list)
		const dragged = items.find(item => item.li === this.dragItem)
		const target = items.find(item => item.li === this.drop.li)
		
		if(!dragged || !target) { return }
		
		const sequence = this.getSequence(list, items).filter(key => key !== dragged.key)
		const index = sequence.indexOf(target.key) + (this.drop.after ? 1 : 0)
		
		sequence.splice(index, 0, dragged.key)
		
		this.draft = sequence
		this.apply()
	},
	
	init() {
		if(this.initialized) { return }
		this.initialized = true
		
		// Keep the order applied when Roblox re-renders the sidebar
		document.$watch(".left-nav ul", list => {
			this.list = list
			
			let queued = false
			
			new MutationObserver(() => {
				if(queued) { return }
				queued = true
				
				requestAnimationFrame(() => {
					queued = false
					this.apply()
				})
			}).observe(list, { childList: true })
			
			this.apply()
		}, { continuous: true })
		
		SETTINGS.onChange("navigation.sidebarOrder", () => this.apply())
		
		document.addEventListener("dragstart", ev => {
			if(!this.editing) { return }
			
			const li = ev.target.closest?.(".left-nav ul > li")
			if(!li) { return }
			
			this.dragItem = li
			li.classList.add("btr-grabbed")
			setTimeout(() => li.classList.add("btr-dragging"), 0) // after the browser has taken the drag picture
			
			ev.dataTransfer.effectAllowed = "move"
			try { ev.dataTransfer.setData("text/plain", "btr-sidebar-item") }
			catch(ex) {}
		}, true)
		
		document.addEventListener("dragover", ev => {
			if(!this.editing || !this.dragItem) { return }
			
			const target = this.findDropTarget(ev)
			
			this.clearDropMarks()
			
			if(!target || target.li === this.dragItem) { return }
			
			ev.preventDefault()
			ev.dataTransfer.dropEffect = "move"
			
			target.li.classList.add(target.after ? "btr-drop-after" : "btr-drop-before")
			this.drop = target
		}, true)
		
		document.addEventListener("drop", ev => {
			if(!this.editing || !this.dragItem) { return }
			
			ev.preventDefault()
			this.commitDrop()
		}, true)
		
		document.addEventListener("dragend", () => {
			this.dragItem?.classList.remove("btr-dragging", "btr-grabbed")
			this.dragItem = null
			this.clearDropMarks()
		}, true)
		
		// Outline an item the moment it's pressed, so it already has the outline when the drag picture is made
		document.addEventListener("mousedown", ev => {
			if(!this.editing || ev.button !== 0) { return }
			
			ev.target.closest?.(".left-nav ul > li")?.classList.add("btr-grabbed")
		}, true)
		
		document.addEventListener("mouseup", () => {
			if(this.dragItem) { return }
			
			for(const el of document.querySelectorAll(".btr-grabbed")) {
				el.classList.remove("btr-grabbed")
			}
		}, true)
		
		// While reordering, clicking an item must not open its page
		document.addEventListener("click", ev => {
			if(!this.editing) { return }
			
			if(ev.target.closest?.(".left-nav ul > li")) {
				ev.preventDefault()
				ev.stopPropagation()
			}
		}, true)
		
		document.addEventListener("keydown", ev => {
			if(this.editing && ev.key === "Escape") {
				this.cancel()
			}
		})
	}
}


// Makes the empty part of the sidebar panel (below the last button) see-through, so the page
// background shows there instead of a blank block of the panel color.
//
// This hides the panel's own background below the buttons with a CSS mask rather than resizing
// anything, so Roblox's layout is left exactly as it was.

const SidebarFit = {
	started: false,
	queued: false,
	masked: null,
	
	start() {
		if(this.started) { return }
		this.started = true
		
		const queue = () => {
			if(this.queued) { return }
			this.queued = true
			
			requestAnimationFrame(() => {
				this.queued = false
				this.apply()
			})
		}
		
		window.addEventListener("resize", queue)
		document.addEventListener("scroll", queue, true)
		
		document.$watch(".left-nav ul", list => {
			new MutationObserver(queue).observe(list, { childList: true, subtree: true, attributes: true, attributeFilter: ["style", "class"] })
			
			if(window.ResizeObserver) {
				new ResizeObserver(queue).observe(list)
			}
			
			queue()
		}, { continuous: true })
		
		// The sidebar fills in after the page loads
		setTimeout(queue, 500)
		setTimeout(queue, 2000)
	},
	
	// The sidebar panel: the outermost element around the button list that is still sidebar-sized
	findPanel(list) {
		let panel = null
		
		for(let el = list.parentElement; el && el !== document.body && el !== document.documentElement; el = el.parentElement) {
			if(el.getBoundingClientRect().width > 420) { break }
			panel = el
		}
		
		return panel
	},
	
	clear() {
		if(!this.masked) { return }
		
		this.masked.style.removeProperty("mask-image")
		this.masked.style.removeProperty("-webkit-mask-image")
		this.masked = null
	},
	
	apply() {
		const enabled = Navigation.elements.sidebar_fit?.enabled !== false
		const list = document.querySelector(".left-nav ul")
		
		if(!enabled || !list) { return this.clear() }
		
		const panel = this.findPanel(list)
		if(!panel) { return this.clear() }
		
		if(this.masked && this.masked !== panel) { this.clear() }
		
		// Where the last visible button ends
		let bottom = 0
		
		for(const child of list.children) {
			if(getComputedStyle(child).display === "none") { continue }
			
			const rect = child.getBoundingClientRect()
			if(rect.height) { bottom = Math.max(bottom, rect.bottom) }
		}
		
		const rect = panel.getBoundingClientRect()
		const height = Math.ceil(bottom - rect.top + 12)
		
		// Buttons already fill the panel, so there is no empty space to hide
		if(!bottom || height >= rect.height) { return this.clear() }
		
		const mask = `linear-gradient(to bottom, #000 0, #000 ${height}px, transparent ${height}px)`
		
		if(panel.style.getPropertyValue("mask-image") !== mask) {
			panel.style.setProperty("mask-image", mask)
			panel.style.setProperty("-webkit-mask-image", mask)
		}
		
		this.masked = panel
	}
}


// New official Roblox items
//
// Roblox (user 1) posts its own limited and off-sale items to the catalog. This checks the catalog every
// few minutes and tells the person when a new one shows up. The first check only remembers what's already
// there, so nothing is announced the first time it runs.

const ItemWatcher = {
	started: false,
	KEY: "btrNewItems",
	PREFS: "btrNewItemsPrefs",
	cache: { ready: false, sig: {}, items: [] },
	panel: null,
	
	get limitedEnabled() { return Navigation.elements.sidebar_newitems_limited?.enabled !== false },
	get offsaleEnabled() { return Navigation.elements.sidebar_newitems_offsale?.enabled !== false },
	get soundEnabled() { return Navigation.elements.sidebar_newitems_sound?.enabled !== false },
	
	// The background script does the checking and keeps the list in storage; this tab just reads it
	loadState() { return this.cache },
	
	saveState(state) {
		this.cache = state
		try { chrome.storage.local.set({ [this.KEY]: state }) } catch(ex) {}
	},
	
	savePrefs() {
		try {
			chrome.storage.local.set({
				[this.PREFS]: {
					enabled: Navigation.elements.sidebar_newitems?.enabled !== false,
					limited: this.limitedEnabled,
					offsale: this.offsaleEnabled
				}
			})
		} catch(ex) {}
	},
	
	// Only list what the person asked to be told about
	shown(items) {
		return (items || []).filter(item => {
			const kinds = item.kinds || []
			return (kinds.includes("limited") && this.limitedEnabled)
				|| (kinds.includes("offsale") && this.offsaleEnabled)
				|| (kinds.includes("onsale") && (this.limitedEnabled || this.offsaleEnabled))
		})
	},
	
	markRead() {
		const state = this.loadState()
		
		if(state.items.some(item => item.unread)) {
			for(const item of state.items) { item.unread = false }
			this.saveState(state)
			this.render()
		}
	},
	
	start() {
		if(this.started) { return }
		this.started = true
		
		const unlock = () => {
			document.removeEventListener("pointerdown", unlock, true)
			document.removeEventListener("keydown", unlock, true)
			TradeNotifier.getAudioContext()
		}
		
		document.addEventListener("pointerdown", unlock, true)
		document.addEventListener("keydown", unlock, true)
		
		document.$watch(".left-nav ul", ul => {
			new MutationObserver(() => this.render()).observe(ul, { childList: true, subtree: true })
		}, { continuous: true })
		
		this.savePrefs()
		
		try {
			chrome.storage.local.get([this.KEY], d => {
				const state = d?.[this.KEY]
				if(state && Array.isArray(state.items)) { this.cache = state }
				this.render()
				this.fillPanel()
			})
			
			// The background check saves new items here, whether or not this tab was open when they appeared
			chrome.storage.onChanged.addListener((changes, area) => {
				if(area !== "local" || !changes[this.KEY]) { return }
				
				const state = changes[this.KEY].newValue
				if(!state || !Array.isArray(state.items)) { return }
				
				const known = new Set(this.cache.items.map(item => `${item.id}:${item.at}`))
				const added = this.shown(state.items.filter(item => item.unread && !known.has(`${item.id}:${item.at}`)))
				
				this.cache = state
				this.render(added.length > 0)
				this.fillPanel()
				
				if(added.length && this.soundEnabled && document.visibilityState === "visible") {
					TradeNotifier.playSound([[660, 0], [880, 0.12], [1318.5, 0.24]])
				}
			})
		} catch(ex) {}
	},
	
	get unreadCount() {
		return this.shown(this.loadState().items).filter(item => item.unread).length
	},
	
	render(isNew) {
		const link = document.querySelector(".btr-nav-node-sidebar_newitems a")
		if(!link) { return }
		
		let badge = link.querySelector(":scope > .btr-newitems-badge")
		const count = this.unreadCount
		
		if(!count) {
			badge?.remove()
			return
		}
		
		if(!badge) {
			badge = document.createElement("span")
			badge.className = "btr-newitems-badge btr-trade-badge"
			link.append(badge)
		}
		
		const text = count > 99 ? "99+" : String(count)
		if(badge.textContent !== text) { badge.textContent = text }
		
		const title = `${count} new item${count === 1 ? "" : "s"}`
		if(badge.title !== title) { badge.title = title }
		
		if(isNew === true) {
			badge.classList.remove("btr-trade-badge-new")
			void badge.offsetWidth
			badge.classList.add("btr-trade-badge-new")
			setTimeout(() => badge.classList.remove("btr-trade-badge-new"), 5000)
		}
	},
	
	timeAgo(timestamp) {
		const seconds = Math.max(0, Math.floor((Date.now() - timestamp) / 1000))
		if(seconds < 60) { return "just now" }
		if(seconds < 3600) { return `${Math.floor(seconds / 60)}m ago` }
		if(seconds < 86400) { return `${Math.floor(seconds / 3600)}h ago` }
		return `${Math.floor(seconds / 86400)}d ago`
	},
	
	toggle(node) {
		if(this.panel?.isConnected) { this.closePanel() }
		else { this.openPanel(node) }
	},
	
	openPanel(node) {
		this.closePanel()
		
		const panel = document.createElement("div")
		panel.className = "btr-newitems-panel"
		panel.setAttribute("role", "dialog")
		panel.setAttribute("aria-label", "New Roblox items")
		document.body.append(panel)
		this.panel = panel
		this.panelAnchor = node
		
		this.fillPanel()
		this.positionPanel()
		
		this.onOutside = ev => {
			if(!panel.contains(ev.target) && !node.contains(ev.target)) { this.closePanel() }
		}
		
		this.onKey = ev => { if(ev.key === "Escape") { this.closePanel() } }
		
		document.addEventListener("pointerdown", this.onOutside, true)
		document.addEventListener("keydown", this.onKey, true)
		window.addEventListener("resize", () => this.positionPanel())
		
		// Opening the list counts as seeing everything in it
		this.markRead()
	},
	
	positionPanel() {
		const panel = this.panel
		const anchor = this.panelAnchor
		if(!panel?.isConnected || !anchor?.isConnected) { return }
		
		const rect = anchor.getBoundingClientRect()
		const width = panel.offsetWidth
		const height = panel.offsetHeight
		
		const left = Math.min(rect.right + 8, window.innerWidth - width - 8)
		const top = Math.max(8, Math.min(rect.top, window.innerHeight - height - 8))
		
		panel.style.left = `${Math.max(8, left)}px`
		panel.style.top = `${top}px`
	},
	
	closePanel() {
		this.panel?.remove()
		this.panel = null
		
		document.removeEventListener("pointerdown", this.onOutside, true)
		document.removeEventListener("keydown", this.onKey, true)
	},
	
	fillPanel() {
		const panel = this.panel
		if(!panel?.isConnected) { return }
		
		const items = this.shown(this.loadState().items)
		
		const title = document.createElement("div")
		title.className = "btr-newitems-title"
		title.textContent = "New Roblox Items"
		
		const sub = document.createElement("div")
		sub.className = "btr-newitems-sub"
		sub.textContent = "Limited, off-sale and newly on-sale items from Roblox"
		
		const children = [title, sub]
		
		if(!items.length) {
			const empty = document.createElement("div")
			empty.className = "btr-newitems-empty"
			empty.textContent = "Nothing new yet. Roblox is checked every few minutes, even when no Roblox tab is open."
			children.push(empty)
		}
		
		for(const item of items) {
			const row = document.createElement("a")
			row.className = "btr-newitems-row"
			row.href = `https://www.roblox.com/catalog/${item.id}`
			
			const img = document.createElement("img")
			img.alt = ""
			img.src = `https://www.roblox.com/asset-thumbnail/image?assetId=${item.id}&width=110&height=110&format=png`
			img.addEventListener("error", () => { img.style.visibility = "hidden" })
			
			const text = document.createElement("div")
			text.className = "btr-newitems-text"
			
			const name = document.createElement("div")
			name.className = "btr-newitems-name"
			name.textContent = item.name
			
			const meta = document.createElement("div")
			meta.className = "btr-newitems-meta"
			
			for(const kind of item.kinds || []) {
				const tag = document.createElement("span")
				tag.className = `btr-newitems-tag btr-newitems-tag-${kind}`
				tag.textContent = kind === "limited" ? "Limited" : kind === "onsale" ? "Now on sale" : "Off-sale"
				meta.append(tag)
			}
			
			const when = document.createElement("span")
			when.textContent = this.timeAgo(item.at)
			meta.append(when)
			
			text.append(name, meta)
			row.append(img, text)
			children.push(row)
		}
		
		panel.replaceChildren(...children)
		this.positionPanel()
	}
}
