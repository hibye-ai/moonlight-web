import {createHash} from "node:crypto"
import {lstat, readFile, readdir, writeFile} from "node:fs/promises"

const {version, uiSummary: summary} = JSON.parse(await readFile("package.json", "utf8"))
if (!/^(0|[1-9]\d{0,7})(\.(0|[1-9]\d{0,7})){2}$/.test(version) ||
    typeof summary !== "string" || !summary.trim() || summary.length > 240) {
    throw new Error("Expected a stable UI version and a short uiSummary")
}

// A routine build changes cache keys independently of the owner-set version.
const channel = "manual-v1"
const source = await readFile("scripts/ui-notice.js", "utf8")
const moduleText = "const loaded = " + JSON.stringify(version) +
    "\nconst channel = " + JSON.stringify(channel) + "\n" + source
const hash = createHash("sha256").update(moduleText).update(summary)
async function includeTree(dir) {
    for (const name of (await readdir(dir)).sort()) {
        const path = dir + "/" + name
        const info = await lstat(path)
        if (info.isDirectory()) await includeTree(path)
        else if (info.isFile()) hash.update(JSON.stringify([path, info.size])).update(await readFile(path))
    }
}
await includeTree("web")
const build = hash.digest("hex").slice(0, 16)
const file = "ui-notice-" + build + ".js"
await writeFile("dist/" + file, moduleText)
for (const page of ["index", "stream"]) {
    const path = "dist/" + page + ".html"
    const html = await readFile(path, "utf8")
    if (!html.includes("</head>")) throw new Error("Missing page head in " + path)
    const tag = '<script type="module" src="' + file + '"></script>'
    await writeFile(path, html.replace("</head>", "    " + tag + "\n</head>"))
}
await writeFile("dist/ui-version.json", JSON.stringify({version, summary, channel, build}) + "\n")
