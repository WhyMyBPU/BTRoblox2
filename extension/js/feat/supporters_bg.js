"use strict"

// Supporter badges: a small public JSON file lists user ids and an emoji each. Every copy of the
// extension reads it (so new badges show up without an update); only the owner can change it, using
// a GitHub token that is typed into the admin panel and stored in this browser only.
//
// This file runs in the background page. It only ever downloads data, never code, and every value is
// checked before it is used.

// Where everyone's copy of the extension reads the list from.
const SUPPORTERS_SOURCE = { owner: "WhyMyBPU", repo: "btroblox2-supporters", branch: "main", path: "supporters.json" }

const SupportersBg = {
	CACHE_TTL: 10 * 60e3,
	MAX_ENTRIES: 5000,
	
	cache: null, // { at, list }
	fetching: null,
	
	isEmoji(value) {
		if(typeof value !== "string") { return false }
		
		const text = value.trim()
		if(!text || text.length > 24) { return false }
		if(!/^[\p{Extended_Pictographic}\p{Emoji_Modifier}‍️⃣\u{1F1E6}-\u{1F1FF}\u{E0020}-\u{E007F}]+$/u.test(text)) { return false }
		
		try { return [...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text)].length <= 3 }
		catch(ex) { return true }
	},
	
	cleanList(raw) {
		const source = raw?.supporters && typeof raw.supporters === "object" ? raw.supporters : {}
		const list = {}
		let count = 0
		
		for(const [id, emoji] of Object.entries(source)) {
			if(count >= this.MAX_ENTRIES) { break }
			if(!/^[1-9]\d{0,14}$/.test(id) || !this.isEmoji(emoji)) { continue }
			
			list[id] = emoji.trim()
			count++
		}
		
		return list
	},
	
	async getConfig() {
		const stored = await new Promise(resolve => STORAGE.get(["btrAdminConfig"], data => resolve(data?.btrAdminConfig || {})))
		
		const owner = stored.owner || SUPPORTERS_SOURCE.owner
		const repo = stored.repo || SUPPORTERS_SOURCE.repo
		
		return {
			token: stored.token || "",
			owner, repo,
			branch: stored.branch || SUPPORTERS_SOURCE.branch,
			path: stored.path || SUPPORTERS_SOURCE.path,
			configured: !!(owner && repo)
		}
	},
	
	validSource(config) {
		return /^[\w.-]{1,100}$/.test(config.owner) && /^[\w.-]{1,100}$/.test(config.repo)
			&& /^[\w./-]{1,100}$/.test(config.branch) && /^[\w./-]{1,100}$/.test(config.path) && !config.path.includes("..")
	},
	
	async fetchList() {
		const config = await this.getConfig()
		if(!config.configured || !this.validSource(config)) { return {} }
		
		const url = `https://raw.githubusercontent.com/${config.owner}/${config.repo}/${config.branch}/${config.path}?t=${Math.floor(Date.now() / 60e3)}`
		const res = await fetch(url, { cache: "no-store", credentials: "omit" })
		
		if(!res.ok) { throw new Error(`Supporter list returned ${res.status}`) }
		
		const list = this.cleanList(await res.json())
		this.cache = { at: Date.now(), list }
		STORAGE.set({ btrSupportersCache: this.cache })
		
		return list
	},
	
	request() {
		if(!this.fetching) {
			this.fetching = this.fetchList().finally(() => { this.fetching = null })
		}
		
		return this.fetching
	},
	
	// ---- Owner-only editing through the GitHub API ----
	
	toBase64(text) {
		const bytes = new TextEncoder().encode(text)
		let binary = ""
		
		for(let i = 0; i < bytes.length; i += 0x8000) {
			binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
		}
		
		return btoa(binary)
	},
	
	fromBase64(data) {
		const binary = atob(String(data).replace(/\s/g, ""))
		return new TextDecoder().decode(Uint8Array.from(binary, ch => ch.charCodeAt(0)))
	},
	
	async github(config, method, body) {
		const url = `https://api.github.com/repos/${config.owner}/${config.repo}/contents/${config.path}` + (method === "GET" ? `?ref=${encodeURIComponent(config.branch)}` : "")
		
		return fetch(url, {
			method,
			cache: "no-store",
			credentials: "omit",
			headers: {
				"Accept": "application/vnd.github+json",
				"Authorization": `Bearer ${config.token}`,
				"X-GitHub-Api-Version": "2022-11-28",
				...(body ? { "Content-Type": "application/json" } : {})
			},
			body: body ? JSON.stringify(body) : undefined
		})
	},
	
	async adminConfig() {
		const config = await this.getConfig()
		
		if(!config.token) { throw new Error("Add your GitHub token first.") }
		if(!config.configured || !this.validSource(config)) { throw new Error("Set the repository first (owner/repo).") }
		
		return config
	},
	
	// Turns a GitHub error response into a message that says what GitHub actually objected to
	async denied(res) {
		let detail = ""
		
		try { detail = String((await res.clone().json())?.message || "").slice(0, 160) } catch(ex) {}
		
		const hint = res.status === 401
			? "The token is wrong, expired or was copied with a missing character. Paste a fresh one."
			: "The token can't edit this repository. Check it was created for this repo with Contents set to Read and write."
		
		return `GitHub said no (${res.status}${detail ? `: ${detail}` : ""}). ${hint}`
	},
	
	async adminLoad(config) {
		const res = await this.github(config, "GET")
		
		if(res.status === 404) { return { sha: null, list: {} } }
		if(res.status === 401 || res.status === 403) { throw new Error(await this.denied(res)) }
		if(!res.ok) { throw new Error(`GitHub returned ${res.status}.`) }
		
		const json = await res.json()
		let parsed = {}
		
		try { parsed = JSON.parse(this.fromBase64(json.content)) } catch(ex) {}
		
		return { sha: json.sha, list: this.cleanList(parsed) }
	},
	
	async adminApply(op) {
		const config = await this.adminConfig()
		
		for(let attempt = 0; attempt < 2; attempt++) {
			const { sha, list } = await this.adminLoad(config)
			
			if(op.op === "set") {
				if(!/^[1-9]\d{0,14}$/.test(String(op.id))) { throw new Error("That doesn't look like a Roblox user id.") }
				if(!this.isEmoji(op.emoji)) { throw new Error("Enter a single emoji.") }
				list[String(op.id)] = op.emoji.trim()
			} else if(op.op === "remove") {
				delete list[String(op.id)]
			} else {
				throw new Error("Unknown action.")
			}
			
			const sorted = Object.fromEntries(Object.entries(list).sort((a, b) => Number(a[0]) - Number(b[0])))
			const content = this.toBase64(JSON.stringify({ version: 1, supporters: sorted }, null, "\t") + "\n")
			
			const res = await this.github(config, "PUT", {
				message: op.op === "set" ? `Add supporter ${op.id}` : `Remove supporter ${op.id}`,
				content,
				branch: config.branch,
				...(sha ? { sha } : {})
			})
			
			if(res.status === 409 || res.status === 422) { continue } // someone changed the file between our read and write: retry once
			if(res.status === 401 || res.status === 403) { throw new Error(await this.denied(res)) }
			if(!res.ok) { throw new Error(`GitHub returned ${res.status}.`) }
			
			this.cache = { at: Date.now(), list: sorted }
			STORAGE.set({ btrSupportersCache: this.cache })
			return sorted
		}
		
		throw new Error("The file kept changing while saving. Try again.")
	}
}

STORAGE.get(["btrSupportersCache"], data => {
	if(data?.btrSupportersCache && !SupportersBg.cache) { SupportersBg.cache = data.btrSupportersCache }
})

contentScript.listen({
	requestSupporters(_, respond) {
		const cache = SupportersBg.cache
		
		if(cache && Date.now() - cache.at < SupportersBg.CACHE_TTL) {
			return respond(cache.list)
		}
		
		if(cache) { respond(cache.list, true) } // show the older copy right away, then the fresh one
		
		SupportersBg.request().then(list => respond(list), () => { if(!cache) { respond({}) } else { respond.cancel() } })
	},
	
	async adminStatus(_, respond) {
		const config = await SupportersBg.getConfig()
		respond({ hasToken: !!config.token, owner: config.owner, repo: config.repo, branch: config.branch, path: config.path })
	},
	
	adminSetup(data, respond) {
		const next = {
			owner: String(data?.owner ?? "").trim(),
			repo: String(data?.repo ?? "").trim(),
			branch: String(data?.branch || "main").trim(),
			path: String(data?.path || "supporters.json").trim()
		}
		
		if(!SupportersBg.validSource(next)) { return respond({ error: "Check the repository details (owner, repo, branch and file path)." }) }
		
		STORAGE.get(["btrAdminConfig"], stored => {
			const previous = stored?.btrAdminConfig || {}
			const token = String(data?.token || "").trim() || previous.token || ""
			
			STORAGE.set({ btrAdminConfig: { ...next, token } }, () => {
				SupportersBg.cache = null
				respond({ ok: true })
			})
		})
	},
	
	adminForget(_, respond) {
		STORAGE.remove(["btrAdminConfig"], () => { SupportersBg.cache = null; respond({ ok: true }) })
	},
	
	async adminLoad(_, respond) {
		try {
			const config = await SupportersBg.adminConfig()
			respond({ list: (await SupportersBg.adminLoad(config)).list })
		} catch(ex) { respond({ error: ex.message || "Something went wrong." }) }
	},
	
	async adminApply(op, respond) {
		try { respond({ list: await SupportersBg.adminApply(op || {}) }) }
		catch(ex) { respond({ error: ex.message || "Something went wrong." }) }
	}
})
