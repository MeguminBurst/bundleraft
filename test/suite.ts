import { readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { compare, type Options } from '../src/engine.ts'
const sample = (p: string) => JSON.parse(readFileSync('examples/' + p + '.json', 'utf8'))
const example = (opts?: Options) => compare(sample('before'), sample('after'), opts)
const edge = (path: string, kind = 'import-statement', external = false) => ({ path, kind, external })
const lazy = (p: string) => edge(p, 'dynamic-import')
const file = (
  bytes: number,
  entryPoint?: string,
  imports: ReturnType<typeof edge>[] = [],
  inputs: Record<string, { bytesInOutput: number }> = {},
) => ({ bytes, entryPoint, imports, inputs })
const bundle = (outputs: Record<string, ReturnType<typeof file>>) => ({ inputs: {}, outputs })
const once = (outputs: Record<string, ReturnType<typeof file>>, opts?: Options) =>
  compare(bundle(outputs), bundle(outputs), opts)
const simple = { 'app.js': file(10, 'src/main.ts') }
test('two actual code-split builds', () => {
  const r = example()
  assert.deepEqual(r.metrics, { total: 15705, initial: 9945, growth: 4262 })
  assert.deepEqual(r.before.parts, { own: 573, shared: 5110, lazy: 5780, other: 0, asset: 350 })
  assert.deepEqual(r.after.parts, { own: 4231, shared: 5714, lazy: 5410, other: 0, asset: 350 })
  assert.equal(r.after.residual, 555)
  assert.equal(r.before.bytes, 11813)
  assert.equal(r.after.roots.length, 2)
})
test('a small module growth can move a large chunk into initial JS', () => {
  const weather = example().modules.find((m) => m.path === 'src/weather.ts')!
  assert.equal(weather.delta, 383)
  assert.equal(weather.a!.lazy, 3161)
  assert.equal(weather.b!.own, 3544)
  assert.ok(weather.b!.links[0].path.includes('chunk-'))
})
test('single entry changes attribution but not all-output bytes', () => {
  const r = example({ entry: 'src/trips.ts', budget: { growth: 604 } })
  assert.equal(r.before.initial, 5393)
  assert.equal(r.after.initial, 5997)
  assert.equal(r.metrics.growth, 604)
  assert.equal(r.passed, true)
  assert.equal(r.metrics.total, 15705)
  assert.equal(r.after.parts.shared, 0)
  assert.equal(example({ entry: 'src/guide.ts' }).after.initial, 9662)
})
test('budget equality, growth, independent caps and zero', () => {
  assert.equal(example({ budget: { total: 15705, initial: 9945, growth: 4262 } }).passed, true)
  assert.equal(example({ budget: { growth: 4261 } }).passed, false)
  assert.equal(example({ budget: { total: 0 } }).passed, false)
  assert.equal(once(simple, { budget: { growth: 0 } }).passed, true)
  assert.throws(() => example({ budget: { total: -1 } }))
})
test('cycle, repeated edge and diamond never double count', () => {
  const r = once({
    'a.js': file(1, 'a.ts', [edge('b.js'), edge('c.js'), edge('c.js')]),
    'b.js': file(2, undefined, [edge('d.js')]),
    'c.js': file(4, undefined, [edge('d.js')]),
    'd.js': file(8, undefined, [edge('a.js')]),
  })
  assert.equal(r.after.initial, 15)
  assert.equal(r.after.parts.shared, 0)
})
test('nested lazy import, eager precedence, dynamic target as explicit entry', () => {
  const outputs = {
    'a.js': file(10, 'a.ts', [edge('common.mjs'), lazy('b.js')]),
    'b.js': file(5, 'b.ts', [edge('common.mjs'), lazy('deep.cjs')]),
    'common.mjs': file(2),
    'deep.cjs': file(1, 'deep.ts'),
  }
  assert.equal(once(outputs).after.parts.lazy, 6)
  const selected = once(outputs, { entry: 'b.ts' })
  assert.equal(selected.after.parts.lazy, 1)
  assert.equal(selected.after.initial, 7)
  assert.equal(selected.after.parts.other, 10)
})
test('shared ownership propagates through descendants and cycles', () => {
  const result = once({
    'a.js': file(1, 'a.ts', [edge('shared.js')]),
    'b.js': file(2, 'b.ts', [edge('bridge.js')]),
    'bridge.js': file(4, undefined, [edge('shared.js')]),
    'shared.js': file(8, undefined, [edge('leaf.js')]),
    'leaf.js': file(16, undefined, [edge('shared.js')]),
  })
  assert.equal(result.after.parts.shared, 24)
  assert.equal(result.after.initial, 31)
})
test('external and non-JS files are not static dependencies', () => {
  const r = once({
    'm.js': file(5, 'm.ts', [
      edge('vendor', 'import-statement', true),
      edge('x.css'),
      edge('other.js', 'require-call'),
    ]),
    'other.js': file(7),
    'x.css': file(12),
    'm.js.map': file(4),
  })
  assert.equal(r.after.parts.asset, 16)
  assert.equal(r.after.parts.other, 7)
  assert.equal(r.after.external, 1)
  assert.equal(r.after.skipped, 2)
  assert.equal(r.after.initial, 5)
})
test('dangling JS target makes initial budget inconclusive', () => {
  const r = once(
    { 'a.js': file(1, 'start.ts', [edge('missing.js')]) },
    { budget: { total: 1, initial: 2 } },
  )
  assert.equal(r.passed, false)
  assert.deepEqual(
    r.checks.map((c) => c.state),
    ['pass', 'unknown'],
  )
  assert.equal(r.after.missing[0].path, 'missing.js')
})
test('source only present on one side, absent on both, or CSS-only', () => {
  const r = compare(bundle(simple), bundle({ 'x.css': file(3) }), {
    entry: 'src/main.ts',
    budget: { growth: 1 },
  })
  assert.equal(r.checks[0].state, 'unknown')
  assert.throws(() => once(simple, { entry: 'ghost' }))
  assert.equal(once({ 'x.css': file(1) }, { budget: { total: 1 } }).passed, true)
})
test('hash path change remains added/removed, input path still matched', () => {
  const r = compare(
    bundle({ 'app-a.js': file(20, 'main.ts', [], { 'm.ts': { bytesInOutput: 10 } }) }),
    bundle({ 'app-b.js': file(25, 'main.ts', [], { 'm.ts': { bytesInOutput: 13 } }) }),
  )
  assert.equal(r.outputs.length, 2)
  assert.equal(r.modules.length, 1)
  assert.equal(r.modules[0].delta, 3)
  assert.equal(r.after.residual, 12)
})
test('input across multiple files counted once per emitted copy', () => {
  const x = { 'same.ts': { bytesInOutput: 4 } }
  const r = once({ 'a.js': file(10, 'a', [], x), 'b.js': file(10, 'b', [], x) })
  assert.equal(r.modules[0].b?.bytes, 8)
  assert.equal(r.modules[0].b?.links.length, 2)
})
test('reject invalid metadata and unsafe counts', () => {
  for (const b of [-1, NaN, Infinity, 1.2, Number.MAX_SAFE_INTEGER + 1])
    assert.throws(() => once({ 'm.js': file(b) }))
  assert.throws(() => once({ ...simple, 'm.js': file(Number.MAX_SAFE_INTEGER) }))
  assert.throws(() => compare(null, {}))
  assert.throws(() => once({}))
  assert.throws(() =>
    compare(bundle(simple), { inputs: {}, outputs: { unknown: { bytes: 42, inputs: {} } } }),
  )
})
test('hostile-looking keys act as plain text paths', () => {
  const data = JSON.parse('{"inputs":{},"outputs":{"__proto__":{"inputs":{},"imports":[],"bytes":3}}}')
  assert.equal(compare(data, data).outputs[0].path, '__proto__')
})
test('250 seeded cyclic graphs against per-entry independent closure sets', () => {
  let seed = 284
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed >>> 12
  }
  for (let trial = 0; trial < 250; trial++) {
    const n = 5 + (random() % 25),
      roots = 1 + (random() % 4)
    const outputs: Record<string, ReturnType<typeof file>> = {}
    for (let i = 0; i < n; i++) {
      const imports = []
      for (let j = 0; j < n; j++) {
        const pick = random() % 15
        if (pick < 2) imports.push(edge(j + '.js'))
        else if (pick === 2 && j >= roots) imports.push(lazy(j + '.js'))
      }
      outputs[i + '.js'] = file(1 + (random() % 500), i < roots ? i + '.ts' : undefined, imports)
    }
    function visit(node: string, seen: Set<string>, withLazy: boolean) {
      if (seen.has(node)) return
      seen.add(node)
      for (const e of outputs[node].imports)
        if (withLazy || e.kind === 'import-statement') visit(e.path, seen, withLazy)
    }
    const owners = new Map<string, number>(),
      reachable = new Set<string>()
    for (let i = 0; i < roots; i++) {
      const seen = new Set<string>()
      visit(i + '.js', seen, false)
      visit(i + '.js', reachable, true)
      for (const p of seen) owners.set(p, (owners.get(p) ?? 0) + 1)
    }
    const parts = { own: 0, shared: 0, lazy: 0, other: 0, asset: 0 }
    for (const [p, o] of Object.entries(outputs)) {
      const ownersHere = owners.get(p) ?? 0
      const slot =
        ownersHere >= 2 ? 'shared' : ownersHere === 1 ? 'own' : reachable.has(p) ? 'lazy' : 'other'
      parts[slot] += o.bytes
    }
    assert.deepEqual(once(outputs).after.parts, parts)
  }
})
const cli = (...args: string[]) =>
  spawnSync(
    process.execPath,
    ['dist/bundleraft.mjs', 'examples/before.json', 'examples/after.json', ...args],
    { encoding: 'utf8' },
  )
test('CLI includes the full JSON report even on budget failure', () => {
  const child = cli('--max-growth', '1024')
  assert.equal(child.status, 2)
  assert.deepEqual(
    JSON.parse(child.stdout),
    JSON.parse(JSON.stringify(example({ budget: { growth: 1024 } }))),
  )
})
test('CLI accepts explicit entries and multiple inclusive caps', () => {
  const child = cli(
    '--entry',
    'src/trips.ts',
    '--max-total',
    '15705',
    '--max-initial',
    '5997',
    '--max-growth',
    '604',
  )
  assert.equal(child.status, 0)
  assert.equal(JSON.parse(child.stdout).metrics.growth, 604)
})
test('CLI rejects invalid budget, duplicate flags and unknown entries', () => {
  assert.equal(cli('--max-growth', '-1').status, 1)
  assert.equal(cli('--max-total', '4', '--max-total', '3').status, 1)
  assert.equal(cli('--entry', 'absent').status, 1)
})
