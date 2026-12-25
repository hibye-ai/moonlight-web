# UI version policy

Keep the displayed UI version unchanged for routine edits, fixes, builds, deployments and rollbacks. Change it only when the owner explicitly requests a version change. The current baseline is **1.0.0** with the latest functionality. The existing ui-v1.0.0 tag identifies an older commit. Historical tags and GitHub releases remain intact. Use the commit and build ID to identify deployed code.

## Routine deployment

1. Start from current main. Leave the version in package.json and the lockfile alone. Build with npm ci --ignore-scripts and npm run build. Run node --test tests/*.test.mjs. With Chromium configured as in [stream checks](tests/stream-checks.md), run node tests/ui-theme.cjs and node tests/ui-version.cjs.
2. The build reads the UI version from package.json and derives a separate cache ID from frontend inputs. It writes ui-version.json and references ui-notice-BUILD.js from both entry pages. The Rust workspace version is independent. A changed build ID alone never triggers an update notice.
3. Back up the entry pages and manifest. Stage immutable assets, preserve existing URLs, atomically replace the entry pages and publish the manifest last. Verify the served build, version and hashes. Revalidate HTML and bypass stale manifest caches. For rollback restore the prior manifest and entry pages. Keep existing assets for open tabs.
4. Push reviewed changes normally. Do not automate version increments, tag creation or release publication.

## Explicit version changes

Only with an explicit version request, update the stable MAJOR.MINOR.PATCH value in package.json, synchronize the root npm lockfile fields and write a short Korean uiSummary. Keep the manual-v1 channel stable. Check that the requested upgrade is above already announced versions on this channel. Tags and GitHub releases require separate instructions. Never move existing tags.

## Browser behavior

The version link is above the theme switch on every home layout and in the stream menu. It opens the GitHub releases list in a new tab. A higher deployed version opens a bubble anchored to that link when visible. Escape or an outside click dismisses it. Later defers that version for 24 hours. Refresh requires explicit action and stream confirmation.

Visible pages check their own origin on load, on return and every minute. First visits at the current version, rollbacks and same-version deployments stay silent. The manual channel ignores legacy manifests and uses separate storage keys so earlier 1.1.x history cannot suppress the next requested upgrade. Existing tabs keep their loaded UI until reloaded. Blocked storage limits deduplication to the page lifetime.
