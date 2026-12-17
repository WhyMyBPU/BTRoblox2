"use strict"

// Chrome runs the background as a service worker, which loads its scripts with importScripts (same files and order as the Firefox background page)
importScripts(
	"/js/utility.js",
	"/js/background.js",
	
	"/js/feat/shareddata.js",
	"/js/feat/settings.js",
	"/js/feat/contextmenu.js",
	"/js/feat/serverdetails.js",
	"/js/feat/loadfeature.js",
	"/js/feat/blogfeed.js",
	"/js/feat/supporters_bg.js",
	"/js/feat/newitems_bg.js",
	"/js/feat/friendseen_bg.js",
	
	"/js/rbx/Constants.js",
	"/js/rbx/RobloxApi.js"
)
