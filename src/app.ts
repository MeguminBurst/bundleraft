import { compare, evaluate, scopes, type Budget, type Scope, type Report, type Unit } from './engine.ts'
declare const BEFORE: unknown, AFTER: unknown
type Tab = 'modules' | 'outputs'
type Row = Report['modules'][number]
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
const input = (id: string) => $<HTMLInputElement>(id)
const button = (id: string) => $<HTMLButtonElement>(id)
const select = $<HTMLSelectElement>('entry')
const dialog = $<HTMLDialogElement>('upload')
const labels = {
  own: '独占静态',
  shared: '共享静态',
  lazy: '动态增量',
  other: '其他 JS',
  asset: '非 JS',
}
const colors = { own: '#cefa79', shared: '#54cdb0', lazy: '#b3abff', other: '#93afbe', asset: '#ffb170' }
const keys = ['total', 'initial', 'growth'] as const
const limits = { total: '总产物', initial: '静态 JS', growth: '静态增量' }
const num = (n: number) => n.toLocaleString('en-US')
const sign = (n: number) => (n > 0 ? '+' : '') + num(n)
const sum = (v?: Unit) => (v ? v.own + v.shared : 0)
const initial = (r: Row) => sum(r.b) - sum(r.a)
const unique = (values: string[]) => Array.from(new Set(values))
function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', value = '') {
  const node = document.createElement(tag)
  if (cls) node.className = cls
  node.textContent = value
  return node
}
function pressed(id: string, on: boolean) {
  $(id).setAttribute('aria-pressed', String(on))
}
let old: unknown,
  newer: unknown,
  report: Report,
  tab: Tab = 'modules',
  scope: Scope | undefined,
  sortByInitial = true,
  highlight = '',
  page = 0
const PAGE = 12
for (let i = 0; i < 22; i++) {
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
  path.setAttribute(
    'd',
    `M${20 + i * 8} -5 C ${120 + i * 8} 85, ${245 - i * 5} 15, ${264 + i * 6} 112 S ${362 + i * 6} 175,450 214`,
  )
  path.setAttribute('stroke', '#beebbe')
  path.setAttribute('fill', 'none')
  $('texture').append(path)
}
for (const key of keys) {
  const box = el('div', 'limit')
  box.id = 'box-' + key
  const line = el('div', 'budgetline'),
    label = el('label', '', limits[key]),
    field = el('input')
  label.htmlFor = field.id = 'cap-' + key
  field.placeholder = '不限'
  field.inputMode = 'numeric'
  field.autocomplete = 'off'
  field.setAttribute('aria-label', limits[key] + '预算，单位 B')
  field.addEventListener('input', () => {
    if (validBudget()) {
      Object.assign(report, evaluate(report.metrics, report.initialKnown, budgetValues()))
      budgets()
    }
  })
  line.append(label, field)
  const track = el('div', 'track'),
    fill = el('i')
  fill.id = 'fill-' + key
  track.append(fill)
  const note = el('small')
  note.id = 'note-' + key
  box.append(line, track, note)
  $('limits').append(box)
}
function validBudget() {
  const bad = keys.some((k) => {
    const value = input('cap-' + k).value.trim()
    return value !== '' && (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)))
  })
  if (bad) {
    $('status').textContent = '请填非负整数'
    $('status').className = 'fail'
  }
  button('export').disabled = bad
  return !bad
}
function budgetValues() {
  const budget: Budget = {}
  for (const k of keys) {
    const val = input('cap-' + k).value.trim()
    if (val && /^\d+$/.test(val) && Number.isSafeInteger(Number(val))) budget[k] = Number(val)
  }
  return budget
}
function budgets() {
  const unknown = report.checks.some((c) => c.state === 'unknown')
  $('status').textContent = !report.checks.length
    ? '未设置'
    : report.checks.some((c) => c.state === 'fail')
      ? '超出预算'
      : unknown
        ? '待核对'
        : '全部通过'
  $('status').className = report.passed ? '' : 'fail'
  for (const k of keys) {
    const actual = report.metrics[k]
    const c = report.checks.find((r) => r.key === k)
    const value = (k === 'growth' ? sign(actual) : num(actual)) + ' B'
    const note = !c
      ? '未设置'
      : c.state === 'unknown'
        ? '入口或依赖缺失'
        : c.state === 'fail'
          ? '超出 ' + num(actual - c.limit) + ' B'
          : '余量 ' + num(c.limit - actual) + ' B'
    const percent =
      !c || c.state === 'unknown'
        ? 0
        : actual <= 0
          ? 0
          : c.limit === 0
            ? 100
            : Math.min(100, (actual / c.limit) * 100)
    $('fill-' + k).style.width = percent + '%'
    $('box-' + k).classList.toggle('fail', !!c && c.state !== 'pass')
    $('note-' + k).replaceChildren(el('span', '', value), el('span', '', note))
  }
  validBudget()
}
function metric(title: string, a: number, b: number) {
  const val = el('div', 'metric', title)
  const number = el('strong', '', num(b))
  number.title = num(b) + ' B'
  if (b >= 1000000) number.classList.add('long')
  number.append(el('small', '', ' B'))
  const rate = !a ? (b ? '新增' : '持平') : (((b - a) / a) * 100).toFixed(1) + '%'
  val.append(number, el('span', b <= a ? 'down' : '', sign(b - a) + ' B'))
  val.append(el('em', '', rate))
  return val
}
function summary() {
  const a = report.before,
    b = report.after
  $('metrics').replaceChildren(
    metric('总产物', a.bytes, b.bytes),
    metric('静态 JS', a.initial, b.initial),
    metric('动态增量', a.parts.lazy, b.parts.lazy),
  )
  const max = Math.max(1, a.bytes, b.bytes)
  $('legend').replaceChildren()
  for (const [id, s] of [
    ['A', a],
    ['B', b],
  ] as const) {
    $('total' + id).textContent = num(s.bytes) + ' B'
    const bar = $('bar' + id)
    bar.replaceChildren()
    for (const key of scopes) {
      if (!s.parts[key]) continue
      const part = el('button')
      part.dataset.scope = key
      part.style.width = (s.parts[key] * 100) / max + '%'
      part.style.setProperty('--color', colors[key])
      part.title = id + ' · ' + labels[key] + ' · ' + num(s.parts[key]) + ' B'
      part.setAttribute('aria-label', part.title)
      part.onclick = () => filter(key)
      part.onmouseenter = part.onfocus = () => hint(key)
      part.onmouseleave = part.onblur = () => hint(scope)
      bar.append(part)
    }
  }
  for (const key of scopes) {
    if (!a.parts[key] && !b.parts[key]) continue
    const item = el('button', 'legend-item', labels[key])
    item.id = 'legend-' + key
    item.dataset.scope = key
    item.style.setProperty('--color', colors[key])
    item.onclick = () => filter(key)
    item.onmouseenter = item.onfocus = () => hint(key)
    item.onmouseleave = item.onblur = () => hint(scope)
    $('legend').append(item)
  }
  if (scope && !$('legend-' + scope)) scope = undefined
  hint(scope)
  $('notice').hidden = report.initialKnown
  $('notice').textContent = '入口或内部依赖在某一版本中缺失。静态统计仅供排查，请展开底部诊断。'
  $('diagnostics').textContent = [a, b]
    .map((s, i) =>
      [
        (i ? '候选 B' : '基线 A') + '　·　入口输出　' + (s.roots.join('、') || '无'),
        '外部边 ' +
          s.external +
          ' 条，跳过其他边 ' +
          s.skipped +
          ' 条，缺失目标 ' +
          s.missing.length +
          ' 条，未归因差额 ' +
          num(s.residual) +
          ' B。',
        ...s.missing.slice(0, 8).map((m) => m.from + ' → ' + m.path),
      ].join('\n'),
    )
    .join('\n\n')
}
function hint(key?: Scope) {
  const { before: a, after: b } = report
  const note =
    b.roots.length >= 2
      ? '候选 B 的 ' + b.roots.length + ' 个入口共用 ' + num(b.parts.shared) + ' B 静态 JS，已去重。'
      : '候选 B 的静态范围已按输出路径去重。'
  $('hint').textContent = key
    ? labels[key] +
      '　' +
      num(a.parts[key]) +
      ' B → ' +
      num(b.parts[key]) +
      ' B　(' +
      sign(b.parts[key] - a.parts[key]) +
      ' B)　·　点击切换筛选'
    : note + '选择色块查看相关明细。'
  for (const e of document.querySelectorAll<HTMLButtonElement>('[data-scope]')) {
    e.setAttribute('aria-pressed', String(e.dataset.scope === scope))
    e.classList.toggle('dim', !!key && e.dataset.scope !== key)
  }
}
function filter(key?: Scope) {
  scope = key === scope ? undefined : key
  input('search').value = ''
  hint(scope)
  resetRows()
}
function focusRow(path: string) {
  highlight = path
  rows()
}
function jump(path: string) {
  tab = tab === 'modules' ? 'outputs' : 'modules'
  input('search').value = path
  scope = undefined
  highlight = path
  page = 0
  hint(scope)
  rows()
}
function detail(item?: Row) {
  const host = $('detail')
  host.replaceChildren(el('h2', '', tab === 'modules' ? '贡献去向' : '文件构成'))
  if (!item) {
    host.append(el('p', '', '没有匹配路径。'))
    return
  }
  host.append(el('h3', '', item.path))
  const phase = (v?: Unit) =>
    v
      ? unique(v.links.map((l) => labels[l.scope])).join('、') ||
        scopes
          .filter((k) => v[k])
          .map((k) => labels[k])
          .join('、') ||
        '空文件'
      : '无匹配'
  host.append(el('p', '', phase(item.a) + ' → ' + phase(item.b)))
  for (const [version, u] of [
    ['基线 A', item.a],
    ['候选 B', item.b],
  ] as const) {
    const box = el('div', 'subgroup')
    box.append(el('div', 'detail-caption', version + '　' + (u ? num(u.bytes) + ' B' : '无匹配')))
    if (u) {
      for (const link of [...u.links].sort((x, y) => y.bytes - x.bytes)) {
        const b = el('button', 'link', link.path)
        b.onclick = () => jump(link.path)
        box.append(b, el('small', '', labels[link.scope] + ' · ' + num(link.bytes) + ' B'))
      }
      if (tab === 'outputs') {
        box.append(
          el('p', '', '未归因差额 ' + num(u.bytes - u.links.reduce((a, l) => a + l.bytes, 0)) + ' B'),
        )
        for (const edge of u.imports ?? []) {
          box.append(el('p', '', edge.kind + (edge.external ? '（外部）' : '') + ' → ' + edge.path))
        }
      }
    }
    host.append(box)
  }
  host.append(
    el(
      'div',
      'footnote',
      tab === 'modules' ? '点击文件名追踪该产物的所有输入。' : '点击模块名查看跨产物的贡献。',
    ),
  )
}
function rows() {
  const term = input('search').value.toLowerCase()
  const all = report[tab].filter(
    (m) => m.path.toLowerCase().includes(term) && (!scope || m.a?.[scope] || m.b?.[scope]),
  )
  if (sortByInitial) all.sort((a, b) => Math.abs(initial(b)) - Math.abs(initial(a)))
  if (term)
    all.sort(
      (a, b) => Number(b.path === input('search').value) - Number(a.path === input('search').value),
    )
  const list = all.slice(page * PAGE, (page + 1) * PAGE)
  const active = list.find((m) => m.path === highlight) ?? list[0]
  $('rows').replaceChildren()
  for (const m of list) {
    const tr = el('tr', m === active ? 'selected' : '')
    tr.onclick = () => focusRow(m.path)
    const title = el('td'),
      btn = el('button', '', m.path)
    btn.title = m.path
    title.append(btn)
    const diff = (n: number) => el('td', n > 0 ? 'increase' : n < 0 ? 'reduced' : '', sign(n))
    tr.append(
      title,
      el('td', '', m.a ? num(m.a.bytes) : '—'),
      el('td', '', m.b ? num(m.b.bytes) : '—'),
      diff(m.delta),
      diff(initial(m)),
    )
    $('rows').append(tr)
  }
  detail(active)
  $('result').textContent =
    (scope ? labels[scope] + ' · 相关路径全量统计' : '单位 B') +
    '　/　' +
    (tab === 'modules'
      ? '候选未归因差额 ' + num(report.after.residual) + ' B'
      : '精确路径匹配，— 表示缺失')
  $('cancel').hidden = !scope && !term
  $('count').textContent =
    '共 ' +
    all.length +
    ' 条　·　第 ' +
    (page + 1) +
    ' / ' +
    Math.max(1, Math.ceil(all.length / PAGE)) +
    ' 页'
  button('prev').disabled = page === 0
  button('next').disabled = (page + 1) * PAGE >= all.length
  pressed('sortInitial', sortByInitial)
  pressed('sortDelta', !sortByInitial)
  pressed('modules', tab === 'modules')
  pressed('outputs', tab === 'outputs')
}
function resetRows() {
  page = 0
  highlight = ''
  rows()
}
function refresh() {
  report = compare(old, newer, { entry: select.value || undefined, budget: budgetValues() })
  budgets()
}
function load(a: unknown, b: unknown, demo = false) {
  const checked = compare(a, b)
  old = a
  newer = b
  select.replaceChildren(
    new Option('全部推断入口', ''),
    ...checked.entries.map((path) => new Option(path, path)),
  )
  $('source').textContent = demo
    ? '示例　/　远足图鉴　·　ESBUILD 0.28.2'
    : '本地构建　/　ESBUILD METAFILE'
  for (const [i, key] of keys.entries())
    input('cap-' + key).value = demo ? ['18000', '10500', '1024'][i] : ''
  input('search').value = ''
  tab = 'modules'
  sortByInitial = true
  scope = undefined
  refresh()
  summary()
  resetRows()
}
function demo() {
  load(BEFORE, AFTER, true)
}
select.onchange = () => {
  scope = undefined
  input('search').value = ''
  refresh()
  summary()
  resetRows()
}
$('modules').onclick = () => {
  tab = 'modules'
  input('search').value = ''
  resetRows()
}
$('outputs').onclick = () => {
  tab = 'outputs'
  input('search').value = ''
  resetRows()
}
$('sortDelta').onclick = () => {
  sortByInitial = false
  resetRows()
}
$('sortInitial').onclick = () => {
  sortByInitial = true
  resetRows()
}
input('search').oninput = resetRows
$('cancel').onclick = () => filter()
$('prev').onclick = () => {
  page--
  rows()
}
$('next').onclick = () => {
  page++
  rows()
}
$('reset').onclick = demo
$('export').onclick = () => {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' }),
  )
  const link = el('a')
  link.download = 'bundleraft-report.json'
  link.href = url
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}
$('import').onclick = () => {
  input('left').value = input('right').value = ''
  $('error').textContent = ''
  dialog.showModal()
}
$('close').onclick = () => dialog.close()
async function read(id: string) {
  const file = input(id).files?.[0]
  if (!file) throw Error('请选择两份 JSON')
  if (file.size > 20_000_000) throw Error('单个 JSON 上限为 20 MB')
  try {
    return JSON.parse(await file.text())
  } catch {
    throw Error('无法解析 ' + (id === 'left' ? '基线 A' : '候选 B') + '，请检查 JSON 格式')
  }
}
$('analyze').onclick = async () => {
  button('analyze').disabled = true
  try {
    const a = await read('left'),
      b = await read('right')
    if (!dialog.open) return
    load(a, b)
    dialog.close()
  } catch (e) {
    $('error').textContent = (e as Error).message
  } finally {
    button('analyze').disabled = false
  }
}
demo()
