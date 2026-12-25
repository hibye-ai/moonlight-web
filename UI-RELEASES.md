# UI releases

The stable UI version comes from package.json. The Rust workspace version is independent. UI tags use ui-vMAJOR.MINOR.PATCH. The frontend build stamps a versioned notice module into the home and stream entry pages and writes ui-version.json with the short Korean uiSummary. This version identifies the update channel, not a checksum of a deployment's theme or server.

## Changes

- **ui-v1.1.1** moves the home version label next to the theme switch, below it on compact layouts. Stream controls and update notices are unchanged.

- **ui-v1.1.0** adds loaded-version labels, same-origin deployment checks, Korean summaries and optional refresh. The stream asks for confirmation before reloading.
- **ui-v1.0.0** marks the earlier public frontend at e28cb53. It includes stream metrics, relative pointer handling, controller fixes, frame recovery and opt-in text paste. That build has no update checker.

## Publish

1. Start from the latest main and inspect tag-triggered workflows and hooks. Check that the intended tag is unused. Use npm version minor --no-git-tag-version or the appropriate patch or major increment. Update uiSummary in package.json and this changelog. Commit the npm lockfile together with package.json.
2. Run npm ci --ignore-scripts, npm run build and node --test tests/*.test.mjs. With Playwright Core and Chromium configured as in [stream checks](tests/stream-checks.md), run node tests/ui-version.cjs. Review the diff for private data. Push the reviewed commit without rewriting history.
3. Create the annotated UI tag at the reviewed commit and push only that tag. Create a GitHub release from the verified tag. Do not attach runtime configuration or deployment archives. Publishing a GitHub release alone does not trigger the browser notice.
4. Back up the current entry pages and version manifest. Stage immutable assets first, including the new notice module. Keep old module URLs available. Atomically replace the entry pages, then replace ui-version.json last. Serve the manifest and HTML with revalidation and bypass stale proxy caches. Verify the served files against the build.

## Behavior and rollback

Visible pages check on load, on return to the tab and every minute. The request stays beside the entry page on its origin and bypasses the browser cache. A new visitor running the deployed version gets no notice. A returning visitor already running an upgrade gets its summary once. Later defers the same version for 24 hours. Only version identifiers and a deferral timestamp are stored under a path-specific key. Blocked storage limits deduplication to the page lifetime. Background checks, malformed data and failed requests never reload the session.

To roll back, restore the previous manifest first and entry pages next using atomic replacement. If the previous release predates the manifest, remove the new manifest from service and restore the original pages. Keep immutable assets for open tabs and leave tags intact. Clients suppress downgrade notices. Publish a higher patch version for the next corrected deployment. Tabs opened before the checker was installed need one manual visit to pick it up.
