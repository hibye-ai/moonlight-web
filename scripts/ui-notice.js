// The build prepends the loaded version to this independent module.
const stream = document.body.classList.contains("stream")
const selector = stream ? ".sidebar-stream-header-copy" : ".rail-footer"
const badge = document.createElement("small")
badge.dataset.uiVersion = loaded
badge.textContent = "UI v" + loaded
badge.style.cssText = "display:block;color:var(--muted,inherit);font:500 12px/1.6 system-ui;margin-top:3px"

if (!stream) {
    const style = document.createElement("style")
    style.textContent = `
        .rail-footer .ui-theme-row { display:flex; align-items:center; min-width:0; gap:4px }
        .ui-theme-row > .rail-item { flex:1; min-width:0; width:auto }
        .ui-theme-row > small { color:var(--muted); font:500 11px/1.4 system-ui; white-space:nowrap; margin-right:8px }
        @media (max-width:1080px) {
            .rail-footer .ui-theme-row { flex-direction:column; gap:0 }
            .ui-theme-row > .rail-item { width:100% }
            .ui-theme-row > small { margin:0; font-size:10px }
        }
        @media (max-width:640px) {
            .rail-footer .ui-theme-row { flex:1; min-width:50px }
        }
    `
    document.head.append(style)
    badge.removeAttribute("style")
}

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
    row.append(theme, badge)
}
const observer = new MutationObserver(() => { if (!badge.isConnected) attach() })
observer.observe(document.body, {childList:true, subtree:true})
attach()

const endpoint = new URL("ui-version.json", location.href)
const prefix = "ml-ui:" + endpoint.pathname + ":"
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
notice.setAttribute("role", "status")
notice.style.cssText = "position:fixed;z-index:2147483646;right:12px;bottom:calc(16px + env(safe-area-inset-bottom));width:min(360px,calc(100vw - 24px));box-sizing:border-box;padding:16px;border:1px solid #606673;border-radius:12px;background:#191d24;color:#f8fafc;font:14px/1.55 system-ui;box-shadow:0 6px 25px #0005;overflow-wrap:anywhere"
// Controls must not send mouse or keyboard actions into the game.
for (const type of ["keydown","keyup","mousedown","mouseup","mousemove","touchstart","touchmove","touchend","wheel","click"]) {
    notice.addEventListener(type, e => e.stopPropagation())
}
function button(label, action) {
    const el = document.createElement("button")
    el.type = "button"
    el.textContent = label
    el.style.cssText = "margin:12px 8px 0 0;padding:7px 12px;border:0;border-radius:7px;color:#182333;background:#e2ebfa;font:600 13px system-ui;cursor:pointer"
    el.onclick = action
    notice.append(el)
}

function render({version, summary}) {
    if (!valid(version) || typeof summary !== "string" || !summary.trim() || summary.length > 240) return
    const last = read("loaded")
    const high = read("highest")
    if (newer(loaded, version) || (valid(high) && newer(high, version))) {
        notice.remove()
        return
    }
    save("highest", version)
    const pending = newer(version, loaded)
    const updated = !pending && valid(last) && newer(loaded, last)
    if (!valid(last) || newer(loaded, last)) save("loaded", loaded)
    if (notice.dataset.version !== version) notice.remove()
    if (read("later") === version && Number(read("until")) > Date.now()) {
        notice.remove()
        return
    }
    if ((!pending && !updated) || notice.isConnected) return
    notice.dataset.version = version
    notice.replaceChildren()
    const title = document.createElement("strong")
    title.textContent = "UI v" + version + (pending ? " 업데이트가 있습니다" : " 업데이트가 적용됐습니다")
    const details = document.createElement("div")
    details.textContent = summary
    notice.append(title, details)
    button(pending ? "나중에" : "확인", () => {
        save("until", String(Date.now() + 86400000))
        save("later", version)
        notice.remove()
    })
    if (pending) button("새로고침", () => {
        if (stream && !window.confirm("새로고침하면 현재 스트림 연결이 끊깁니다. 계속할까요?")) return
        save("until", String(Date.now() + 86400000))
        save("later", version)
        location.reload()
    })
    document.body.append(notice)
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
            if (!document.hidden && data) render(data)
        }
    } catch { /* A failed update check must never interrupt the session. */ }
    finally { clearTimeout(timeout); busy = false }
}
window.addEventListener("storage", e => {
    if (e.key === prefix + "later" && e.newValue === notice.dataset.version) notice.remove()
})
document.addEventListener("visibilitychange", check)
window.addEventListener("pageshow", e => { if (e.persisted) check() })
setInterval(check, 60000)
check()
