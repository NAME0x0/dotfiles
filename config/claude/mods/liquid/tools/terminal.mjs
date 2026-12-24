// Puts LIQUID on WT's own Command Prompt profile (an "updates" entry) and adds the scheme "LIQUID", as a WT JSON
// fragment, so WT's settings.json is never edited. Keys the user set there still win. Restart WT after install or remove.
//   node tools/terminal.mjs install   writes %LOCALAPPDATA%/Microsoft/Windows Terminal/Fragments/LIQUID/liquid.json
//   node tools/terminal.mjs remove    deletes that folder
//   node tools/terminal.mjs --check   exits 1 when the installed fragment is missing or differs from the template
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = (p) => fileURLToPath(new URL(p, import.meta.url))
const TEMPLATE = here('../terminal/fragment.template.json')
/** The shader the profile runs: the one in this repo, so a save here is what WT shows. */
export const SHADER = here('../terminal/liquid.hlsl')
export const FRAGMENT_FILE = join(process.env.LOCALAPPDATA ?? '', 'Microsoft', 'Windows Terminal', 'Fragments', 'LIQUID', 'liquid.json')

/** The fragment as an object, with the profile pointing at `shader`. */
export function fragmentFor(shader = SHADER) {
  const text = readFileSync(TEMPLATE, 'utf8').replace('${SHADER}', JSON.stringify(shader).slice(1, -1))
  return JSON.parse(text)
}

const fragmentText = () => JSON.stringify(fragmentFor(), null, 2) + '\n'

function main() {
  const [cmd] = process.argv.slice(2)
  if (!process.env.LOCALAPPDATA) throw new Error('terminal: LOCALAPPDATA is not set')
  if (cmd === 'install') {
    mkdirSync(dirname(FRAGMENT_FILE), { recursive: true })
    writeFileSync(FRAGMENT_FILE, fragmentText())
    console.log(`wrote ${FRAGMENT_FILE}; restart Windows Terminal, then open Command Prompt`)
  } else if (cmd === 'remove') {
    rmSync(dirname(FRAGMENT_FILE), { recursive: true, force: true })
    console.log(`removed ${dirname(FRAGMENT_FILE)}; restart Windows Terminal`)
  } else if (cmd === '--check') {
    const ok = existsSync(FRAGMENT_FILE) && readFileSync(FRAGMENT_FILE, 'utf8') === fragmentText()
    if (!ok) console.log(`out of date or missing: ${FRAGMENT_FILE}`)
    process.exit(ok ? 0 : 1)
  } else {
    console.log('usage: node tools/terminal.mjs install | remove | --check')
    process.exit(2)
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main()
