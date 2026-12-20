import { readFileSync, statSync } from 'node:fs'
import { compare, type Options, type Budget } from './engine.ts'
const usage =
  'node dist/bundleraft.mjs BEFORE.json AFTER.json [--entry src/main.ts] [--max-total B] [--max-initial B] [--max-growth B]'
function read(path: string) {
  if (statSync(path).size > 20_000_000) throw Error('单个 JSON 上限为 20 MB')
  return JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''))
}
const [left, right, ...args] = process.argv.slice(2)
if (left === '--help') console.log(usage)
else
  try {
    if (!left || !right) throw Error(usage)
    const budget: Budget = {},
      opts: Options = { budget }
    const seen = new Set<string>()
    while (args.length) {
      const key = args.shift()!,
        val = args.shift()
      if (!val || seen.has(key)) throw Error(usage)
      seen.add(key)
      if (key === '--entry') {
        opts.entry = val
        continue
      }
      if (!/^\d+$/.test(val)) throw Error(usage)
      if (key === '--max-total') budget.total = Number(val)
      else if (key === '--max-initial') budget.initial = Number(val)
      else if (key === '--max-growth') budget.growth = Number(val)
      else throw Error(usage)
    }
    const result = compare(read(left), read(right), opts)
    console.log(JSON.stringify(result, null, 2))
    if (!result.passed) process.exitCode = 2
  } catch (e) {
    console.error((e as Error).message)
    process.exitCode = 1
  }
