import { Settings } from "./component/settings_menu.js"
import CONFIG from "./config.js"
import { AUTO_BITRATE_KBPS } from "./client_display.js"

const trueDefaultSettings: Settings =

// When updated, update the README
{
    // possible values: "left", "right", "up", "down"
    "sidebarEdge": "left",
    // Configured ceiling. Auto selects the lower FHD target on smaller screens.
    "bitrate": AUTO_BITRATE_KBPS["1440p"],
    // Moonlight cannot change bitrate while a session is running. When enabled,
    // recent connection quality only adjusts the bitrate used on the next start.
    "adaptiveBitrate": true,
    "fps": 60,
    "videoFrameQueueSize": 3,
    // possible values: "auto", "720p", "1080p", "1440p", "4k", "native", "custom"
    "videoSize": "auto",
    // only works if videoSize=custom
    "videoSizeCustom": {
        "width": 1920,
        "height": 1080
    },
    // possible values: "h264", "h265", "av1", "auto"
    "videoCodec": "h264",
    "forceVideoElementRenderer": false,
    "canvasRenderer": false,
    // Canvas only: when true, draw only on requestAnimationFrame (stable, may add ~0–17 ms). When false, draw on frame submit (low latency).
    "canvasVsync": false,
    "playAudioLocal": false,
    "audioSampleQueueSize": 20,
    // WebRTC audio receiver jitter policy.
    // "lowLatency": jitterBufferTarget/playoutDelayHint = 0.
    // "auto": leave the receiver alone and let the browser size its buffer.
    // "custom": use audioJitterTargetMs as the target.
    // New profiles let the browser adapt to jitter. Saved explicit choices are preserved.
    "audioJitterPolicy": "auto",
    "audioJitterTargetMs": 40,
    // possible values: "highres", "normal"
    "mouseScrollMode": "highres",
    // possible values: "relative", "follow", "pointAndDrag"
    "mouseMode": "follow",
    // possible values: "touch", "mouseRelative", "localCursor", "pointAndDrag"
    "touchMode": "mouseRelative",
    "localCursorSensitivity": 1,
    "controllerConfig": {
        "invertAB": false,
        "invertXY": false,
        // possible values: null or a number, example: 60, 120
        "sendIntervalOverride": null
    },
    // possible values: "auto", "webrtc", "websocket"
    "dataTransport": "auto",
    "language": "ko-KR",
    "theme": "dark",
    "enterFullscreenOnStreamStart": false,
    "toggleFullscreenWithKeybind": false,
    // possible values: "standard", "old"
    "pageStyle": "standard",
    "hdr": false,
    "useSelectElementPolyfill": false
}

export default trueDefaultSettings as Settings
