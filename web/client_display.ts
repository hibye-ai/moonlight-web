import type { Settings } from "./component/settings_menu.js"

export const AUTO_BITRATE_KBPS = { "1080p": 10_000, "1440p": 20_000 } as const

// Estimate the current monitor's dimensions without requesting screen access.
// Never use the size of the browser window to choose an automatic preset.
export function automaticVideoSize(): keyof typeof AUTO_BITRATE_KBPS {
    try {
        const nav = navigator as Navigator & { userAgentData?: { mobile?: boolean } }
        const mobile = nav.userAgentData?.mobile || /Android|iPhone|iPad|iPod|Mobile|Tablet|Silk\//i.test(nav.userAgent)
            || (nav.platform === "MacIntel" && nav.maxTouchPoints > 1)
            || (nav.maxTouchPoints > 0 && window.matchMedia("(pointer: coarse) and (hover: none)").matches)
        if (mobile) return "1080p"

        const { width, height } = window.screen
        const ratio = window.devicePixelRatio
        if (![width, height, ratio].every(value => Number.isFinite(value) && value > 0)) return "1080p"
        // CSS screen dimensions may round down, e.g. 2560px at 150% becomes 1706px.
        if (Math.max(width, height) >= Math.floor(2560 / ratio)
            && Math.min(width, height) >= Math.floor(1440 / ratio)) return "1440p"
    } catch {
        // Screen details may be unavailable in a privacy-restricted browser.
    }
    return "1080p"
}

// The settings preview and the stream must agree on the requested dimensions.
export function presetDimensions(size: Exclude<Settings["videoSize"], "custom">, viewport: [number, number]): [number, number] {
    switch (size === "auto" ? automaticVideoSize() : size) {
        case "720p": return [1280, 720]
        case "1440p": return [2560, 1440]
        case "4k": return [3840, 2160]
        case "native": return [...viewport]
        case "1080p":
        default: return [1920, 1080]
    }
}

// Freeze the choice on a session copy before adaptive bitrate is calculated.
// A transport retry reuses this copy, even after a resize or monitor change.
export function resolveDisplaySettings(settings: Settings, roleLimit?: number | null): Settings {
    const result = { ...settings }
    if (result.videoSize === "auto") {
        result.videoSize = automaticVideoSize()
        result.bitrate = Math.min(result.bitrate, AUTO_BITRATE_KBPS[result.videoSize])
    }
    if (roleLimit != null) result.bitrate = Math.min(result.bitrate, roleLimit)
    return result
}
