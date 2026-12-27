# Stream checks

Use Node.js 24 and the pinned Rust toolchain. Run npm ci --ignore-scripts, npm run build and node --test tests/*.test.mjs. Keep generated bindings and build output out of version control.

Optional browser checks use Playwright Core and Chromium. Keep dependencies and browser downloads outside the checkout. Set NODE_PATH to the external node_modules directory and CHROMIUM to the executable path.

```sh
node tests/direct-paste.cjs
node tests/game-input.cjs
node tests/stream-exit.cjs
node tests/game-loop.cjs dist 216 zero
```

The exit check uses a mock control socket to distinguish menu Exit from page dismissal, including during startup and recovery. Run `cargo test --locked -p web-server stream_cleanup` for the one-hour boundary, reconnections and the loopback host. The host fixture uses temporary identities and never starts a game.

In the clipboard panel, enable direct paste for this session and focus the stream. Ctrl+V sends up to 4096 code points of plain text over keyboard input. Newlines can submit commands or forms in the remote application. Direct paste leaves both clipboards unchanged. Reading the host clipboard still requires a configured bridge. Manual actions remain available.

The status panel shows connection metrics, input backlog and video recovery counters when available. A staged bitrate is only consumed on a subsequent stream start. It does not trigger a reconnect.

The loopback check uses synthetic 1080p video and two local WebRTC peers. It requests H.264 at 60 fps and 10 Mbps. Compare measured bitrate, frame rate, drops and mean QP alongside latency. The display, causal, wire and pacing arrays give p50 and p95 in milliseconds. Causal timing follows a mouse marker until its first observed video frame. It excludes physical display and actual game latency. The ns field measures isolated packet construction and mock dispatch. Pass a previous compatible distribution as a fourth argument to alternate relative-mouse implementations on the same connection.
