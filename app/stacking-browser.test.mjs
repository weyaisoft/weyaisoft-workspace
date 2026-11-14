// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0023 REQ-0029 REQ-0030 REQ-0032 REQ-0034 REQ-0036 ARC-0012 IMP-0012 IMP-0017 TST-0016
// @vitest-environment node
// trace: ARC-0015 TST-0014
import { afterAll, beforeAll, expect, test } from 'vitest'
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build, preview } from 'vite'
import { chromium } from 'playwright-core'
import { setFixed } from './src/fixtures/compiled'
import { tempFolder } from './test-temp.mjs'
import unlocked from './src/fixtures/cas-unlocked'
// Issue #659: CAS's navigation bar is the shell's side bar (cas.navigation is now a group, which can't be put on top).
const PAGE = 'cas.pages.home', PANEL = 'cas.sidebar', BAR = 'cas.bar.bottom'
let browser, server, origin, cas, stackingModule
// Ticket 2246: the runner renders in DejaVu Sans, so these runs force that face. The face is loaded from the
// committed test-fonts/DejaVuSans.ttf bytes into the page's own font set, not from the host's fonts: the Ubuntu
// runner, a seat's container (whose Chromium has its own font set) and Windows (no fontconfig, no DejaVu installed)
// all get the same face. The app's entry script waits for it, so the first frame already uses DejaVu and a font swap
// cannot masquerade as the layout shift under test.
const fontsDir = join(dirname(fileURLToPath(import.meta.url)), 'test-fonts')
let fontData
const outDir = tempFolder('stacking')
beforeAll(async () => {
  // Issue #659: CAS's shell hides the header, bottom and right bars and the floating note, and locks the layout; this test uses
  // them as its fixture world, so it reads the copy that draws them again and unlocks it (src/fixtures/cas-unlocked.ts).
  cas = structuredClone(unlocked)
  // The unlocked copy shows the shell's "Editing the layout" bar at the foot of the screen, over the bottom bar these
  // tests overlap; it isn't what they test, so it is hidden here.
  setFixed(cas.capsules['cas.shell.editing'], 'placement.shown', false)
  fontData = (await readFile(join(fontsDir,'DejaVuSans.ttf'))).toString('base64')
  const result = await build({ configLoader:'runner', logLevel:'silent', build:{ outDir, emptyOutDir:true,
    rollupOptions:{input:{main:'index.html',stacking:'src/stacking.tsx'},preserveEntrySignatures:'strict'} } })
  stackingModule = result.output.find(chunk => chunk.type === 'chunk' && chunk.name === 'stacking' && chunk.isEntry).fileName
  server = await preview({ configLoader:'runner', logLevel:'silent', build:{outDir}, preview:{host:'127.0.0.1',port:0} })
  origin = `http://127.0.0.1:${server.httpServer.address().port}`
  browser = await chromium.launch({headless:true,
  ...(process.platform==='win32'||process.env.CAPSULEER_CHROME==='1'?{channel:'chrome'}:{})})
},120000)
afterAll(async()=>{await browser?.close();if(server)await new Promise(r=>server.httpServer.close(r))},60000)
function fixture(kind) {
  const image=structuredClone(cas)
  for(const [k,v] of Object.entries({'placement.target':`${PAGE}/main`,'placement.order':99,'placement.phone':'keep','layout.on_top':true}))setFixed(image.capsules[PANEL],k,v)
  image.text['en-GB'][image.capsules['cas.navigation.home'].text.title_key].text='Stacking content '.repeat(300)
  for(const [k,v] of Object.entries({'behaviour.show':'always','behaviour.push':'float','layout.thickness':96,'placement.phone':'keep','layout.layer':99}))setFixed(image.capsules[BAR],k,v)
  if(['setting','layer','zero','nested'].includes(kind))setFixed(image.capsules[PAGE],'appearance.opacity',kind==='zero'?0:50)
  else setFixed(image.capsules[PAGE],'design.parts',{page:{base:{opacity:50,...(kind==='animation'?{animation:'pulse'}:{})}}})
  if(kind==='nested')setFixed(image.capsules['cas.app'],'appearance.opacity',50)
  if(kind==='layer'){setFixed(image.capsules[PANEL],'layout.on_top',false);setFixed(image.capsules[PANEL],'layout.layer',2);setFixed(image.capsules[BAR],'layout.layer',1)}
  setFixed(image.capsules[PANEL],'design.parts',{bar:{base:{background:'#ff0000'}}})
  setFixed(image.capsules[BAR],'design.parts',{bar:{base:{background:'#0000ff'}}})
  setFixed(image.capsules[PANEL],'appearance.opacity',50)
  return image
}
// Resolves only when the browser has the font; rejects (NetworkError) when it lacks it. This is the gate's negative
// half: it must refuse a family the browser does not have.
function installed(page, family) {
 return page.evaluate(family=>new FontFace('ticket2246-font-check',`local("${family}")`).load().then(()=>true),family)
}
// The gate's positive half: the committed face really parses and loads from its bytes in this browser.
function loadDejaVu(page) {
 return page.evaluate(async b64=>{const face=new FontFace('DejaVu Sans',Uint8Array.from(atob(b64),c=>c.charCodeAt(0)));await face.load();return face.status},fontData)
}
// Adds the committed face to the page before the first render and forces the family. window.ticket2246Font resolves
// when the face is loaded, so the run below can hold the app's entry script until the first frame can use it.
function useDejaVu(page) {
 return page.addInitScript(b64=>{
  const face=new FontFace('DejaVu Sans',Uint8Array.from(atob(b64),c=>c.charCodeAt(0)))
  document.fonts.add(face)
  window.ticket2246Font=face.load().then(()=>face.status)
  const style=document.createElement('style')
  style.textContent='* { font-family: "DejaVu Sans" !important; }'
  // An init script runs before the document has a head, so attach the style at the first mutation that gives it one.
  const attach=()=>{const root=document.head??document.documentElement;if(!root)return false;root.append(style);return true}
  if(!attach()){const observer=new MutationObserver(()=>{if(attach())observer.disconnect()});observer.observe(document,{childList:true,subtree:true})}
 },fontData)
}
async function winner(page, peer = BAR) {
 return page.evaluate(async ({PANEL,BAR})=>{
  const a=document.querySelector(`[data-capsule-id="${PANEL}"]`),b=document.querySelector(`[data-capsule-id="${BAR}"]`)
  const x=a.getBoundingClientRect(),y=b.getBoundingClientRect(),left=Math.max(x.left,y.left),right=Math.min(x.right,y.right),top=Math.max(x.top,y.top),bottom=Math.min(x.bottom,y.bottom)
  if(right-left<10||bottom-top<10)throw Error('fixture needs overlap')
  const yDocument=scrollY+(top+bottom)/2;scrollTo(0,yDocument-innerHeight/2)
  // Scroll snapshots for CSS anchors and keepStacking's top-layer ordering are taken during rendering. Wait for
  // every open top-layer surface to follow its anchor before hit-testing, rather than for a fixed delay.
  await new Promise(resolve=>{
   const check=()=>{
    const aligned=[...document.querySelectorAll('[data-stack-surface]')].filter(surface=>surface.matches(':popover-open'))
     .every(surface=>{const anchor=surface.parentElement;if(!anchor)return true
      const a=anchor.getBoundingClientRect(),b=surface.getBoundingClientRect()
      return Math.abs(a.left-b.left)<1&&Math.abs(a.top-b.top)<1})
    if(aligned)resolve();else requestAnimationFrame(check)
   }
   requestAnimationFrame(check)
  })
  const hit=document.elementFromPoint((left+right)/2,yDocument-scrollY)
  return a.contains(hit)?PANEL:b.contains(hit)?BAR:hit?.closest('[data-capsule-id]')?.dataset.capsuleId
 },{PANEL,BAR:peer})
}
async function overlapPixel(page) {
  await winner(page)
  const point = await page.evaluate(({PANEL,BAR}) => {
    const a = document.querySelector(`[data-capsule-id="${PANEL}"]`).getBoundingClientRect()
    const b = document.querySelector(`[data-capsule-id="${BAR}"]`).getBoundingClientRect()
    const left = Math.max(0,a.left,b.left), right = Math.min(innerWidth,a.right,b.right)
    const top = Math.max(0,a.top,b.top), bottom = Math.min(innerHeight,a.bottom,b.bottom)
    if(right-left<10||bottom-top<10)throw Error('fixture needs visible overlap')
    return {x:Math.ceil(left)+4,y:Math.ceil(top)+8}
  },{PANEL,BAR})
  // A viewport screenshot needs a point in the visible intersection, rather than the off-screen top of a tall box.
  const shot = await page.screenshot({clip:{...point,width:1,height:1}})
  return page.evaluate(async encoded=>{const img=new Image();img.src='data:image/png;base64,'+encoded;await img.decode();const canvas=document.createElement('canvas');canvas.width=canvas.height=1;const ctx=canvas.getContext('2d');ctx.drawImage(img,0,0);return [...ctx.getImageData(0,0,1,1).data]},shot.toString('base64'))
}
for(const width of [1440,375])for(const kind of ['setting','design','animation','layer','zero','nested'])test(`${kind} ancestor opacity preserves priority, composition and input at ${width}px`,async()=>{
 const image=fixture(kind),page=await browser.newPage({viewport:{width,height:900}}),errors=[]
 page.on('pageerror',e=>errors.push(e.message))
 try {
  await page.route(`${origin}/fixture.json`,r=>r.fulfill({json:image}))
  await page.goto(`${origin}/?image=/fixture.json`);await page.waitForFunction(()=>!!window.capsuleBoxes)
  const panel=page.locator(`[data-capsule-id="${PANEL}"]`)
  if(kind==='animation')await page.locator(`[data-capsule-id="${PAGE}"]`).evaluate(e=>{const a=e.getAnimations()[0];a.pause();a.currentTime=800})
  await expect.poll(()=>winner(page)).toBe(PANEL)
  // Top-layer painting stops at its surface; DOM ancestors above it still supply the inherited factor once.
  const opacity=()=>panel.evaluate(e=>{let value=1;for(let p=e;p;p=p.parentElement){value*=Number(getComputedStyle(p).opacity);if(p.matches(':popover-open'))break}return value})
  await expect.poll(opacity).toBeCloseTo(kind==='zero'?0:kind==='nested'?0.125:kind==='animation'?0.3:0.25)
  const box=await panel.boundingBox();expect(box.width).toBeGreaterThan(0);expect(box.height).toBeGreaterThan(0)
  if(kind==='setting') {
    // 50% own opacity times 50% parent, painted over the blue bar. Rasterisers round the composite differently (GitHub's
    // Linux runner paints 63,0,192), so each channel may sit one step off; a wrong composite is off by far more.
    const want=[64,0,191,255]
    await expect.poll(()=>overlapPixel(page).then(p=>p.map((v,i)=>Math.abs(v-want[i])<=1?want[i]:v))).toEqual(want)
  }
  await panel.focus();await page.keyboard.press('Shift+F10');expect(await page.getByRole('menu').isVisible()).toBe(true)
  // Menus must paint above an elevated capsule, and Escape returns focus to it.
  expect(await page.getByRole('menu').evaluate(e=>{const r=e.getBoundingClientRect();return e.contains(document.elementFromPoint(r.left+8,r.top+8))})).toBe(true)
  await page.keyboard.press('Escape');expect(await panel.evaluate(e=>document.activeElement===e)).toBe(true)
  expect(errors).toEqual([])
  await page.screenshot({path:join(outDir, `stacking-${kind}-${width}.png`)})
 } finally {await page.close()}
})

// Round 4 (task 1764 finding 1): a lifted capsule keeps its ancestor's filter. The page shimmers (a brightness filter,
// 1.3 at the keyframe's middle, 800 ms); the opaque #800000 navigation, lifted above the bar, paints 128 * 1.3 = 166.
for (const width of [1440, 375]) test(`ancestor shimmer filter still brightens an elevated capsule at ${width}px`, async () => {
  const image = fixture('design'), page = await browser.newPage({ viewport: { width, height: 900 } }), errors = []
  setFixed(image.capsules[PAGE], 'design.parts', { page: { base: { animation: 'shimmer' } } })
  setFixed(image.capsules[PANEL], 'design.parts', { bar: { base: { background: '#800000' } } })
  setFixed(image.capsules[PANEL], 'appearance.opacity', 100)
  page.on('pageerror', e => errors.push(e.message))
  try {
    await page.route(`${origin}/fixture.json`, r => r.fulfill({ json: image }))
    await page.goto(`${origin}/?image=/fixture.json`); await page.waitForFunction(() => !!window.capsuleBoxes)
    await page.locator(`[data-capsule-id="${PAGE}"]`).evaluate(e => { const a = e.getAnimations()[0]; a.pause(); a.currentTime = 800 })
    expect(await page.locator(`[data-capsule-id="${PAGE}"]`).evaluate(e => getComputedStyle(e).filter)).toBe('brightness(1.3)')
    const panel = page.locator(`[data-capsule-id="${PANEL}"]`)
    await expect.poll(() => winner(page)).toBe(PANEL)
    expect(await panel.evaluate(e => !!e.closest('[data-stack-surface]')?.matches(':popover-open'))).toBe(true)
    await expect.poll(()=>overlapPixel(page)).toEqual([166, 0, 0, 255])
    await panel.focus(); expect(await panel.evaluate(e => document.activeElement === e)).toBe(true)
    expect(errors).toEqual([])
    await page.screenshot({ path: join(outDir, `stacking-shimmer-${width}.png`) })
  } finally { await page.close() }
})

// Exercise the production helper with both orders: an opaque ancestor is the control for the existing tie order.
// Wrappers match StackSurface; the peer can also need elevation when the translucent branch comes first.
for (const width of [1440,375]) for (const priority of ['on_top','layer']) for (const childLast of [false,true])
test(`equal ${priority} priorities retain ${childLast ? 'later' : 'earlier'} descendant order through opacity at ${width}px`, async () => {
  const page = await browser.newPage({viewport:{width,height:900}})
  try {
    await page.goto(origin)
    const result = await page.evaluate(async ({module,priority,childLast}) => {
      const {keepStacking} = await new Function('url','return import(url)')(module)
      const peer = '<span data-stack-anchor="peer"><span data-stack-surface><section id="peer" data-capsule-id="peer" tabindex="0"></section></span></span>'
      const branch = '<section id="parent" data-capsule-id="parent"><span data-stack-anchor="child"><span data-stack-surface><section id="child" data-capsule-id="child" tabindex="0"></section></span></span></section>'
      document.body.innerHTML = `<style>
        body{margin:0} #root{position:relative;width:300px;height:200px}
        [data-stack-anchor],[data-stack-surface]{display:contents}
        #parent{position:absolute;inset:0 auto auto 0;width:180px;height:150px}
        #peer,#child{width:180px;height:150px;z-index:${priority === 'on_top' ? 101 : 2}}
        #peer{position:absolute;inset:0 auto auto 0;background:blue}
        #child{position:relative;background:red;opacity:.5}
      </style><main id="root" data-capsule-id="root">${childLast ? peer+branch : branch+peer}</main>`
      const fixed = value => ({policy:'fixed',layers:{own:{value}}})
      const settings = {'layout.on_top':fixed(priority === 'on_top'),'layout.layer':fixed(priority === 'on_top' ? 1 : 2)}
      const image = {capsules:{root:{settings:{}},parent:{settings:{'appearance.opacity':fixed(50)}},
        peer:{settings},child:{settings:{...settings,'appearance.opacity':fixed(50)}}}}
      const root = document.querySelector('#root'), child = document.querySelector('#child')
      const elements = new Map([...root.querySelectorAll('[data-capsule-id]')].map(e => [e.dataset.capsuleId,e]))
      const winner = () => document.elementFromPoint(80,80)?.dataset.capsuleId
      const opaque = winner()
      document.querySelector('#parent').style.opacity = '.5'
      child.focus()
      window.stopTieStacking = keepStacking(image,root,elements)
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      let opacity = 1
      for (let p=child;p;p=p.parentElement) {
        opacity *= Number(getComputedStyle(p).opacity)
        if (p.matches(':popover-open')) break
      }
      return {opaque,translucent:winner(),opacity,focused:document.activeElement === child}
    }, {module:`${origin}/${stackingModule}`,priority,childLast})
    expect(result.opaque).toBe(childLast ? 'child' : 'peer')
    expect(result.translucent).toBe(result.opaque)
    expect(result.opacity).toBeCloseTo(.25)
    expect(result.focused).toBe(true)
    await page.screenshot({path:join(outDir, `stacking-tie-${priority}-${childLast}-${width}.png`)})
    await page.evaluate(() => window.stopTieStacking())
  } finally {await page.close()}
})

// The DejaVu runs below are only evidence if their gate refuses a family the browser does not have.
test('[2246] the DejaVu Sans gate refuses a family this browser lacks',async()=>{
 const page=await browser.newPage()
 try{
  await expect(installed(page,'Ticket 2246 No Such Family')).rejects.toThrow()
  await expect(loadDejaVu(page)).resolves.toBe('loaded')
 }finally{await page.close()}
})
// Ticket 2246: keep every original assertion and repeat the reported layer-99/1440 scenario on fresh pages.
// Priority before/after resize, anchor geometry within 1 px, exact focus and removal all remain independent oracles;
// a recurrence must fail its original assertion, rather than being hidden by a longer wait or a weaker comparison.
for(const {width,peerLayer,run} of [
 ...[1440,375].flatMap(width=>[1,99].map(peerLayer=>({width,peerLayer}))),
 ...Array.from({length:20},(_,index)=>({width:1440,peerLayer:99,run:index+1})),
 {width:1440,peerLayer:99,run:'deferred'},
])test(`peer layer ${peerLayer}, resize and removal retain priority and geometry at ${width}px${run==='deferred'?' [2246 deferred scheduler]':run?` [2246 DejaVu CPU x6 run ${run}/20]`:''}`,async()=>{
 const image=fixture('setting'),higher='cas.header',page=await browser.newPage({viewport:{width,height:900}})
 for(const [key,value] of Object.entries({'layout.edge':'bottom','layout.edge_order':2,'behaviour.push':'float','layout.thickness':96,'placement.phone':'keep','layout.on_top':true,'layout.layer':peerLayer}))setFixed(image.capsules[higher],key,value)
 setFixed(image.capsules[BAR],'layout.edge_order',1)
 try{
  if(run){
   await useDejaVu(page)
   const cpu=await page.context().newCDPSession(page)
   await cpu.send('Emulation.setCPUThrottlingRate',{rate:6})
   if(run==='deferred')await page.addInitScript(()=>{
    // Delay scheduler task delivery, without changing capsule values, focus or geometry measurements.
    const Native=window.MessageChannel,descriptor=Object.getOwnPropertyDescriptor(MessagePort.prototype,'onmessage')
    window.MessageChannel=class extends Native{
     constructor(){
      super()
      const port=this.port1
      Object.defineProperty(port,'onmessage',{
       get(){return descriptor.get.call(port)},
       set(callback){descriptor.set.call(port,typeof callback!=='function'?callback:event=>requestAnimationFrame(()=>requestAnimationFrame(()=>callback.call(port,event))))},
      })
     }
    }
   })
  }
  await page.route(`${origin}/fixture.json`,r=>r.fulfill({json:image}))
  // Runner-like runs hold the app's entry script until the committed face has loaded, so the first frame renders in
  // DejaVu rather than swapping into it after geometry was published.
  if(run)await page.route('**/*.js',async route=>{await page.evaluate(()=>window.ticket2246Font??document.fonts.ready);await route.continue()})
  await page.goto(`${origin}/?image=/fixture.json`);await page.waitForFunction(()=>!!window.capsuleBoxes)
  await expect.poll(()=>winner(page)).toBe(PANEL)
  const panel=page.locator(`[data-capsule-id="${PANEL}"]`)
  // The higher peer can overlap the panel below the viewport after winner(page) scrolls the other bar into view.
  await page.evaluate(()=>scrollTo(0,0)) // Exercise that off-screen case rather than relying on the previous scroll.
  await expect.poll(()=>winner(page,higher)).toBe(higher)
  await panel.focus();await page.setViewportSize({width:width===375?1440:375,height:900})
  await expect.poll(()=>winner(page)).toBe(PANEL)
  const geometry=()=>panel.evaluate(e=>{const a=e.closest('[data-stack-anchor]').getBoundingClientRect(),b=e.getBoundingClientRect();return [Math.abs(a.left-b.left),Math.abs(a.top-b.top),Math.abs(a.width-b.width),Math.abs(a.height-b.height)]})
  await expect.poll(async()=>(await geometry()).every(distance=>distance<1)).toBe(true)
  expect(await panel.evaluate(e=>e===document.activeElement)).toBe(true)
  if(run)expect(await panel.evaluate(e=>getComputedStyle(e).fontFamily)).toContain('DejaVu Sans')
  // Switching page unmounts an elevated descendant without leaving a popover or an error behind.
  await page.locator('[data-capsule-id="cas.header.settings"]').evaluate(e=>e.dispatchEvent(new MouseEvent('click',{bubbles:true})))
  await expect.poll(()=>panel.count()).toBe(0)
  expect(await page.locator('[data-stack-anchor="cas.navigation"]').count()).toBe(0)
  expect(await page.locator('[role="alert"]').count()).toBe(0)
 }finally{await page.close()}
})
