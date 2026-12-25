// The build prepends the loaded version to this independent module.
const stream = document.body.classList.contains("stream")
// Resolve shared UI helpers relative to the page bundle, including versioned assets.
const entry = document.querySelector(stream ? 'script[src$="stream.js"]' : 'script[src$="index.js"]')
const base = entry?.src || import.meta.url
const [{setButtonContent}, {applyTheme, getStoredTheme}] = await Promise.all([
    import(new URL("./component/icons.js", base)), import(new URL("./theme.js", base))
])
const selector = stream ? ".sidebar-stream-header-copy" : ".rail-footer"
const badge = document.createElement("button")
badge.dataset.uiVersion = loaded
badge.className = stream ? "btn desktop-button" : "rail-item"
setButtonContent(badge, "info", "UI v" + loaded)
badge.type = "button"
badge.setAttribute("aria-expanded","false")
badge.setAttribute("aria-controls","ui-update")
badge.setAttribute("aria-haspopup","dialog")
const style = document.createElement("style")
style.textContent = `
 .rail-footer .ui-theme-row { display:flex; flex-direction:column; min-width:0; gap:inherit }
 .ui-theme-row > .rail-item { width:100% }
 .sidebar-stream-header-copy [data-ui-version] { align-self:flex-start; margin-top:6px }
 .sidebar-stream-header-copy [data-ui-version] .btn-label { font:inherit; color:inherit }
 [data-ui-version] { position:relative }
 [data-ui-version][data-pending]::after {
    content:""; position:absolute; top:4px; right:4px; width:5px; height:5px; background:currentColor
 }
 @media (max-width:640px) {
    .rail-footer .ui-theme-row { flex:1; min-width:0 }
    .shell:has(.ui-theme-row) .shell-main { padding-bottom:calc(156px + var(--safe-bottom,0px)) }
 }
 #ui-update {
    position:fixed; z-index:2147483646; width:min(304px,calc(100vw - 24px));
    box-sizing:border-box; overflow-wrap:anywhere; text-align:left
 }
 #ui-update .desktop-section { padding:8px }
 #ui-update .desktop-muted { max-height:var(--details,32vh); overflow:auto }
 #ui-update .desktop-actions { margin-top:4px }
 #ui-update::before {
    content:""; position:absolute; left:var(--tip); width:12px; height:12px; background:inherit;
    border:inherit; border-top:0; border-left:0; bottom:-7px; transform:translateX(-50%) rotate(45deg)
 }
 #ui-update[data-below]::before { bottom:auto; top:-7px; transform:translateX(-50%) rotate(225deg) }
`
document.head.append(style)

function attach() {
    const host = document.querySelector(selector)
    if (!host) return
    if (stream) {
        host.append(badge)
        return
    }
    // Keep the version outside the button. The shell replaces its icon and
    // label on theme changes, and its accessible name must stay unchanged.
    const theme = host.firstElementChild
    if (!theme?.matches("button.rail-item")) return
    const row = document.createElement("div")
    row.className = "ui-theme-row"
    theme.before(row)
    row.append(badge, theme)
}
const observer = new MutationObserver(() => { if (!badge.isConnected) attach() })
observer.observe(document.body, {childList:true, subtree:true})
attach()

const endpoint = new URL("ui-version.json", location.href)
// Retired automatic releases used unscoped keys. Never inherit their
// highest version or deferrals, even while an older tab is still running.
const prefix = "ml-ui:" + channel + ":" + endpoint.pathname + ":"
const valid = value => typeof value === "string" && /^(0|[1-9]\d{0,7})(\.(0|[1-9]\d{0,7})){2}$/.test(value)
function newer(a, b) {
    const parts = b.split(".").map(Number)
    for (const [i,n] of a.split(".").map(Number).entries()) {
        if (n !== parts[i]) return n > parts[i]
    }
    return false
}

const memory = new Map()
function read(key) {
    try { return localStorage.getItem(prefix + key) ?? memory.get(key) } catch { return memory.get(key) }
}
function save(key, value) {
    memory.set(key, value)
    try { localStorage.setItem(prefix + key, value) } catch { /* private browsing */ }
}

const notice = document.createElement("aside")
notice.id = "ui-update"
notice.className = "context-menu-list"
notice.lang = "ko"
notice.setAttribute("role", "dialog")
notice.setAttribute("aria-label","UI 버전 정보")
notice.setAttribute("aria-live","polite")
let requested = false
let dismissed = ""
function closeNotice(restore = false) {
    dismissed = notice.dataset.version
    requested = false
    notice.remove()
    badge.setAttribute("aria-expanded","false")
    if (restore && badge.isConnected) badge.focus({preventScroll:true})
}

function place() {
    if (!requested) return
    const rect = badge.getBoundingClientRect()
    const center = rect.left + rect.width/2
    if (notice.isConnected) notice.style.pointerEvents = "none"
    const visible = badge.isConnected && rect.width && rect.top >= 0 && rect.bottom <= innerHeight &&
        center >= 0 && center <= innerWidth && !badge.closest(".sidebar-overlay:not(.sidebar-show)") &&
        badge.contains(document.elementFromPoint(center,rect.top + rect.height/2))
    if (notice.isConnected) notice.style.pointerEvents = ""
    if (!visible) {
        notice.remove()
        badge.setAttribute("aria-expanded","false")
        return
    }
    if (!notice.isConnected) document.body.append(notice)
    const below = rect.top < innerHeight - rect.bottom
    const room = below ? innerHeight - rect.bottom : rect.top
    notice.style.setProperty("--details",Math.max(30,room-150)+"px")
    const left = Math.max(12,Math.min(innerWidth-notice.offsetWidth-12,center-notice.offsetWidth/2))
    notice.style.left = left+"px"
    notice.style.top = (below ? rect.bottom+12 : rect.top-notice.offsetHeight-12)+"px"
    notice.style.setProperty("--tip",center-left-1+"px")
    notice.toggleAttribute("data-below",below)
    badge.setAttribute("aria-expanded","true")
}
const anchorObserver = new IntersectionObserver(place,{threshold:[0,1]})
anchorObserver.observe(badge)
new ResizeObserver(place).observe(badge)
window.addEventListener("resize",place)
document.addEventListener("scroll",place,true)
document.addEventListener("transitionend",place,true)
const sidebar = document.getElementById("sidebar-root")
if (sidebar) new MutationObserver(place).observe(sidebar,{attributes:true,attributeFilter:["class"]})
document.addEventListener("pointerdown",e=>{
    if (notice.isConnected && !notice.contains(e.target) && !badge.contains(e.target)) closeNotice()
},true)
document.addEventListener("keydown",e=>{
    if (notice.isConnected && e.key==="Escape") {
        e.preventDefault()
        e.stopPropagation()
        closeNotice(notice.contains(document.activeElement))
    }
},true)
badge.onclick = () => {
    if (notice.isConnected) return closeNotice()
    if (!notice.childElementCount) populate(loaded,"현재 사용 중인 UI 버전입니다.",false,false)
    requested = true
    place()
    notice.querySelector("button")?.focus({preventScroll:true})
}
// Controls must not send mouse or keyboard actions into the game.
for (const type of ["keydown","keyup","mousedown","mouseup","mousemove","touchstart","touchmove","touchend","wheel","click"]) {
    for (const el of [notice,badge]) el.addEventListener(type, e => e.stopPropagation())
}
function button(parent, label, action, primary = false) {
    const el = document.createElement("button")
    el.type = "button"
    el.className = primary ? "btn btn-primary desktop-button" : "btn desktop-button"
    el.textContent = label
    el.onclick = action
    parent.append(el)
}

function render({version, summary}) {
    if (!valid(version) || typeof summary !== "string" || !summary.trim() || summary.length > 240) return
    const last = read("loaded")
    const high = read("highest")
    if (newer(loaded, version) || (valid(high) && newer(high, version))) {
        closeNotice()
        notice.replaceChildren()
        badge.removeAttribute("data-pending")
        return
    }
    save("highest", version)
    const pending = newer(version, loaded)
    const updated = !pending && valid(last) && newer(loaded, last)
    if (!valid(last) || newer(loaded, last)) save("loaded", loaded)
    if (notice.dataset.version !== version || !notice.childElementCount) {
        closeNotice()
        populate(version, summary, pending, updated)
        dismissed = ""
    }
    const later = read("later") === version && Number(read("until")) > Date.now()
    if (!later && dismissed !== version && (pending || updated)) requested = true
    place()
}

function populate(version, summary, pending, updated) {
    badge.toggleAttribute("data-pending",pending)
    badge.setAttribute("aria-label",badge.textContent + (pending ? " · 업데이트 안내" : " · 버전 정보"))
    notice.dataset.version = version
    notice.replaceChildren()
    const title = document.createElement("strong")
    title.textContent = "UI v" + version + (pending ? " 업데이트가 있습니다" : updated ? " 업데이트가 적용됐습니다" : " · 현재 버전")
    const details = document.createElement("div")
    details.textContent = summary
    title.className = "desktop-status-main"
    details.className = "desktop-muted"
    const section = document.createElement("section")
    section.className = "desktop-section"
    const actions = document.createElement("div")
    actions.className = "desktop-actions"
    section.append(title, details, actions)
    notice.append(section)
    button(actions, pending ? "나중에" : "확인", () => {
        save("until", String(Date.now() + 86400000))
        save("later", version)
        closeNotice(true)
    })
    if (pending) button(actions, "새로고침", () => {
        if (stream && !window.confirm("새로고침하면 현재 스트림 연결이 끊깁니다. 계속할까요?")) return
        save("until", String(Date.now() + 86400000))
        save("later", version)
        location.reload()
    }, true)
}

let busy = false
async function check() {
    if (busy || document.hidden) return
    busy = true
    const abort = new AbortController()
    const timeout = setTimeout(() => abort.abort(), 8000)
    try {
        const url = new URL(endpoint)
        url.searchParams.set("t", String(Date.now()))
        const result = await fetch(url, {cache:"no-store", redirect:"error", mode:"same-origin", signal:abort.signal})
        if (result.ok) {
            const data = await result.json()
            if (!document.hidden && data?.channel === channel) render(data)
        }
    } catch { /* A failed update check must never interrupt the session. */ }
    finally { clearTimeout(timeout); busy = false }
}
window.addEventListener("storage", e => {
    if (stream && e.key === "mlSettings" && e.storageArea === localStorage) {
        const mode = getStoredTheme()
        if (mode !== document.documentElement.dataset.themeMode) applyTheme(mode)
    }
    if (e.key === prefix + "later" && e.newValue === notice.dataset.version) closeNotice()
})
document.addEventListener("visibilitychange", check)
window.addEventListener("pageshow", e => { if (e.persisted) check() })
setInterval(check, 60000)
check()
