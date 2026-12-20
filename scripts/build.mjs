import { build } from 'esbuild'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
for (const p of ['dist', 'docs']) mkdirSync(p, { recursive: true })
const data = (id) => JSON.stringify(JSON.parse(readFileSync('examples/' + id + '.json', 'utf8')))
const js = (
  await build({
    entryPoints: ['src/app.ts'],
    bundle: true,
    write: false,
    format: 'iife',
    charset: 'utf8',
    minify: true,
    target: 'es2022',
    define: { BEFORE: data('before'), AFTER: data('after') },
  })
).outputFiles[0].text
const html = readFileSync('src/index.html', 'utf8')
  .replace('<!--css-->', () => '<style>' + readFileSync('src/styles.css', 'utf8') + '</style>')
  .replace('<!--app-->', () => '<script>' + js.replace(/<\/script/gi, '<\\/script') + '</script>')
writeFileSync('dist/BundleRaft.html', html)
await build({
  entryPoints: ['src/cli.ts'],
  outfile: 'dist/bundleraft.mjs',
  bundle: true,
  platform: 'node',
  format: 'esm',
  charset: 'utf8',
})
