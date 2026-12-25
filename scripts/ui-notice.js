// The build prepends the loaded version to this independent module.
const stream = document.body.classList.contains("stream")
const selector = stream ? ".sidebar-stream-header-copy" : ".rail-footer"
const badge = document.createElement("button")
badge.dataset.uiVersion = loaded
badge.textContent = "UI v" + loaded
badge.type = "button"
badge.setAttribute("aria-expanded","false")
badge.setAttribute("aria-controls","ui-update")
badge.setAttribute("aria-haspopup","dialog")
const style = document.createElement("style")
style.textContent = `
 .rail-footer .ui-theme-row { display:flex; flex-direction:column; min-width:0; gap:4px }
 .ui-theme-row > .rail-item { width:100% }
 button[data-ui-version] {
    display:flex; align-items:center; justify-content:center; gap:6px; width:100%;
    min-height:32px; padding:4px; margin:0; border:1px solid var(--line-strong,#77808c66);
    background:var(--surface-2,#8881); color:var(--text,inherit); border-radius:7px;
    transition:border-color .15s; font:600 12px/1.25 var(--font,system-ui); white-space:nowrap; cursor:pointer;
 }
 .sidebar-stream-header-copy button[data-ui-version] { width:auto; align-self:flex-start; margin-top:5px; padding-inline:10px }
 button[data-ui-version][data-pending]::after { content:""; width:6px; height:6px; background:#459bff; border-radius:50% }
 button[data-ui-version]:hover:not(:disabled), button[data-ui-version][aria-expanded=true] {
    background:var(--surface-2,#8882); color:var(--text,inherit); border-color:var(--muted,#888);
    box-shadow:0 1px 3px #0001; transform:none; transition:border-color .15s
 }
 @media (max-width:1080px) {
    .ui-theme-row button[data-ui-version] { font-size:10px; padding-inline:1px; gap:2px; min-height:30px }
 }
 @media (max-width:640px) {
    .rail-footer .ui-theme-row { flex:1; min-width:54px }
    .shell:has(.ui-theme-row) .shell-main { padding-bottom:calc(144px + var(--safe-bottom,0px)) }
 }
 #ui-update {
    position:fixed; z-index:2147483646; width:min(304px,calc(100vw - 24px)); box-sizing:border-box;
    padding:16px; border:1px solid var(--line-strong,#8886); border-radius:12px;
    background:var(--surface,#202126); color:var(--text,#fff); font:14px/1.55 var(--font,system-ui);
    box-shadow:0 6px 25px #0002,0 2px 6px #0001; overflow-wrap:anywhere; text-align:left
 }
 #ui-update::before {
    content:""; position:absolute; left:var(--tip); width:12px; height:12px; background:inherit;
    border:inherit; border-top:0; border-left:0; bottom:-7px; transform:translateX(-50%) rotate(45deg)
 }
 #ui-update[data-below]::before { bottom:auto; top:-7px; transform:translateX(-50%) rotate(225deg) }
 #ui-update strong { font:650 15px/1.45 var(--font,system-ui) }
 #ui-update div { margin-top:6px; color:var(--muted,inherit); font-size:13px; max-height:var(--details,32vh); overflow:auto }
 #ui-update button { margin:14px 8px 0 0; min-height:34px; padding:6px 12px; border:1px solid var(--line-strong,#8886);
    border-radius:7px; background:var(--surface-2,#8882); color:inherit; font:600 13px var(--font,system-ui); cursor:pointer }
 #ui-update button + button { background:var(--text,#fff); color:var(--surface,#222) }
 button[data-ui-version]:focus-visible, #ui-update button:focus-visible { outline:2px solid #459bff; outline-offset:2px }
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
function button(label, action) {
    const el = document.createElement("button")
    el.type = "button"
    el.textContent = label
    el.onclick = action
    notice.append(el)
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
    notice.append(title, details)
    button(pending ? "나중에" : "확인", () => {
        save("until", String(Date.now() + 86400000))
        save("later", version)
        closeNotice(true)
    })
    if (pending) button("새로고침", () => {
        if (stream && !window.confirm("새로고침하면 현재 스트림 연결이 끊깁니다. 계속할까요?")) return
        save("until", String(Date.now() + 86400000))
        save("later", version)
        location.reload()
    })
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
    if (e.key === prefix + "later" && e.newValue === notice.dataset.version) closeNotice()
})
document.addEventListener("visibilitychange", check)
window.addEventListener("pageshow", e => { if (e.persisted) check() })
setInterval(check, 60000)
check()
