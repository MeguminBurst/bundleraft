export type Scope = 'own' | 'shared' | 'lazy' | 'other' | 'asset'
export const scopes: Scope[] = ['own', 'shared', 'lazy', 'other', 'asset']
export type Budget = { total?: number; initial?: number; growth?: number }
export type Options = { entry?: string; budget?: Budget }
type Edge = { path: string; kind: string; external: boolean }
type Output = {
  path: string
  bytes: number
  entry?: string
  inputs: { path: string; bytes: number }[]
  imports: Edge[]
}
export type Unit = Record<Scope, number> & {
  bytes: number
  links: { path: string; bytes: number; scope: Scope }[]
  imports?: Edge[]
}
type NodePair = { path: string; a?: Unit; b?: Unit; delta: number }
const js = (p: string) => /\.(?:js|mjs|cjs)$/i.test(p)
function object(x: unknown): Record<string, unknown> {
  if (!x || typeof x !== 'object' || Array.isArray(x))
    throw Error('需要 metafile JSON 对象及 inputs、outputs 字段')
  return x as Record<string, unknown>
}
function count(x: unknown): number {
  if (typeof x !== 'number' || !Number.isSafeInteger(x) || x < 0) throw Error('字节数必须为非负安全整数')
  return x
}
function name(p: unknown): string {
  if (typeof p !== 'string' || !p.trim()) throw Error('路径与导入类型不能为空')
  return p
}
function parse(data: unknown) {
  const raw = object(data)
  object(raw.inputs)
  const files = new Map<string, Output>()
  let bytes = 0,
    attributed = 0
  for (const [path, info] of Object.entries(object(raw.outputs))) {
    const item = object(info)
    bytes = count(bytes + count(item.bytes))
    if (!Array.isArray(item.imports)) throw Error('缺少输出文件 imports 数组')
    const imports = item.imports.map((i) => {
      const edge = object(i)
      if (edge.external !== undefined && typeof edge.external !== 'boolean')
        throw Error('external 必须为布尔值')
      return { path: name(edge.path), kind: name(edge.kind), external: edge.external === true }
    })
    const inputs = Object.entries(object(item.inputs)).map(([k, v]) => {
      const n = count(object(v).bytesInOutput)
      attributed = count(attributed + n)
      return { path: name(k), bytes: n }
    })
    files.set(path, {
      path: name(path),
      bytes: count(item.bytes),
      entry: item.entryPoint === undefined ? undefined : name(item.entryPoint),
      inputs,
      imports,
    })
  }
  if (!files.size) throw Error('outputs 中没有构建产物')
  return { files, bytes, attributed }
}
function empty(): Unit {
  return { own: 0, shared: 0, lazy: 0, other: 0, asset: 0, bytes: 0, links: [] }
}
function analyze(raw: unknown, entry?: string) {
  const { files, bytes, attributed } = parse(raw)
  const incoming = new Set<string>(),
    candidates = new Set<string>()
  const edges = new Map<string, { sync: string[]; async: string[] }>()
  const missing: { from: string; path: string }[] = []
  let external = 0,
    skipped = 0
  for (const f of files.values()) {
    if (!js(f.path)) continue
    if (f.entry) candidates.add(f.entry)
    const sync: string[] = [],
      defer: string[] = []
    for (const e of f.imports) {
      if (e.external) {
        external++
        continue
      }
      if (e.kind !== 'import-statement' && e.kind !== 'dynamic-import') {
        skipped++
        continue
      }
      if (!files.has(e.path)) {
        missing.push({ from: f.path, path: e.path })
        continue
      }
      if (!js(e.path)) {
        skipped++
        continue
      }
      if (e.kind === 'dynamic-import') {
        incoming.add(e.path)
        defer.push(e.path)
      } else sync.push(e.path)
    }
    edges.set(f.path, { sync, async: defer })
  }
  const roots = Array.from(files.values())
    .filter((f) => js(f.path) && f.entry && (entry ? f.entry === entry : !incoming.has(f.path)))
    .map((f) => f.path)
  // A node transitions at most twice: unseen -> one owner -> several owners.
  const owner = new Map<string, string | null>()
  const queue: Array<[string, string | null]> = roots.map((k) => [k, k])
  for (let i = 0; i < queue.length; i++) {
    const [p, root] = queue[i],
      known = owner.get(p)
    if (known === null || known === root) continue
    const next = known === undefined ? root : null
    owner.set(p, next)
    for (const dep of edges.get(p)!.sync) queue.push([dep, next])
  }
  const reach = new Set(roots)
  for (const path of reach) {
    const { sync, async } = edges.get(path)!
    for (const dep of sync) reach.add(dep)
    for (const dep of async) reach.add(dep)
  }
  const outputs = new Map<string, Unit>(),
    modules = new Map<string, Unit>()
  const parts = { own: 0, shared: 0, lazy: 0, other: 0, asset: 0 }
  for (const f of files.values()) {
    const scope: Scope = !js(f.path)
      ? 'asset'
      : owner.get(f.path) === null
        ? 'shared'
        : owner.has(f.path)
          ? 'own'
          : reach.has(f.path)
            ? 'lazy'
            : 'other'
    const node = empty()
    node.bytes = node[scope] = f.bytes
    node.imports = f.imports
    parts[scope] += f.bytes
    outputs.set(f.path, node)
    for (const input of f.inputs) {
      const mod = modules.get(input.path) ?? empty()
      mod.bytes += input.bytes
      mod[scope] += input.bytes
      mod.links.push({ path: f.path, bytes: input.bytes, scope })
      modules.set(input.path, mod)
      node.links.push({ ...input, scope })
    }
  }
  const stats = {
    bytes,
    initial: parts.own + parts.shared,
    parts,
    roots,
    missing,
    external,
    skipped,
    attributed,
    residual: bytes - attributed,
    files: files.size,
  }
  return { stats, outputs, modules, candidates }
}
function pair(a: Map<string, Unit>, b: Map<string, Unit>): NodePair[] {
  const paths = new Set([...a.keys(), ...b.keys()])
  return [...paths]
    .map((path) => ({
      path,
      a: a.get(path),
      b: b.get(path),
      delta: (b.get(path)?.bytes ?? 0) - (a.get(path)?.bytes ?? 0),
    }))
    .sort(
      (x, y) =>
        Math.abs(y.delta) - Math.abs(x.delta) || (x.path < y.path ? -1 : x.path > y.path ? 1 : 0),
    )
}
export function compare(before: unknown, after: unknown, options: Options = {}) {
  const entry = options.entry === undefined ? undefined : name(options.entry)
  const a = analyze(before, entry),
    b = analyze(after, entry)
  const entries = [...new Set([...a.candidates, ...b.candidates])].sort()
  if (entry && !entries.includes(entry)) throw Error('所选入口在两个版本中均不存在')
  const initialKnown = !!(
    a.stats.roots.length &&
    b.stats.roots.length &&
    !a.stats.missing.length &&
    !b.stats.missing.length
  )
  const metrics = {
    total: b.stats.bytes,
    initial: b.stats.initial,
    growth: b.stats.initial - a.stats.initial,
  }
  return {
    entry: entry ?? null,
    entries,
    before: a.stats,
    after: b.stats,
    initialKnown,
    metrics,
    ...evaluate(metrics, initialKnown, options.budget),
    outputs: pair(a.outputs, b.outputs),
    modules: pair(a.modules, b.modules),
  }
}
export function evaluate(metrics: Required<Budget>, initialKnown: boolean, budget: Budget = {}) {
  const checks = (['total', 'initial', 'growth'] as const).flatMap((key) => {
    const limit = budget[key]
    if (limit === undefined) return []
    count(limit)
    const value = metrics[key]
    const state: 'pass' | 'fail' | 'unknown' =
      key !== 'total' && !initialKnown ? 'unknown' : value > limit ? 'fail' : 'pass'
    return [{ key, limit, value, state }]
  })
  return { checks, passed: checks.every((check) => check.state === 'pass') }
}
export type Report = ReturnType<typeof compare>
