import type { StreamStatsData } from "../stream/stats.js"

// Only numeric counters and known ICE enums. Never render raw reports or addresses.
export function liveMetrics(stats: StreamStatsData, kind: string, fallback: number, next: number | null) {
    const t = stats.transport
    const n = (v: unknown) => typeof v === "number" && Number.isFinite(v) ? String(Math.round(v * 10) / 10) : "–"
    const candidate = (v: unknown) => typeof v === "string" && ["host","srflx","prflx","relay","udp","tcp","tls"].indexOf(v) !== -1 ? v : "–"
    const side = (prefix: string) => candidate(t[prefix+"CandidateType"]) + "/" + candidate(t[prefix+"Protocol"]) +
        (t[prefix+"RelayProtocol"] ? "/" + candidate(t[prefix+"RelayProtocol"]) : "")
    const route = kind === "webrtc" ? [
        `WebRTC ${side("webrtcLocal")} → ${side("webrtcRemote")}`,
        `RTT ${n(t.webrtcRttMs)} ms · jitter ${n(t.webrtcVideoJitterMs)} ms · buffer ${n(t.webrtcVideoJitterBufferMeanMs)} ms`,
        `lost Δ ${n(t.webrtcVideoPacketsLostDelta)} · decode ${n(t.webrtcVideoDecodeMeanMs)} ms · drop Σ ${n(t.webrtcVideoFramesDropped)}`,
        `input ${n(t.webrtcInputQueuedMessages)} / ${n(t.webrtcInputQueueAgeMs)} ms · ${n(t.webrtcInputBufferedBytes)} B`
    ] : kind === "websocket" ? [
        `WebSocket · RTT ${n(stats.browserRtt)} ms · TX ${n(t.websocketSendBufferedBytes)} B`,
        `worker ${n(stats.video?.videoWorkerPending)} · drop Σ ${n(stats.video?.videoWorkerDropped)}`,
        `decode queue ${n(stats.video?.videoDecoderQueueMs)} ms · IDR Σ ${n(stats.video?.videoIdrRequests)}`
    ] : []
    if (!route.length) return ""
    route.push(`host RTT ${n(stats.streamerRttMs)} ms · fallback Σ ${n(fallback)}`)
    if (next != null) route.push(`↻ ${n(next)} kbps`)
    return route.join("\n")
}
