export type ThemeMode = "system" | "dark" | "light"

export function normalizeTheme(value: unknown): ThemeMode {
    if (value === "light" || value === "system") return value
    return "dark"
}

export function resolveTheme(mode: ThemeMode): "dark" | "light" {
    if (mode === "system") {
        return window.matchMedia && window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark"
    }
    return mode
}

export function applyTheme(mode: ThemeMode): void {
    const normalized = normalizeTheme(mode)
    document.documentElement.dataset.themeMode = normalized
    const resolved = resolveTheme(normalized)
    document.documentElement.dataset.theme = resolved

    // Keep the mobile browser chrome in step with the page background
    const meta = document.querySelector('meta[name="theme-color"]')
    meta?.setAttribute("content", resolved === "light" ? "#f4f2ea" : "#0b0b0c")
}

let temporaryTheme: ThemeMode | undefined

export function getStoredTheme(): ThemeMode {
    if (temporaryTheme) return temporaryTheme
    try {
        const raw = localStorage.getItem("mlSettings")
        const parsed = raw ? JSON.parse(raw) : null
        return normalizeTheme(parsed?.theme)
    } catch {
        return "dark"
    }
}

export function toggleStoredTheme(): ThemeMode {
    const next: ThemeMode = resolveTheme(getStoredTheme()) === "dark" ? "light" : "dark"
    try {
        const raw = localStorage.getItem("mlSettings")
        const parsed = raw == null ? {} : JSON.parse(raw)
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Invalid settings")
        parsed.theme = next
        localStorage.setItem("mlSettings", JSON.stringify(parsed))
        temporaryTheme = undefined
    } catch {
        // Leave the original data intact and keep toggling for this tab.
        temporaryTheme = next
    }
    applyTheme(next)
    return next
}

export function watchSystemTheme(): void {
    if (!window.matchMedia) return
    const media = window.matchMedia("(prefers-color-scheme: light)")
    media.addEventListener?.("change", () => {
        if (getStoredTheme() === "system") applyTheme("system")
    })
}
