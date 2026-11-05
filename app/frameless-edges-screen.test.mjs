// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0023 REQ-0030 REQ-0032 REQ-0036 ARC-0012 IMP-0012 IMP-0017 TST-0016
// @vitest-environment node
import { beforeAll, expect, test } from 'vitest'
import { cp, mkdtemp, readFile, symlink, writeFile } from 'node:fs/promises'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setFixed } from './src/fixtures/compiled'
import { SCREEN_PROCESS_TIMEOUT } from './browser-test-setup.mjs'
const exec = promisify(execFile), PAGE = 'cas.pages.home', TEXT = 'cas.pages.home.text'
let directory, app, original, baseCSS
beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), 'capsuleer-frameless-edges-')); app = join(directory, 'app')
  await cp(process.cwd(), app, { recursive: true, filter: source => !/[\\/](node_modules|vendor|dist|screenshots)([\\/]|$)/.test(source) })
  for (const [source, target] of [[resolve('node_modules'), join(app, 'node_modules')],
    [resolve('../capsuleer-schemas'), join(directory, 'capsuleer-schemas')], [resolve('../target'), join(directory, 'target')]])
    await symlink(source, target, 'junction')
  original = JSON.parse(await readFile('cas-image.json', 'utf8')); baseCSS = await readFile('src/style.css','utf8')
}, 120000)
for (const zero of ['child', 'parent']) test(`a declared zero on the ${zero} ${zero === 'child' ? 'cannot supply visible content for' : 'excuses'} a frameless parent`, async () => {
  const image = structuredClone(original)
  setFixed(image.capsules[PAGE], 'appearance.frameless', true)
  setFixed(image.capsules[PAGE], 'appearance.show_title', false)
  setFixed(image.capsules[zero === 'child' ? TEXT : PAGE], 'appearance.opacity', 0)
  const file = join(directory, `zero-${zero}.json`); await writeFile(file, JSON.stringify(image))
  let result
  try { result = { code: 0, ...await exec(process.execPath, ['screen-check.mjs', file], { cwd: app, windowsHide: true, timeout: SCREEN_PROCESS_TIMEOUT, maxBuffer: 4 * 1024 * 1024 }) } }
  catch (error) { result = { code: error.code, stdout: error.stdout, stderr: error.stderr } }
  expect(result.code, result.stderr).toBe(zero === 'child' ? 1 : 0)
  if (zero === 'child') expect(result.stderr).toContain(`${PAGE}: not visible`)
  else { expect(result.stdout).toContain('1440px passed'); expect(result.stdout).toContain('375px passed') }
})

for (const width of [1440, 375]) for (const mode of ['transparent stroke', 'visible stroke', 'transparent fill', 'visible fill', 'zero stroke opacity'].filter(mode => width === 1440 || !mode.startsWith('visible'))) test(`SVG icon ${mode} at ${mode.startsWith('visible') ? 'both widths' : width+'px'}`, async () => {
  const transparent = !mode.startsWith('visible')
  const image = structuredClone(original), id = 'cas.navigation'
  for (const [key,value] of Object.entries({ 'appearance.frameless':true, 'placement.display':'icon', 'placement.phone':'keep',
    'design.parts':{icon:{base:{text_colour:mode==='transparent stroke'?'#00000000':'#ffffff'}}} })) setFixed(image.capsules[id],key,value)
  const injected = mode.endsWith('fill') ? `fill:${transparent?'#00000000':'#ffffff'};stroke:none` : mode==='zero stroke opacity' ? 'stroke-opacity:0' : ''
  await writeFile(join(app,'src/style.css'),baseCSS+`\n[data-capsule-id="${id}"] [data-part="icon"] svg {${injected}}`)
  const file=join(directory,`svg-${width}-${mode.replaceAll(' ','-')}.json`);await writeFile(file,JSON.stringify(image))
  // Put each viewport first in a disposable CLI copy, so a refusal at one width cannot mask the other.
  const source=await readFile('screen-check.mjs','utf8'), command=join(app,'svg-screen-check.mjs')
  await writeFile(command,source.replace('[[1440, 900], [375, 812]]',width===375?'[[375, 812], [1440, 900]]':'[[1440, 900], [375, 812]]'))
  let result
  try {result={code:0,...await exec(process.execPath,[command,file],{cwd:app,windowsHide:true,timeout:SCREEN_PROCESS_TIMEOUT,maxBuffer:4*1024*1024})}}
  catch(error){result={code:error.code,stdout:error.stdout,stderr:error.stderr}}
  expect(result.code,result.stderr).toBe(transparent?1:0)
  if(transparent)expect(result.stderr).toContain(`${width}px: ${id}: not visible`)
  else for(const checkedWidth of [1440,375])expect(result.stdout).toContain(`${checkedWidth}px passed`)
})

// Ticket 2682: a bar floating over the bottom edge overlays the end of the main area without moving it, so on a page
// taller than the viewport (the Gallery) the capsules it covers can't be seen, and the screen check rightly refuses
// them. This fixture is about the elevated navigation on Home, so it leaves the Gallery page and its tabs out.
const withoutGallery=image=>{
 const gallery=id=>id==='cas.header.gallery'||id==='cas.navigation.gallery'||id==='cas.pages.showcase'||image.capsules[id]?.home?.capsule&&gallery(image.capsules[id].home.capsule)
 for(const id of Object.keys(image.capsules).filter(gallery)){delete image.capsules[id];delete image.programs?.[id]}
 return image
}
for(const fault of [false,true])test(`an elevated capsule under declared zero ${fault?'still refuses undeclared own transparency':'passes drawing and keyboard checks'}`,async()=>{
 const image=withoutGallery(structuredClone(original)),id='cas.navigation'
 for(const [key,value] of Object.entries({'placement.target':`${PAGE}/main`,'placement.order':99,'placement.phone':'keep','layout.on_top':true,'appearance.opacity':50}))setFixed(image.capsules[id],key,value)
 setFixed(image.capsules[PAGE],'appearance.opacity',0)
 image.text['en-GB'][image.capsules['cas.navigation.home'].text.title_key].text='Stacking content '.repeat(300)
 for(const [key,value] of Object.entries({'behaviour.show':'always','behaviour.push':'float','layout.thickness':96,'placement.phone':'keep','layout.layer':99}))setFixed(image.capsules['cas.bar.bottom'],key,value)
 await writeFile(join(app,'src/style.css'),baseCSS+(fault?`\n[data-capsule-id="${id}"]{opacity:0!important}`:''))
 const file=join(directory,`elevated-zero-${fault}.json`);await writeFile(file,JSON.stringify(image))
 let result
 try{result={code:0,...await exec(process.execPath,['screen-check.mjs',file],{cwd:app,windowsHide:true,timeout:SCREEN_PROCESS_TIMEOUT,maxBuffer:4*1024*1024})}}
 catch(error){result={code:error.code,stdout:error.stdout,stderr:error.stderr}}
 expect(result.code,result.stderr).toBe(fault?1:0)
 if(fault)expect(result.stderr).toContain(`${id}: not visible`)
 else for(const width of [1440,375])expect(result.stdout).toContain(`${width}px passed`)
})
