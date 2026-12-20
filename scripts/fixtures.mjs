// A small two-page trail planner. The browser app itself has no network dependencies.
import { build } from 'esbuild'
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
const peaks = ['星湖', '白桦', '青鸟', '南山', '薄荷', '雨林', '松岭', '远帆']
const trails = [
  '溪谷步道',
  '观景台',
  '湖畔长廊',
  '雨林小径',
  '林场遗址',
  '山脊营地',
  '花园环线',
  '雾海木栈道',
  '竹林小径',
  '白沙湾',
]
const range = (count, fn) => Array.from({ length: count }, (_, i) => fn(i))
for (const [version, next] of [
  ['before', false],
  ['after', true],
]) {
  const dir = resolve('artifacts', version)
  mkdirSync(dir + '/src', { recursive: true })
  const save = (name, source) => writeFileSync(dir + '/src/' + name, source)
  const rows = range(next ? 72 : 64, (i) => ({
    id: i,
    title: peaks[i % 8] + trails[Math.floor(i / 8)],
    km: (((i * 7) % 128) + 25) / 10,
    rise: 90 + ((i * 11) % 440),
    notes: ['适合傍晚', '准备饮用水', '沿途有休息亭', '注意路标', '建议清晨出发'][i % 5],
  }))
  save('trails.ts', `export const trails=${JSON.stringify(rows)};`)
  save(
    'common.ts',
    `import {trails} from './trails'
 export const find=(id:number)=> trails.find(t=>t.id===id)!
 export function add(text:string, tag='p'){
 const el=document.createElement(tag)
 el.textContent=text
 document.body.append(el)
 return el
 }
 export function line(id:number){
 const t=find(id)
 return t.title+' · '+t.km+' km · 爬升 '+t.rise+' m'
 }
 export const planner=(id:number)=>import('./plan').then(m=>m.print(id))
 `,
  )
  save(
    'weather.ts',
    `import {add} from './common'
 const forecast=${JSON.stringify(rows.map((_, i) => ({ degree: 11 + (i % 15), wind: 3 + (i % 12), sky: ['晴', '薄雾', '小雨', '多云'][i % 4], sunrise: '06:' + String(10 + (i % 40)) })))}
 export function show(id:number){const f=forecast[id];add(f.degree+' ℃ · '+f.sky+' · 风速 '+f.wind+' km/h · 日出 '+f.sunrise)}
 `,
  )
  save(
    'plan.ts',
    `import {add,find,line} from './common'
 const routes=${JSON.stringify(rows.map((_, i) => ({ water: 1 + (i % 3), start: ['南门', '北站', '渡口', '东门'][i % 4], minutes: 65 + ((i * 3) % 200) })))}
 export function print(id:number){
 const r=routes[id]
 add(line(id),'h2'); add([r.start+' 出发',r.minutes+' 分钟',r.water+' L 水',find(id).notes].join(' · '))
 }`,
  )
  save(
    'guide.ts',
    `import {add,planner,line} from './common'
 import {trails} from './trails'
 import './theme.css'
 ${next ? "import {show} from './weather'" : ''}
 add('远足图鉴','h1')
 for(const {id} of trails) {
 add(line(id),'h3')
 ${next ? 'show(id)' : "add('天气','button').onclick=()=>import('./weather').then(m=>m.show(id))"}
 add('生成计划','button').onclick=()=>planner(id)
 ${next ? "add('沿途观测','button').onclick=()=>import('./wildlife').then(m=>m.list(id))" : ''}
 }`,
  )
  save(
    'trips.ts',
    `import {add,planner,line} from './common'
 import './theme.css'
 add('周末收藏','h1')
 for(const id of [5,7,13,16]) {
 add(line(id),'h2')
 add('天气','button').onclick=()=>import('./weather').then(m=>m.show(id))
 add('行程','button').onclick=()=>planner(id)
 }`,
  )
  save(
    'wildlife.ts',
    `import {add} from './common'
 const notes=${JSON.stringify(rows.map((_, i) => ({ species: ['松鼠', '鹭鸶', '白鹡鸰', '翠鸟', '岩燕'][i % 5], distance: 200 + ((i * 23) % 710) })))}
 export function list(id:number){const f=notes[id];add(f.distance+' m 处可见'+f.species)}`,
  )
  save(
    'theme.css',
    'body{max-width:44rem;margin:3rem auto;background:#f4f4ed;color:#193b34;font:16px system-ui} button{padding:.4rem 1rem;margin:.3rem;background:#e7efea;border:1px solid #92b4a8}',
  )
  const result = await build({
    absWorkingDir: dir,
    entryPoints: ['src/guide.ts', 'src/trips.ts'],
    bundle: true,
    splitting: true,
    format: 'esm',
    outdir: 'dist',
    metafile: true,
    charset: 'utf8',
    minify: true,
    chunkNames: 'parts/[name]-[hash]',
  })
  for (const [file, o] of Object.entries(result.metafile.outputs)) {
    if (readFileSync(dir + '/' + file).length !== o.bytes) throw Error('Size mismatch ' + file)
  }
  const json = JSON.stringify(result.metafile, null, 2) + '\n'
  const target = 'examples/' + version + '.json'
  if (process.argv.includes('--check')) {
    if (readFileSync(target, 'utf8').replaceAll('\r\n', '\n') !== json)
      throw Error('Fixture drift: ' + target)
  } else writeFileSync(target, json)
  for (const entry of ['guide', 'trips']) {
    writeFileSync(
      dir + '/dist/' + entry + '.html',
      `<!doctype html><meta charset=utf-8><link rel=stylesheet href=${entry}.css><body><script type=module src=${entry}.js></script>`,
    )
  }
  console.log(version, Object.keys(result.metafile.outputs))
}
