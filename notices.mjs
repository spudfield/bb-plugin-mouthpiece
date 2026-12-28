// Writes the licences of the packages that dist/server.js has in it, which have to come with it.
import { readdirSync, readFileSync, writeFileSync } from "node:fs"

const { sources } = JSON.parse(readFileSync("dist/server.js.map", "utf8"))
const folders = new Set(sources.flatMap((source) => source.match(/node_modules\/(?:.*\/node_modules\/)?(?:@[^/]+\/)?[^/]+/)?.[0] ?? []))
const notices = [...folders].sort().map((folder) => {
  const { name, version, license } = JSON.parse(readFileSync(`${folder}/package.json`, "utf8"))
  const files = readdirSync(folder).filter((file) => /licen[cs]e|copying|notice/i.test(file))
  if (!files.length) console.warn(`${name} has no licence file, only "${license}" in its package.json`)
  return [`${name} ${version} (${license})`, ...files.map((file) => readFileSync(`${folder}/${file}`, "utf8").trim())].join("\n\n")
})
writeFileSync("dist/THIRD_PARTY_LICENSES.txt", notices.join(`\n\n${"-".repeat(72)}\n\n`) + "\n")
