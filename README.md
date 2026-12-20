# BundleRaft

[下载 v0.1.0](https://github.com/MeguminBurst/bundleraft/releases/tag/v0.1.0)　·　下载单个 HTML 后可在本地浏览器离线打开。源码与预构建版本包含在 ZIP 文件中。

Compare two esbuild metafiles offline. Trace a regression from entry points to shared or lazy chunks, inspect per-module contributions and enforce byte budgets in CI. The standalone HTML and Node CLI share one TypeScript analysis engine. Neither requires runtime packages.

![BundleRaft compares two real code-split esbuild builds](docs/preview.jpg)

## 一分钟找到回归原因

双击打开 [dist/BundleRaft.html](dist/BundleRaft.html)。内置示例是一个远足图鉴的两次实际构建。基线有 64 条步道，候选版有 72 条，增加了按需加载的沿途观测功能，并将图鉴页天气预报改为直接展示。

1. 看默认的「全部推断入口」。候选版总产物增长 **3,892 B**，静态 JS 却增加了 **4,262 B**。这部分超过示例增量预算 1,024 B。
2. 从按静态变化排序的模块表打开 `src/weather.ts`。它的总贡献只增加 383 B，却从动态增量移动到了静态范围，使静态 JS 多了 3,544 B。点击候选文件名可查看它的输入与依赖。
3. 点绿色共享区域，核对两个入口共用的 **5,714 B**。再次点击清除过滤。选择 `src/trips.ts`，静态 JS 仅增加 604 B，预算通过。修改静态增量上限为 603，可复现临界失败。
4. 导出 JSON 保留当前入口、预算、完整模块表、输出表与诊断。搜索、排序、翻页和色块筛选仅影响显示。

| 统计项 | 基线 A | 候选 B | 变化 |
| --- | ---: | ---: | ---: |
| 全部输出 | 11,813 B | 15,705 B | +3,892 B |
| 两个推断入口的静态 JS 并集 | 5,683 B | 9,945 B | +4,262 B |
| 其中共享静态 JS | 5,110 B | 5,714 B | +604 B |
| 动态增量 | 5,780 B | 5,410 B | −370 B |
| 非 JS 输出 | 350 B | 350 B | 0 B |

图鉴入口在候选版静态可达 9,662 B，收藏页可达 5,997 B。两项相加会重复计算共享块。这里两个入口的并集是 9,662 + 5,997 − 5,714 = 9,945 B。

## 分析自己的构建

在两次 esbuild 构建中保持入口、工作目录、命名模板、压缩选项和工具版本一致。使用命令行的 `--metafile=build.json`，或在使用 JS API 时保存 `metafile` 对象。例如以下代码可合并进已有的构建脚本。

```js
import { build } from 'esbuild'
import { writeFileSync } from 'node:fs'

const { metafile } = await build({
  entryPoints: ['src/main.ts'],
  outdir: 'dist',
  bundle: true,
  format: 'esm',
  splitting: true,
  metafile: true,
})
writeFileSync('build.json', JSON.stringify(metafile))
```

在浏览器中用「导入构建」载入两次生成的文件，每份最多 20,000,000 字节。导入成功会清空示例预算，加载失败则保留原对比。无需选择源码或产物内容。报告会包含文件路径和依赖名，公开前请检查。页面不保存会话。

## 命令行与 CI

在项目目录使用 Node.js 24.14+ 直接运行预构建 CLI。

```sh
node dist/bundleraft.mjs examples/before.json examples/after.json
node dist/bundleraft.mjs examples/before.json examples/after.json --entry src/trips.ts --max-total 18000 --max-initial 10500 --max-growth 1024
```

不指定 `--entry` 时每一侧单独推断入口。指定后按 `entryPoint` 的源路径精确匹配，可选中动态分包独立分析。三个上限均可省略，单位为非负整数字节，等于上限时通过。

| 选项 | 检查值 |
| --- | --- |
| `--max-total` | 候选全部输出的原始字节总和 |
| `--max-initial` | 候选选定入口静态可达的 JS 字节并集 |
| `--max-growth` | 静态 JS 候选值减基线值，允许结果为负 |

标准输出是 JSON，可用 `> report.json` 重定向保存。退出码 0 表示已启用检查均通过或未设置预算，1 表示输入或参数错误，2 表示至少一项预算超限或无法判定。返回 2 时仍输出完整报告。`passed` 只表示已启用检查的结果，静态图是否完整另见 `initialKnown`。

## 口径与边界

- **原始字节**。使用 `outputs[path].bytes`，包括 CSS、图片、source map 和其他输出。单位 B。实际网络流量还取决于压缩、缓存、预加载和用户行为。
- **入口**。默认取带 `entryPoint` 且未被内部动态导入指向的 JS 输出。显式构建入口也可能被动态导入，此时用单入口查看。两个版本的推断入口集合可能变化，请检查底部诊断。任何一侧没有选中入口，或 JS 输出中有未解析的内部静态、动态导入目标时，静态相关预算均标记 `unknown`。仅在单侧缺失的入口按该侧空集合展示，在两侧都不存在的指定入口视为参数错误。
- **遍历**。识别 `.js`、`.mjs` 和 `.cjs`。从选中入口仅沿内部 `import-statement` 遍历得到静态集合。可由两个以上入口输出静态到达的文件归入共享。再允许 `dynamic-import` 并扣除静态集合，得到所有潜在动态增量，包含嵌套动态导入。剩余 JS 归入其他 JS。按输出路径去重，循环、菱形与多次引用不会重复计数。外部依赖、非 JS 以及其他导入类型不参与遍历。自定义 JS 后缀或 CommonJS 运行时加载可能需要另行分析。
- **命名**。输出文件按完整路径精确匹配，不猜测哈希或重命名。哈希变化会显示一次移除和一次新增。模块按 `outputs[*].inputs` 的源路径匹配。路径大小写、分隔符与前缀均保留。无匹配时表格显示「—」，变化按缺失侧为零计算。
- **归因**。模块贡献是同一模块所有实际输出副本的 `bytesInOutput` 之和。输出总字节减贡献总和单列为未归因差额，不按比例分配。搜索和图例用于筛选相关路径，表格仍显示匹配路径的全量贡献。静态变化列仅计算静态部分。
- **运行环境**。统计依赖完整、真实的 esbuild metafile。只校验分析所需字段，不验证所有原始输入，也不检查 JS 行为。浏览器在主线程分析，大型构建可改用 CLI。

## 复现与开发

```sh
npm ci
npm run verify
npm run format:check
```

[示例生成器](scripts/fixtures.mjs) 在 `artifacts/before` 与 `artifacts/after` 生成原创 TypeScript 小应用，调用锁定版本 esbuild 并检查磁盘产物字节。`npm run fixtures:check` 核对两份已提交 JSON。修改示例后用 `npm run fixtures` 重新生成，按需同步基准测试与文档。

`npm run verify` 依次复建样例并核对、执行类型检查与打包、运行核心和 CLI 测试、启动离线浏览器测试。测试使用 250 组可复现的随机图与独立的逐入口搜索算法交叉验证。浏览器测试覆盖八个屏幕宽度、切换入口与预算、图例过滤、文件导入、诊断和报告导出。需要本机安装 Chromium 系浏览器，自动检测失败可设置 `CHROME_PATH` 为可执行文件路径。

- [分析引擎](src/engine.ts) 使用多源传播标注独占与共享，再单独计算动态可达范围。
- [样例运行测试](test/demo.mjs) 在断网浏览器中用本地文件响应请求，实际执行两版图鉴页和收藏页，点击天气、行程与沿途观测，检查动态分包加载效果。
- [浏览器界面](src/app.ts) 与 [CLI](src/cli.ts) 使用同一报告结构和预算函数。
- [CI](.github/workflows/check.yml) 在 push 和 pull request 时运行验证流程。

## License

[MIT](LICENSE)
