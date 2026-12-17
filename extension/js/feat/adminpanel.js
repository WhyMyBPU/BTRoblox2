"use strict"

// The owner's id. The panel is only shown when this account is signed in.
//
// This check only decides whether the panel is *shown*. What actually protects the list is the GitHub
// token: nobody else has it, so nobody else can change the file, whatever they do to this page.
const BTR_OWNER_ID = 116588

// Looks up supporter badges (read-only, same for everyone). The background page downloads the list.
const Supporters = {
	promise: null,
	
	load() {
		return this.promise ??= new Promise(resolve => {
			const timer = setTimeout(() => resolve({}), 8000)
			
			backgroundScript.send("requestSupporters", list => {
				clearTimeout(timer)
				resolve(list && typeof list === "object" ? list : {})
			})
		})
	},
	
	async get(userId) {
		const list = await this.load()
		return Object.prototype.hasOwnProperty.call(list, String(userId)) ? list[String(userId)] : null
	}
}

const AdminPanel = {
	installed: false,
	
	call(name, data) {
		return new Promise(resolve => backgroundScript.send(name, data ?? {}, resolve))
	},
	
	maybeInstall(modal) {
		if(this.installed) { return }
		
		loggedInUserPromise.then(userId => {
			if(userId === BTR_OWNER_ID && !this.installed) { this.install(modal) }
		})
	},
	
	install(modal) {
		if(this.installed || !modal.addTab) { return }
		this.installed = true
		
		const group = document.createElement("group")
		group.className = "btr-admin-group"
		
		group.innerHTML = `
			<div class="btr-admin">
				<div class="btr-admin-card btr-admin-setup" hidden>
					<h4>Connect to GitHub</h4>
					<p class="btr-admin-hint">The supporter list is a small file in your GitHub repo. A token lets this panel edit it. It is stored in this browser only and never leaves it except to talk to GitHub.</p>
					<label>Repository <input class="btr-admin-repo" placeholder="owner/repo" spellcheck="false" autocomplete="off"></label>
					<label>Branch <input class="btr-admin-branch" placeholder="main" spellcheck="false" autocomplete="off"></label>
					<label>File <input class="btr-admin-path" placeholder="supporters.json" spellcheck="false" autocomplete="off"></label>
					<label>Token <input class="btr-admin-token" type="password" placeholder="Fine-grained token (Contents: Read and write, this repo only)" spellcheck="false" autocomplete="off"></label>
					<div class="btr-admin-actions"><button type="button" class="btn-control-xs btr-admin-save-setup">Save</button><button type="button" class="btn-control-xs btr-admin-cancel-setup" hidden>Cancel</button></div>
				</div>
				
				<div class="btr-admin-card btr-admin-main" hidden>
					<h4>Supporter badges</h4>
					<p class="btr-admin-hint">Their hover text always reads "BTRoblox² Supporter". Changes appear for everyone within about 10 minutes.</p>
					<div class="btr-admin-form">
						<input class="btr-admin-id" inputmode="numeric" placeholder="Roblox user id" spellcheck="false" autocomplete="off">
						<input class="btr-admin-emoji" placeholder="Emoji" maxlength="16" spellcheck="false" autocomplete="off">
						<button type="button" class="btn-control-xs btr-admin-add">Add / update</button>
					</div>
					<div class="btr-admin-status" role="status"></div>
					<div class="btr-admin-list"></div>
					<div class="btr-admin-actions"><button type="button" class="btn-control-xs btr-admin-reload">Reload</button><button type="button" class="btn-control-xs btr-admin-edit-setup">Connection settings</button></div>
				</div>
			</div>`
		
		modal.addTab("Admin", group)
		
		const $ = sel => group.querySelector(sel)
		const setup = $(".btr-admin-setup"), main = $(".btr-admin-main"), status = $(".btr-admin-status"), list = $(".btr-admin-list")
		
		const say = (text, isError) => {
			status.textContent = text || ""
			status.classList.toggle("btr-admin-error", !!isError)
		}
		
		const busy = value => group.querySelectorAll("button").forEach(b => { b.disabled = value })
		
		const render = entries => {
			list.replaceChildren()
			const rows = Object.entries(entries || {}).sort((a, b) => Number(a[0]) - Number(b[0]))
			
			if(!rows.length) {
				const empty = document.createElement("div")
				empty.className = "btr-admin-empty"
				empty.textContent = "No supporters yet."
				list.append(empty)
				return
			}
			
			for(const [id, emoji] of rows) {
				const row = document.createElement("div")
				row.className = "btr-admin-row"
				
				const badge = document.createElement("span")
				badge.className = "btr-admin-row-emoji"
				badge.textContent = emoji
				
				const link = document.createElement("a")
				link.href = `/users/${id}/profile`
				link.target = "_blank"
				link.rel = "noopener noreferrer"
				link.textContent = id
				link.className = "btr-admin-row-id"
				
				const remove = document.createElement("button")
				remove.type = "button"
				remove.className = "btn-control-xs"
				remove.textContent = "Remove"
				remove.addEventListener("click", () => act({ op: "remove", id }, `Removed ${id}.`))
				
				row.append(badge, link, remove)
				list.append(row)
				
				// Show the username next to the id when Roblox will tell us
				RobloxApi.users.lookupUsers([Number(id)]).then(res => res.ok ? res.json() : null).then(json => {
					const user = json?.data?.[0]
					if(user?.name) { link.textContent = `${user.displayName || user.name} (@${user.name}) · ${id}` }
				}).catch(() => {})
			}
		}
		
		const act = async (op, doneText) => {
			busy(true); say("Saving…")
			const result = await this.call("adminApply", op)
			busy(false)
			
			if(result?.error) { return say(result.error, true) }
			
			say(doneText)
			render(result.list)
			// the next profile you open should use the new list
			Supporters.promise = null
		}
		
		const load = async () => {
			busy(true); say("Loading…")
			const result = await this.call("adminLoad")
			busy(false)
			
			if(result?.error) { render({}); return say(result.error, true) }
			
			say("")
			render(result.list)
		}
		
		const showSetup = (status, canCancel) => {
			$(".btr-admin-repo").value = status.owner && status.repo ? `${status.owner}/${status.repo}` : ""
			$(".btr-admin-branch").value = status.branch || "main"
			$(".btr-admin-path").value = status.path || "supporters.json"
			$(".btr-admin-token").value = ""
			$(".btr-admin-token").placeholder = status.hasToken ? "Token saved. Leave empty to keep it." : "Fine-grained token (Contents: Read and write, this repo only)"
			$(".btr-admin-cancel-setup").hidden = !canCancel
			setup.hidden = false
			main.hidden = true
		}
		
		const start = async () => {
			const status = await this.call("adminStatus")
			
			if(!status?.hasToken || !status.owner || !status.repo) {
				showSetup(status || {}, false)
			} else {
				setup.hidden = true
				main.hidden = false
				load()
			}
			
			return status
		}
		
		let lastStatus = {}
		
		$(".btr-admin-save-setup").addEventListener("click", async () => {
			const [owner, repo] = $(".btr-admin-repo").value.trim().split("/")
			busy(true)
			
			const result = await this.call("adminSetup", {
				owner, repo,
				branch: $(".btr-admin-branch").value, path: $(".btr-admin-path").value,
				token: $(".btr-admin-token").value
			})
			
			busy(false)
			
			if(result?.error) { return say(result.error, true) }
			
			lastStatus = await start()
		})
		
		$(".btr-admin-cancel-setup").addEventListener("click", () => { setup.hidden = true; main.hidden = false })
		$(".btr-admin-edit-setup").addEventListener("click", async () => showSetup(lastStatus = await this.call("adminStatus") || {}, true))
		$(".btr-admin-reload").addEventListener("click", load)
		
		$(".btr-admin-add").addEventListener("click", () => {
			const id = $(".btr-admin-id").value.trim()
			const emoji = $(".btr-admin-emoji").value.trim()
			
			if(!/^[1-9]\d{0,14}$/.test(id)) { return say("Enter the Roblox user id (numbers only).", true) }
			if(!emoji) { return say("Enter an emoji.", true) }
			
			act({ op: "set", id, emoji }, `Saved ${emoji} for ${id}.`).then(() => {
				if(!status.classList.contains("btr-admin-error")) { $(".btr-admin-id").value = ""; $(".btr-admin-emoji").value = "" }
			})
		})
		
		start().then(s => { lastStatus = s || {} })
	}
}
