import type { Settings } from "./component/settings_menu.js"
import { normalizeLanguage } from "./i18n.js"
import { clampTarget } from "./stream/transport/audio_policy.js"

export function isSettingsObject(value: unknown): value is Record<string, unknown> {
    return value != null && typeof value === "object" && !Array.isArray(value)
}

const choices: { [K in keyof Settings]?: readonly Settings[K][] } = {
    sidebarEdge: ["left", "right", "up", "down"],
    videoSize: ["auto", "720p", "1080p", "1440p", "4k", "native", "custom"],
    videoCodec: ["auto", "h264", "h265", "av1"],
    audioJitterPolicy: ["lowLatency", "auto", "custom"],
    mouseScrollMode: ["highres", "normal"],
    mouseMode: ["relative", "follow", "localCursor", "pointAndDrag"],
    touchMode: ["touch", "mouseRelative", "localCursor", "pointAndDrag"],
    dataTransport: ["auto", "webrtc", "websocket"],
    theme: ["system", "light", "dark"],
    pageStyle: ["standard", "old", "moonlight"],
}

// Walk the known defaults, never keys supplied by a stored or imported profile.
// A bad field inherits just that field from the preceding layer.
function mergeFields(target: Record<string, unknown>, source: unknown) {
    if (!isSettingsObject(source)) return
    for (const key of Object.keys(target)) {
        if (!Object.prototype.hasOwnProperty.call(source, key)) continue
        const value = source[key]
        const current = target[key]
        if (isSettingsObject(current)) {
            mergeFields(current, value)
        } else if (typeof current === "boolean") {
            if (typeof value === "boolean") target[key] = value
        } else if (typeof current === "string") {
            if (typeof value !== "string") continue
            const allowed: readonly unknown[] | undefined = choices[key as keyof Settings]
            if (key === "language") target[key] = normalizeLanguage(value)
            else if (allowed && allowed.indexOf(value) !== -1) target[key] = value === "old" ? "moonlight" : value
        } else if (key === "sendIntervalOverride" && value === null) {
            target[key] = null
        } else if (typeof value === "number" && Number.isFinite(value)) {
            if (key === "audioJitterTargetMs" && value >= 0) target[key] = clampTarget(value)
            else if (key === "localCursorSensitivity" && value > 0) target[key] = value
            else if (Number.isInteger(value) && value > 0 && value <= 0xffffffff) target[key] = value
        }
    }
}

export function mergeSettings(target: Settings, source: unknown): Settings {
    mergeFields(target, source)
    return target
}
