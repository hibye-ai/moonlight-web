import {readFile, writeFile} from "node:fs/promises"

const {version, uiSummary: summary} = JSON.parse(await readFile("package.json", "utf8"))
if (!/^(0|[1-9]\d{0,7})(\.(0|[1-9]\d{0,7})){2}$/.test(version) ||
    typeof summary !== "string" || !summary.trim() || summary.length > 240) {
    throw new Error("Expected a stable UI version and a short uiSummary")
}

const file = "ui-notice-" + version + ".js"
const source = await readFile("scripts/ui-notice.js", "utf8")
await writeFile("dist/" + file, "const loaded = " + JSON.stringify(version) + "\n" + source)
for (const page of ["index", "stream"]) {
    const path = "dist/" + page + ".html"
    const html = await readFile(path, "utf8")
    if (!html.includes("</head>")) throw new Error("Missing page head in " + path)
    const tag = '<script type="module" src="' + file + '"></script>'
    await writeFile(path, html.replace("</head>", "    " + tag + "\n</head>"))
}
await writeFile("dist/ui-version.json", JSON.stringify({version, summary}) + "\n")
