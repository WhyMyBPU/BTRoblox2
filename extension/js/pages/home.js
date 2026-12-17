"use strict"

pageInit.home = () => {
	if(SETTINGS.get("home.favoritesAtTop") || SETTINGS.get("home.continueAtTop") || SETTINGS.get("home.mergeRecommended")) {
		injectScript.call("favoritesAtTop", () => {
			hijackXHR(request => {
				if(request.method === "POST" && request.url.match(/^https:\/\/apis\.roblox\.com\/discovery-api\/omni-recommendation(-metadata)?$/i)) {
					request.onResponse.push(json => {
						if((settings.home.favoritesAtTop || settings.home.continueAtTop || settings.home.mergeRecommended) && json?.sorts) {
							const labelOf = sort => [sort.topic, sort.topicName, sort.name, sort.displayName].find(x => typeof x === "string") || ""
							const isFriendsSort = sort => /friend|connection/i.test(labelOf(sort)) || /avatar/i.test(String(sort.treatmentType ?? "")) || sort.recommendationList?.[0]?.contentType === "User"
							const isRecommendedSort = sort => /^\s*recommended for you\s*$/i.test(labelOf(sort))
							// puts a sort directly under the Friends row; if there is no Friends sort we use fallbackIndex
							const placeUnderFriends = (sort, fallbackIndex) => {
								json.sorts.splice(json.sorts.indexOf(sort), 1)
								const friendsIndex = json.sorts.findIndex(isFriendsSort)
								let at = friendsIndex >= 0 ? friendsIndex + 1 : fallbackIndex(json.sorts)
								const recommendedIndex = json.sorts.findIndex(isRecommendedSort)
								if(sort === continueSort && recommendedIndex >= 0 && at > recommendedIndex) { at = recommendedIndex }
								json.sorts.splice(Math.min(at, json.sorts.length), 0, sort)
							}
							const favoritesSort = json.sorts.find(x => x.topicId === 100000001)
							const continueSort = json.sorts.find(x => x.topicId === 100000003)
							console.log("[BTRoblox²] home rows:", json.sorts.map(x => labelOf(x) + " [" + (x.topicId ?? "") + "]"))

							if(settings.home.favoritesAtTop) {
								if(favoritesSort) { placeUnderFriends(favoritesSort, () => 1) }
								if(continueSort) { placeUnderFriends(continueSort, () => 1) }
							}

							// Continue goes right under the Friends row, above Recommended and everything else
							if(settings.home.continueAtTop && continueSort) {
								placeUnderFriends(continueSort, sorts => { const r = sorts.findIndex(isRecommendedSort); return r >= 0 ? r : 0 })
							}

							// Fold repeated "Recommended For You" rows into the first one
							if(settings.home.mergeRecommended) {
								const label = sort => [sort.topic, sort.topicName, sort.name, sort.displayName].find(x => typeof x === "string") || ""
								const isRecommended = sort => /^\s*recommended for you\s*$/i.test(label(sort))
								const recommended = json.sorts.filter(isRecommended)
								const first = recommended[0]
								
								if(first && Array.isArray(first.recommendationList)) {
									const keyOf = item => `${item?.contentType}:${item?.contentId}`
									const seen = new Set(first.recommendationList.map(keyOf))
									
									for(const extra of recommended.slice(1)) {
										// only merge when the list is in the shape we expect, otherwise leave that row alone
										if(!Array.isArray(extra.recommendationList)) { continue }
										
										for(const item of extra.recommendationList) {
											if(!seen.has(keyOf(item))) {
												seen.add(keyOf(item))
												first.recommendationList.push(item)
											}
										}
										
										json.sorts.splice(json.sorts.indexOf(extra), 1)
									}
								}
							}
						}
					})
				}
			})
		})
	}
	
	if(SETTINGS.get("home.showRecommendationPlayerCount")) {
		injectScript.call("showRecommendationPlayerCount", () => {
			reactHook.hijackConstructor(
				props => "wideTileType" in props && "gameData" in props && "playerCountStyle" in props,
				(target, thisArg, args) => {
					const props = args[0]
					props.playerCountStyle = "Footer"
					return target.apply(thisArg, args)
				}
			)
		})
	}
	
	if(SETTINGS.get("home.instantGameHoverAction")) {
		injectScript.call("instantGameHoverAction", () => {
			reactHook.inject(".hover-game-tile.old-hover", elem => {
				const props = elem[0].props
				
				const [isFocused, setIsFocused] = reactHook.React.useState(false)
				
				props.className = (props.className ?? "").replace(/\bfocused\b/, "")
				props.className += " btr-game-hover-fix"
				
				if(isFocused) {
					props.className += " focused"
				}
				
				props.onMouseOver = new Proxy(props.onMouseOver ?? (() => {}), {
					apply(target, thisArg, args) {
						setIsFocused(true)
						return target.apply(thisArg, args)
					}
				})
				
				props.onMouseLeave = new Proxy(props.onMouseLeave ?? (() => {}), {
					apply(target, thisArg, args) {
						setIsFocused(false)
						return target.apply(thisArg, args)
					}
				})
			})
		})
	}
}