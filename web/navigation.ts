export type AppState = {
    display: "hosts" | "games" | "settings"
    hostId?: number
    appId?: number
    appTitle?: string
}
export type AdminState = { tab: "users", user_id: number | null } |
    { tab: "roles", role_id: number | null } | { tab: "sessions" } | { tab: "backup" }

// Host, app, user and role IDs use unsigned 32-bit integers in the API.
function isId(value: unknown): value is number {
    return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 0xffffffff
}

export function parseStreamId(raw: string | null): number | null {
    if (raw == null || !/^\d+$/.test(raw)) return null
    const value = Number(raw)
    return isId(value) ? value : null
}

export function isAppState(value: unknown): value is AppState {
    if (!value || typeof value !== "object" || Array.isArray(value)) return false
    const state = value as Partial<AppState>
    if (state.display === "hosts") return true
    if (state.display === "games") return isId(state.hostId)
    return state.display === "settings" && (state.hostId === undefined || isId(state.hostId))
        && (state.appId === undefined || (isId(state.appId) && isId(state.hostId)))
        && (state.appTitle === undefined || typeof state.appTitle === "string")
}

export function isAdminState(value: unknown): value is AdminState {
    if (!value || typeof value !== "object" || Array.isArray(value)) return false
    const state = value as Partial<AdminState>
    switch (state.tab) {
        case "users": return state.user_id === null || isId(state.user_id)
        case "roles": return state.role_id === null || isId(state.role_id)
        case "sessions": case "backup": return true
        default: return false
    }
}

export function restoreNavigation<T>(key: string, valid: (value: unknown) => value is T): T | null {
    try {
        const raw = sessionStorage.getItem(key)
        const state: unknown = raw && JSON.parse(raw)
        if (valid(state)) return state
    } catch { /* Session storage can be blocked or contain an older format. */ }
    return null
}

export function rememberNavigation(key: string, state: AppState | AdminState, push: boolean) {
    try {
        if (push) history.pushState(state, "")
        else history.replaceState(state, "")
    } catch { /* Keep the current screen usable if history updates are restricted. */ }
    try {
        sessionStorage.setItem(key, JSON.stringify(state))
    } catch { /* Back and Forward still work without session storage. */ }
}
