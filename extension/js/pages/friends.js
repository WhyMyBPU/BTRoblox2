"use strict"

// Lists every pending friend request, past the 500 Roblox shows.
//
// Roblox returns requests 100 at a time with a cursor, so this keeps asking for the next page until
// the cursor runs out. To keep the browser responsive it only draws 100 rows at a time, and it waits
// between pages (and backs off if Roblox answers 429) so it doesn't hammer the API.
const FriendRequests = {
	PAGE_SIZE: 100,
	PAGE_DELAY: 450,
	MAX_PAGES: 1000,
	
	items: new Map(),
	cursor: "",
	seenCursors: new Set(),
	done: false,
	loading: false,
	stopRequested: false,
	serverCount: null,
	shown: 100,
	query: "",
	error: "",
	hydrating: Promise.resolve(),
	
	// sorting and filtering
	sort: "default",
	ascending: false,
	filters: { verified: false, plus: false, premium: false },
	games: new Map(), // universe id -> { name, icon }
	gamesRequested: new Set(),
	profiles: new Map(), // user id -> { verified, plus, premium, friends, followers, following, mutual }
	profileLoading: false,
	profileQueued: false,
	SORTS: {
		default: "Default",
		sentDate: "Sent date",
		mutual: "Mutual friends",
		followers: "Followers",
		friends: "Friends",
		following: "Following"
	},
	ORIGINS: {
		PhoneContactImporter: "From your contacts",
		FriendRecommendations: "Recommended you",
		PlayerSearch: "Sent from user search",
		UserProfile: "Sent from your profile",
		ProfileShare: "Sent from a share link",
		QrCode: "Sent from a QR code",
		QqContactImporter: "From your QQ contacts",
		WeChatContactImporter: "From your WeChat contacts"
	},
	NEEDS_PROFILE: ["followers", "friends", "following"],
	
	launcher: null,
	panel: null,
	
	get enabled() { return SETTINGS.get("friends.uncappedRequests") === true },
	
	wait: ms => new Promise(resolve => setTimeout(resolve, ms)),
	
	normalize(entry) {
		const id = entry?.id ?? entry?.friendRequest?.senderId ?? entry?.userId
		if(!id) { return null }
		
		return {
			id: String(id),
			name: String(entry.name ?? entry.userName ?? entry.username ?? ""),
			displayName: String(entry.displayName ?? entry.name ?? ""),
			sentAt: entry.friendRequest?.sentAt ?? null,
			origin: entry.friendRequest?.originSourceType ?? null,
			universeId: entry.friendRequest?.sourceUniverseId ? String(entry.friendRequest.sourceUniverseId) : null,
			mutual: Array.isArray(entry.mutualFriendsList) ? entry.mutualFriendsList.length : null
		}
	},
	
	async fetchPage(cursor) {
		for(let attempt = 0; attempt < 5; attempt++) {
			const res = await RobloxApi.friends.getRequests(this.PAGE_SIZE, cursor)
			
			if(res.status === 429) {
				const retryAfter = Number(res.headers.get("Retry-After"))
				await this.wait((retryAfter > 0 ? retryAfter * 1000 : 1500 * 2 ** attempt))
				continue
			}
			
			if(!res.ok) { throw new Error(`Roblox returned an error (${res.status}).`) }
			return res.json()
		}
		
		throw new Error("Roblox is limiting requests right now. Wait a minute and try again.")
	},
	
	async loadNext() {
		if(this.loading || this.done) { return 0 }
		this.loading = true
		this.error = ""
		this.updateStatus()
		
		let added = 0
		
		try {
			const json = await this.fetchPage(this.cursor)
			
			for(const entry of json?.data ?? []) {
				const item = this.normalize(entry)
				
				if(item && !this.items.has(item.id)) {
					this.items.set(item.id, item)
					added++
				}
			}
			
			const next = json?.nextPageCursor || ""
			
			// Stop when there is no next page, the cursor repeats, or a page brought nothing new.
			// Any of these means asking again would loop forever.
			if(!next || this.seenCursors.has(next) || (!added && next === this.cursor)) {
				this.done = true
			} else {
				this.seenCursors.add(next)
				this.cursor = next
			}
			
			if(!(json?.data?.length)) { this.done = true }
		} catch(ex) {
			this.error = ex.message || "Something went wrong."
		}
		
		this.loading = false
		this.renderList()
		this.updateStatus()
		if(added) { this.hydrate(); this.loadGames() }
		return added
	},
	
	// Roblox often sends the hidden requests (the ones past what its own page shows) as bare user ids.
	// Look the names up so every row has a real display name, username and a clickable profile link.
	hydrate() {
		this.hydrating = this.hydrating.then(() => this._hydrate()).catch(() => {})
		return this.hydrating
	},
	
	async _hydrate() {
		const missing = [...this.items.values()].filter(item => !item.name)
		
		for(let i = 0; i < missing.length; i += 100) {
			const chunk = missing.slice(i, i + 100)
			let json = null
			
			for(let attempt = 0; attempt < 4 && !json; attempt++) {
				try {
					const res = await RobloxApi.users.lookupUsers(chunk.map(item => Number(item.id)))
					
					if(res.status === 429) {
						const retryAfter = Number(res.headers.get("Retry-After"))
						await this.wait(retryAfter > 0 ? retryAfter * 1000 : 1500 * 2 ** attempt)
					} else if(res.ok) {
						json = await res.json()
					} else {
						break
					}
				} catch(ex) { break }
			}
			
			for(const user of json?.data ?? []) {
				const item = this.items.get(String(user.id))
				
				if(item) {
					item.name = String(user.name ?? "")
					item.displayName = String(user.displayName ?? user.name ?? "")
				}
			}
			
			this.refreshNames()
			if(i + 100 < missing.length) { await this.wait(this.PAGE_DELAY) }
		}
	},
	
	// Update rows that were already drawn before their names arrived
	refreshNames() {
		const list = this.panel?.querySelector(".btr-fr-list")
		if(!list) { return }
		
		for(const row of list.children) {
			const item = this.items.get(row.dataset.userId)
			if(!item) { continue }
			
			row.querySelector(".btr-fr-display").textContent = item.displayName || item.name || `User ${item.id}`
			row.querySelector(".btr-fr-user").textContent = item.name ? `@${item.name}` : ""
		}
	},
	
	async loadAll() {
		if(this.loading) { return }
		this.stopRequested = false
		
		for(let pages = 0; pages < this.MAX_PAGES && !this.done && !this.stopRequested; pages++) {
			await this.loadNext()
			if(this.error) { break }
			await this.wait(this.PAGE_DELAY)
		}
		
		this.stopRequested = false
		await this.hydrating
		this.updateStatus()
	},
	
	async loadCount() {
		try {
			const res = await RobloxApi.friends.getRequestCount()
			
			if(res.ok) {
				const count = (await res.json())?.count
				if(Number.isFinite(count)) { this.serverCount = count }
			}
		} catch(ex) {}
		
		this.updateStatus()
	},
	
	get usingProfiles() {
		return this.NEEDS_PROFILE.includes(this.sort) || this.filters.verified || this.filters.plus || this.filters.premium
	},
	
	get filtered() {
		const query = this.query.trim().toLowerCase()
		let all = [...this.items.values()]
		
		if(query) {
			all = all.filter(item => item.name.toLowerCase().includes(query) || item.displayName.toLowerCase().includes(query) || item.id === query)
		}
		
		const f = this.filters
		
		if(f.verified || f.plus || f.premium) {
			all = all.filter(item => {
				const p = this.profiles.get(item.id)
				if(!p) { return false } // not looked up yet, so it can't be matched
				return (!f.verified || p.verified) && (!f.plus || p.plus) && (!f.premium || p.premium)
			})
		}
		
		const when = item => (item.sentAt ? Date.parse(item.sentAt) || 0 : 0)
		const num = (item, key) => this.profiles.get(item.id)?.[key] ?? -1
		
		// Roblox hands requests over newest first, so equal items keep that order.
		// Low-to-high flips only the compared value, so people with no data always stay at the end.
		const dir = this.ascending ? -1 : 1
		const order = all.map((item, i) => [item, i])
		const byValue = (get, unknownLast) => (a, b) => {
			const x = get(a[0]), y = get(b[0])
			if(unknownLast && (x < 0 || y < 0)) { return x < 0 && y < 0 ? 0 : (x < 0 ? 1 : -1) }
			return (y - x) * dir
		}
		
		const cmp = {
			sentDate: byValue(when, false),
			mutual: byValue(item => item.mutual ?? -1, false),
			followers: byValue(item => num(item, "followers"), true),
			friends: byValue(item => num(item, "friends"), true),
			following: byValue(item => num(item, "following"), true)
		}[this.sort] || (() => 0)
		
		order.sort((a, b) => cmp(a, b) || (this.sort === "default" && this.ascending ? b[1] - a[1] : a[1] - b[1]))
		return order.map(x => x[0])
	},
	
	// Badges and counts come from each person's profile header. Looked up only when a sort or filter needs them, a few at a time.
	async ensureProfiles() {
		if(this.profileLoading) { this.profileQueued = true; return }
		this.profileLoading = true
		
		try {
			do {
				this.profileQueued = false
				const missing = [...this.items.keys()].filter(id => !this.profiles.has(id))
				
				for(let i = 0; i < missing.length && this.panel; i += 25) {
					const chunk = missing.slice(i, i + 25)
					let json = null
					
					for(let attempt = 0; attempt < 4 && !json; attempt++) {
						try {
							const res = await RobloxApi.profiles.getHeaders(chunk)
							
							if(res.status === 429) {
								const retryAfter = Number(res.headers.get("Retry-After"))
								await this.wait(retryAfter > 0 ? retryAfter * 1000 : 1500 * 2 ** attempt)
							} else if(res.ok) {
								json = await res.json()
							} else {
								break
							}
						} catch(ex) { break }
					}
					
					for(const id of chunk) {
						const header = json?.profiles?.[id]?.components?.UserProfileHeader
						const counts = header?.counts
						
						// people Roblox gave no details for still count as looked up (as unknown), so we don't ask again forever
						this.profiles.set(id, {
							verified: !!header?.isVerified,
							plus: !!header?.isRobloxPlus,
							premium: !!header?.isPremium,
							friends: counts?.isFriendsCountEnabled === false ? -1 : (counts?.friendsCount ?? -1),
							followers: counts?.isFollowersCountEnabled === false ? -1 : (counts?.followersCount ?? -1),
							following: counts?.isFollowingsCountEnabled === false ? -1 : (counts?.followingsCount ?? -1)
						})
					}
					
					this.profileProgress = `${Math.min(i + 25, missing.length)}/${missing.length}`
					this.renderList()
					await this.wait(350)
				}
			} while(this.profileQueued && this.panel)
		} finally {
			this.profileLoading = false
			this.profileProgress = ""
			if(this.panel) { this.renderList() }
		}
	},
	
	fmtCount(n) {
		if(n < 0) { return "" }
		if(n >= 1e6) { return `${+(n / 1e6).toFixed(1)}M` }
		if(n >= 1e3) { return `${+(n / 1e3).toFixed(1)}K` }
		return String(n)
	},
	
	// What a card says about how the request reached you, or the detail you're sorting by
	sentText(item) {
		const t = item.sentAt ? Date.parse(item.sentAt) : 0
		// Roblox uses year 1 as "unknown"
		return t && new Date(t).getUTCFullYear() > 1 ? `Sent at ${new Date(t).toLocaleString()}` : ""
	},
	
	statText(item) {
		const p = this.profiles.get(item.id)
		const plural = (n, word) => `${this.fmtCount(n)} ${word}${n === 1 ? "" : "s"}`
		
		switch(this.sort) {
			case "mutual": return item.mutual ? plural(item.mutual, "mutual friend") : "No mutual friends"
			case "followers": return p && p.followers >= 0 ? plural(p.followers, "follower") : (p ? "Followers hidden" : "Looking up…")
			case "friends": return p && p.friends >= 0 ? `${this.fmtCount(p.friends)} friends` : (p ? "Friends hidden" : "Looking up…")
			case "following": return p && p.following >= 0 ? `${this.fmtCount(p.following)} following` : (p ? "Following hidden" : "Looking up…")
		}
		
		return ""
	},
	
	// Fills in the card's footer: sort detail if sorting by one, otherwise where the request came from
	fillCard(card, item) {
		const set = (cls, text) => {
			const el = card.querySelector(cls)
			if(el.textContent !== text) { el.textContent = text }
		}
		
		set(".btr-fr-sent", this.sentText(item))
		
		const foot = card.querySelector(".btr-fr-from")
		const stat = this.statText(item)
		const game = item.universeId ? this.games.get(item.universeId) : null
		
		foot.replaceChildren()
		
		if(stat) {
			foot.append(stat)
		} else if(game?.name) {
			if(game.icon) {
				const icon = document.createElement("img")
				icon.className = "btr-fr-gameicon"
				icon.alt = ""
				icon.src = game.icon
				foot.append(icon)
			}
			
			foot.append("Sent from ")
			
			const link = document.createElement("a")
			link.href = game.rootPlaceId ? `/games/${game.rootPlaceId}/` : `/games/refer?PlaceId=0`
			link.textContent = game.name
			link.target = "_blank"
			link.rel = "noopener noreferrer"
			foot.append(link)
		} else if(item.origin === "InGame" || item.universeId) {
			foot.append("Sent from a game")
		} else if(this.ORIGINS[item.origin]) {
			foot.append(this.ORIGINS[item.origin])
		}
	},
	
	// Names and icons of the games people added you from
	async loadGames() {
		const wanted = [...this.items.values()].map(item => item.universeId).filter(id => id && !this.gamesRequested.has(id))
		const ids = [...new Set(wanted)]
		
		for(const id of ids) { this.gamesRequested.add(id) }
		
		await Promise.all(ids.map(async id => {
			try {
				const [details, icons] = await Promise.all([
					RobloxApi.games.getGameDetails.batch(id),
					RobloxApi.thumbnails.getGameIcons.batch(id, "50x50").catch(() => null)
				])
				
				const game = details?.data?.find(x => String(x.id) === id)
				if(!game) { return }
				
				this.games.set(id, {
					name: String(game.name ?? ""),
					rootPlaceId: game.rootPlaceId || null,
					icon: icons?.data?.find(x => String(x.targetId) === id)?.imageUrl || ""
				})
			} catch(ex) {}
		}))
		
		this.refreshFooters()
	},
	
	refreshFooters() {
		const list = this.panel?.querySelector(".btr-fr-list")
		if(!list) { return }
		
		for(const card of list.children) {
			const item = this.items.get(card.dataset.userId)
			if(item) { this.fillCard(card, item) }
		}
	},
	
	statusText() {
		const loaded = this.items.size
		const fmt = n => n.toLocaleString()
		
		if(this.error) { return this.error }
		
		if(this.done) {
			let text = `All ${fmt(loaded)} request${loaded === 1 ? "" : "s"} loaded.`
			if(this.serverCount !== null && this.serverCount > loaded) { text += ` Roblox's own count says ${fmt(this.serverCount)}; it may include requests it doesn't list.` }
			return text
		}
		
		if(this.loading) { return `Loading… ${fmt(loaded)} loaded${this.serverCount ? ` of about ${fmt(this.serverCount)}` : ""}` }
		return `${fmt(loaded)} loaded${this.serverCount ? ` of about ${fmt(this.serverCount)}` : ""}`
	},
	
	updateStatus() {
		if(this.launcher) {
			const total = this.done ? this.items.size : Math.max(this.serverCount ?? 0, this.items.size)
			this.launcher.querySelector(".btr-fr-launch-count").textContent = total ? total.toLocaleString() : ""
		}
		
		if(!this.panel) { return }
		
		const total = this.done ? this.items.size : Math.max(this.serverCount ?? 0, this.items.size)
		const totalText = total ? `(${total.toLocaleString()}${this.done ? "" : "+"})` : ""
		this.panel.querySelector(".btr-fr-total").textContent = totalText
		
		this.panel.querySelector(".btr-fr-status").textContent = this.statusText()
		this.panel.querySelector(".btr-fr-status").classList.toggle("btr-fr-error", !!this.error)
		
		const next = this.panel.querySelector(".btr-fr-next")
		const all = this.panel.querySelector(".btr-fr-all")
		const stop = this.panel.querySelector(".btr-fr-stop")
		
		next.disabled = this.loading || this.done
		all.disabled = this.loading || this.done
		next.hidden = all.hidden = this.done
		stop.hidden = !(this.loading && !this.stopRequested)
		
		const more = this.panel.querySelector(".btr-fr-more")
		const remaining = this.filtered.length - this.shown
		more.hidden = remaining <= 0
		more.textContent = `Show ${Math.min(remaining, this.PAGE_SIZE)} more (${Math.max(remaining, 0).toLocaleString()} not shown yet)`
	},
	
	makeRow(item) {
		const card = document.createElement("div")
		card.className = "btr-fr-row"
		card.dataset.userId = item.id
		
		const avatar = document.createElement("a")
		avatar.className = "btr-fr-avatarlink"
		avatar.href = `/users/${item.id}/profile`
		avatar.target = "_blank"
		avatar.rel = "noopener noreferrer"
		
		const img = document.createElement("img")
		img.alt = ""
		img.className = "btr-fr-avatar"
		avatar.append(img)
		
		const name = document.createElement("a")
		name.className = "btr-fr-name"
		name.href = `/users/${item.id}/profile`
		name.target = "_blank"
		name.rel = "noopener noreferrer"
		
		const display = document.createElement("span")
		display.className = "btr-fr-display"
		display.textContent = item.displayName || item.name || `User ${item.id}`
		
		const user = document.createElement("span")
		user.className = "btr-fr-user"
		user.textContent = item.name ? `@${item.name}` : ""
		
		name.append(display, user)
		
		const sent = document.createElement("span")
		sent.className = "btr-fr-sent"
		
		const from = document.createElement("span")
		from.className = "btr-fr-from"
		
		const note = document.createElement("span")
		note.className = "btr-fr-note"
		
		const text = document.createElement("div")
		text.className = "btr-fr-middle"
		text.append(name, sent, from, note)
		
		const top = document.createElement("div")
		top.className = "btr-fr-cardtop"
		top.append(avatar, text)
		
		const ignore = document.createElement("button")
		ignore.type = "button"
		ignore.className = "btr-fr-btn btr-fr-ignore"
		ignore.textContent = "Ignore"
		ignore.addEventListener("click", () => this.respond(item, card, false))
		
		const accept = document.createElement("button")
		accept.type = "button"
		accept.className = "btr-fr-btn btr-fr-accept"
		accept.textContent = "Accept"
		accept.addEventListener("click", () => this.respond(item, card, true))
		
		const buttons = document.createElement("div")
		buttons.className = "btr-fr-cardbtns"
		buttons.append(ignore, accept)
		
		card.append(top, buttons)
		this.fillCard(card, item)
		return card
	},
	
	async respond(item, row, accept) {
		const buttons = row.querySelectorAll("button")
		const note = row.querySelector(".btr-fr-note")
		buttons.forEach(b => { b.disabled = true })
		note.textContent = ""
		
		try {
			const res = await (accept ? RobloxApi.friends.acceptRequest(item.id) : RobloxApi.friends.declineRequest(item.id))
			
			if(res.ok) {
				this.items.delete(item.id)
				if(this.serverCount) { this.serverCount-- }
				row.remove()
				this.updateStatus()
				return
			}
			
			let message = res.status === 429 ? "Roblox is limiting requests. Wait a moment and try again." : `Roblox said no (${res.status}).`
			
			try { message = (await res.json())?.errors?.[0]?.message || message } catch(ex) {}
			note.textContent = message
		} catch(ex) {
			note.textContent = "Could not reach Roblox."
		}
		
		buttons.forEach(b => { b.disabled = false })
	},
	
	renderList() {
		const list = this.panel?.querySelector(".btr-fr-list")
		if(!list) { return }
		
		const items = this.filtered
		const visible = items.slice(0, this.shown)
		const existing = new Map([...list.children].map(el => [el.dataset.userId, el]))
		
		// Rows in the sorted order, reusing the ones already drawn
		const rows = visible.map(item => {
			const row = existing.get(item.id) || this.makeRow(item)
			this.fillCard(row, item)
			return row
		})
		
		list.replaceChildren(...rows)
		
		const empty = this.panel.querySelector(".btr-fr-empty")
		empty.hidden = visible.length > 0 || this.loading
		const filtering = this.query || this.filters.verified || this.filters.plus || this.filters.premium
		empty.textContent = this.profileLoading && this.usingProfiles ? "Looking up details…" : (filtering ? "No loaded requests match." : (this.done ? "No friend requests." : "Nothing loaded yet."))
		empty.hidden = visible.length > 0 || this.loading
		
		this.loadThumbnails(list)
		this.updateStatus()
	},
	
	loadThumbnails(list) {
		for(const img of list.querySelectorAll("img.btr-fr-avatar:not([data-requested])")) {
			img.dataset.requested = "1"
			const id = img.closest(".btr-fr-row").dataset.userId
			
			const request = retry => RobloxApi.thumbnails.getAvatarHeadshots.batch(id).then(json => {
				const url = json?.data?.find(x => String(x.targetId) === id)?.imageUrl
				
				if(url) { img.src = url }
				else if(retry) { setTimeout(() => request(false), 1500) }
			}).catch(() => {})
			
			request(true)
		}
	},
	
	open() {
		if(this.panel) { return }
		
		const panel = document.createElement("div")
		panel.className = "btr-fr-overlay"
		panel.innerHTML = `
			<div class="btr-fr-panel" role="dialog" aria-label="All friend requests">
				<div class="btr-fr-header">
					<h2>Friend Requests <span class="btr-fr-total"></span></h2>
					<div class="btr-fr-controls">
						<button type="button" class="btr-fr-btn btr-fr-ignoreall">Ignore All</button>
						<select class="btr-fr-sort" aria-label="Sort by"></select>
						<div class="btr-fr-filterwrap">
							<button type="button" class="btr-fr-iconbtn btr-fr-filterbtn" aria-label="Filtering"><svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path fill="currentColor" d="M3 4h18l-7 8.5V20l-4-2v-5.5z"/></svg><span>Filtering</span></button>
							<div class="btr-fr-filterpop" hidden>
								<label class="btr-fr-chk"><input type="checkbox" data-filter="verified"> Verified</label>
								<label class="btr-fr-chk"><input type="checkbox" data-filter="plus"> Roblox Plus</label>
								<label class="btr-fr-chk"><input type="checkbox" data-filter="premium"> Premium</label>
							</div>
						</div>
						<button type="button" class="btr-fr-iconbtn btr-fr-dir" aria-label="Reverse order" title="High to low"><svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path fill="currentColor" d="M11 4h2v12.2l4.6-4.6L19 13l-7 7-7-7 1.4-1.4 4.6 4.6z"/></svg></button>
						<button type="button" class="btr-fr-iconbtn btr-fr-refresh" aria-label="Refresh" title="Reload requests"><svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path fill="currentColor" d="M17.65 6.35A8 8 0 1 0 19.74 14h-2.08A6 6 0 1 1 12 6c1.66 0 3.14.69 4.22 1.78L13 11h7V4z"/></svg></button>
						<button type="button" class="btr-fr-close" aria-label="Close">✕</button>
					</div>
				</div>
				<div class="btr-fr-toolbar">
					<input type="search" class="btr-fr-search" placeholder="Search loaded requests…" spellcheck="false" autocomplete="off">
					<button type="button" class="btr-fr-btn btr-fr-next">Load next 100</button>
					<button type="button" class="btr-fr-btn btr-fr-accept btr-fr-all">Load all</button>
					<button type="button" class="btr-fr-btn btr-fr-stop" hidden>Stop</button>
				</div>
				<div class="btr-fr-detailnote"></div>
				<div class="btr-fr-status"></div>
				<div class="btr-fr-scroll">
					<div class="btr-fr-list"></div>
					<div class="btr-fr-empty" hidden></div>
					<button type="button" class="btr-fr-btn btr-fr-more" hidden></button>
				</div>
				<div class="btr-fr-confirm" hidden>
					<div class="btr-fr-confirmbox">
						<h3>Ignore all friend requests?</h3>
						<p>This ignores every pending request on your account, including ones that aren't loaded here. It can't be undone.</p>
						<div class="btr-fr-confirmbtns">
							<button type="button" class="btr-fr-btn btr-fr-confirmno">Cancel</button>
							<button type="button" class="btr-fr-btn btr-fr-accept btr-fr-confirmyes">Ignore all</button>
						</div>
						<div class="btr-fr-note btr-fr-confirmnote"></div>
					</div>
				</div>
			</div>`
		
		document.body.append(panel)
		this.panel = panel
		
		const $ = sel => panel.querySelector(sel)
		
		panel.addEventListener("click", ev => {
			if(ev.target === panel) { this.close() }
			if(!ev.target.closest(".btr-fr-filterwrap")) { $(".btr-fr-filterpop").hidden = true }
		})
		
		$(".btr-fr-close").addEventListener("click", () => this.close())
		$(".btr-fr-next").addEventListener("click", () => this.loadNext())
		$(".btr-fr-all").addEventListener("click", () => this.loadAll())
		$(".btr-fr-stop").addEventListener("click", () => { this.stopRequested = true; this.updateStatus() })
		
		$(".btr-fr-more").addEventListener("click", () => {
			this.shown += this.PAGE_SIZE
			this.renderList()
		})
		
		const select = $(".btr-fr-sort")
		for(const [value, label] of Object.entries(this.SORTS)) {
			const opt = document.createElement("option")
			opt.value = value
			opt.textContent = label
			select.append(opt)
		}
		select.value = this.sort
		
		const dir = $(".btr-fr-dir")
		const syncDir = () => {
			dir.classList.toggle("btr-fr-flip", this.ascending)
			dir.title = this.ascending ? "Low to high" : "High to low"
		}
		syncDir()
		
		const apply = () => {
			this.shown = this.PAGE_SIZE
			$(".btr-fr-detailnote").textContent = this.usingProfiles
				? "Follower counts and badges are looked up for the requests you have loaded, a few at a time. Load more requests, then sort again to include them."
				: ""
			
			const active = this.filters.verified || this.filters.plus || this.filters.premium
			$(".btr-fr-filterbtn").classList.toggle("btr-fr-active", !!active)
			
			if(this.usingProfiles) { this.ensureProfiles() }
			this.renderList()
		}
		
		select.addEventListener("change", () => { this.sort = select.value; apply() })
		dir.addEventListener("click", () => { this.ascending = !this.ascending; syncDir(); apply() })
		
		$(".btr-fr-filterbtn").addEventListener("click", () => {
			const pop = $(".btr-fr-filterpop")
			pop.hidden = !pop.hidden
		})
		
		for(const box of panel.querySelectorAll("input[data-filter]")) {
			box.checked = !!this.filters[box.dataset.filter]
			box.addEventListener("change", () => { this.filters[box.dataset.filter] = box.checked; apply() })
		}
		
		$(".btr-fr-refresh").addEventListener("click", () => this.reload())
		
		const confirm = $(".btr-fr-confirm")
		$(".btr-fr-ignoreall").addEventListener("click", () => {
			$(".btr-fr-confirmnote").textContent = ""
			confirm.hidden = false
		})
		$(".btr-fr-confirmno").addEventListener("click", () => { confirm.hidden = true })
		$(".btr-fr-confirmyes").addEventListener("click", () => this.ignoreAll())
		
		if(this.usingProfiles || this.sort !== "default" || this.ascending) { apply() }
		
		let timer
		$(".btr-fr-search").addEventListener("input", ev => {
			clearTimeout(timer)
			timer = setTimeout(() => {
				this.query = ev.target.value
				this.shown = this.PAGE_SIZE
				this.renderList()
			}, 150)
		})
		
		this.onKey = ev => { if(ev.key === "Escape") { this.close() } }
		document.addEventListener("keydown", this.onKey, true)
		
		this.renderList()
		
		if(!this.items.size && !this.loading) { this.loadNext() }
		this.loadCount()
	},
	
	// Start over from the newest request
	async reload() {
		if(this.loading) { return }
		this.items.clear()
		this.cursor = ""
		this.seenCursors.clear()
		this.done = false
		this.shown = this.PAGE_SIZE
		this.error = ""
		this.renderList()
		this.loadCount()
		await this.loadNext()
	},
	
	async ignoreAll() {
		const box = this.panel?.querySelector(".btr-fr-confirm")
		const note = this.panel?.querySelector(".btr-fr-confirmnote")
		const buttons = box?.querySelectorAll("button")
		if(!box) { return }
		
		buttons.forEach(b => { b.disabled = true })
		note.textContent = ""
		
		try {
			const res = await RobloxApi.friends.declineAll()
			
			if(res.ok) {
				box.hidden = true
				this.stopRequested = true
				this.serverCount = 0
				await this.wait(300)
				this.reload()
			} else {
				note.textContent = res.status === 429 ? "Roblox is limiting requests. Wait a moment and try again." : `Roblox said no (${res.status}).`
			}
		} catch(ex) {
			note.textContent = "Could not reach Roblox."
		}
		
		buttons.forEach(b => { b.disabled = false })
	},
	
	close() {
		this.stopRequested = true
		this.panel?.remove()
		this.panel = null
		document.removeEventListener("keydown", this.onKey, true)
	},
	
	// Looks for Roblox's own "Friends (500+)" / "Friend Requests (500+)" label so the button can sit
	// right next to it. Matching is by text, not class names, so it survives Roblox renaming things.
	findAnchor() {
		const label = /^\s*friend(?:s| requests?)?\s*\(\s*[\d,]+\+?\s*\)\s*$/i
		
		for(const el of document.body.querySelectorAll("h1, h2, h3, h4, h5, span, a, p, li, div, button")) {
			if(el.closest(".btr-fr-overlay, .btr-fr-launch") || el.childElementCount > 3) { continue }
			if(el.textContent.length > 40 || !label.test(el.textContent)) { continue }
			if(!el.getClientRects().length) { continue }
			
			let best = el
			while(best.childElementCount === 1 && label.test(best.firstElementChild.textContent)) { best = best.firstElementChild }
			return best
		}
		
		return null
	},
	
	placeLauncher() {
		const launcher = this.launcher
		if(!launcher) { return }
		
		const anchor = this.findAnchor()
		
		if(anchor) {
			if(launcher.previousElementSibling !== anchor || !launcher.isConnected) {
				anchor.insertAdjacentElement("afterend", launcher)
			}
			
			launcher.classList.add("btr-fr-launch-inline")
		} else {
			// Couldn't find it: float near the top right where it can't hide behind the chat button
			if(!launcher.isConnected || launcher.parentElement !== document.body) { document.body.append(launcher) }
			launcher.classList.remove("btr-fr-launch-inline")
		}
	},
	
	syncLauncher() {
		if(!this.enabled) {
			this.observer?.disconnect()
			this.observer = null
			this.launcher?.remove()
			this.launcher = null
			this.close()
			return
		}
		
		if(this.launcher) { return }
		
		const button = document.createElement("button")
		button.type = "button"
		button.className = "btr-fr-launch"
		button.title = "Show every pending friend request (BTRoblox²)"
		button.innerHTML = `<span>See all requests</span><span class="btr-fr-launch-count"></span>`
		button.addEventListener("click", () => this.open())
		
		this.launcher = button
		document.body.append(button)
		this.placeLauncher()
		this.loadCount()
		
		// Roblox draws this page with React, so the label shows up (and gets redrawn) after load
		let timer = null
		this.observer = new MutationObserver(() => {
			if(timer) { return }
			timer = setTimeout(() => { timer = null; this.placeLauncher() }, 700)
		})
		this.observer.observe(document.body, { childList: true, subtree: true })
	},
	
	init() {
		this.syncLauncher()
		
		SETTINGS.onChange((value, isDefault, path) => {
			if(path === "friends.uncappedRequests") { this.syncLauncher() }
		})
	}
}

pageInit.friends = () => {
	// Only your own list has requests
	if(!/^\/users\/friends/.test(location.pathname)) { return }
	
	document.$watch("body", () => {
		FriendRequests.init()
		RemovedFriends.initUi()
		FriendSeen.init()
	})
}
