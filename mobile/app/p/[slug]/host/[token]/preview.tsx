// The web's "See what guests see" address (/p/<slug>/host/<token>/preview). The app
// opens it only on the web (openOnWeb), but the phone's app-link patterns for host
// links (/p/*/host/*) match it too, so if it ever reaches the app it is what it
// carries: a host link, kept and opened like one.
export { default } from './index'
