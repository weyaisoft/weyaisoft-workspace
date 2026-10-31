// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0023 REQ-0029 REQ-0030 REQ-0032 REQ-0034 REQ-0036 ARC-0012 IMP-0012 IMP-0017 TST-0016
// @vitest-environment node
import { afterAll, beforeAll, expect, test } from 'vitest'
import { readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { build, preview } from 'vite'
import { chromium } from 'playwright-core'
import { setFixed } from './src/fixtures/compiled'
const PAGE = 'cas.pages.home', PANEL = 'cas.navigation', BAR = 'cas.bar.bottom'
let browser, server, origin, cas
beforeAll(async () => {
  cas = JSON.parse(await readFile('cas-image.json','utf8'))
  const outDir = join(tmpdir(), `capsuleer-stacking-${process.pid}`)
  await build({ configLoader:'runner', logLevel:'silent', build:{ outDir, emptyOutDir:true } })
  server = await preview({ configLoader:'runner', logLevel:'silent', build:{outDir}, preview:{host:'127.0.0.1',port:0} })
  origin = `http://127.0.0.1:${server.httpServer.address().port}`
  browser = await chromium.launch({headless:true,...(process.platform==='win32'?{channel:'chrome'}:{})})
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
async function winner(page) {
 return page.evaluate(({PANEL,BAR})=>{
  const a=document.querySelector(`[data-capsule-id="${PANEL}"]`),b=document.querySelector(`[data-capsule-id="${BAR}"]`)
  const x=a.getBoundingClientRect(),y=b.getBoundingClientRect(),left=Math.max(x.left,y.left),right=Math.min(x.right,y.right),top=Math.max(x.top,y.top),bottom=Math.min(x.bottom,y.bottom)
  if(right-left<10||bottom-top<10)throw Error('fixture needs overlap')
  const yDocument=scrollY+(top+bottom)/2;scrollTo(0,yDocument-innerHeight/2)
  const hit=document.elementFromPoint((left+right)/2,yDocument-scrollY)
  return a.contains(hit)?PANEL:b.contains(hit)?BAR:hit?.closest('[data-capsule-id]')?.dataset.capsuleId
 },{PANEL,BAR})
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
    const point=await panel.evaluate((e,barId)=>{const a=e.getBoundingClientRect(),b=document.querySelector(`[data-capsule-id="${barId}"]`).getBoundingClientRect();return {x:Math.ceil(Math.max(a.left,b.left))+4,y:Math.ceil(Math.max(a.top,b.top))+8}},BAR)
    const shot=await page.screenshot({clip:{...point,width:1,height:1}})
    const pixel=await page.evaluate(async encoded=>{const img=new Image();img.src='data:image/png;base64,'+encoded;await img.decode();const canvas=document.createElement('canvas');canvas.width=canvas.height=1;const ctx=canvas.getContext('2d');ctx.drawImage(img,0,0);return [...ctx.getImageData(0,0,1,1).data]},shot.toString('base64'))
    expect(pixel).toEqual([64,0,191,255]) // 50% own opacity times 50% parent, painted over the blue bar.
  }
  await panel.focus();await page.keyboard.press('Shift+F10');expect(await page.getByRole('menu').isVisible()).toBe(true)
  // Menus must paint above an elevated capsule, and Escape returns focus to it.
  expect(await page.getByRole('menu').evaluate(e=>{const r=e.getBoundingClientRect();return e.contains(document.elementFromPoint(r.left+8,r.top+8))})).toBe(true)
  await page.keyboard.press('Escape');expect(await panel.evaluate(e=>document.activeElement===e)).toBe(true)
  expect(errors).toEqual([])
  await page.screenshot({path:join(tmpdir(),`stacking-${kind}-${width}.png`)})
 } finally {await page.close()}
},60000)

for(const width of [1440,375])for(const peerLayer of [1,99])test(`peer layer ${peerLayer}, resize and removal retain priority and geometry at ${width}px`,async()=>{
 const image=fixture('setting'),higher='cas.header',page=await browser.newPage({viewport:{width,height:900}})
 for(const [key,value] of Object.entries({'layout.edge':'bottom','layout.edge_order':2,'behaviour.push':'float','layout.thickness':96,'placement.phone':'keep','layout.on_top':true,'layout.layer':peerLayer}))setFixed(image.capsules[higher],key,value)
 setFixed(image.capsules[BAR],'layout.edge_order',1)
 try{
  await page.route(`${origin}/fixture.json`,r=>r.fulfill({json:image}));await page.goto(`${origin}/?image=/fixture.json`);await page.waitForFunction(()=>!!window.capsuleBoxes)
  await expect.poll(()=>winner(page)).toBe(PANEL)
  const panel=page.locator(`[data-capsule-id="${PANEL}"]`),top=page.locator(`[data-capsule-id="${higher}"]`)
  await expect.poll(()=>top.evaluate((bar,panelId)=>{const panel=document.querySelector(`[data-capsule-id="${panelId}"]`),a=panel.getBoundingClientRect(),b=bar.getBoundingClientRect();const y=(Math.max(a.top,b.top)+Math.min(a.bottom,b.bottom))/2;return bar.contains(document.elementFromPoint((Math.max(a.left,b.left)+Math.min(a.right,b.right))/2,y))},PANEL)).toBe(true)
  await panel.focus();await page.setViewportSize({width:width===375?1440:375,height:900})
  await expect.poll(()=>winner(page)).toBe(PANEL)
  const geometry=()=>panel.evaluate(e=>{const a=e.closest('[data-stack-anchor]').getBoundingClientRect(),b=e.getBoundingClientRect();return [Math.abs(a.left-b.left),Math.abs(a.top-b.top),Math.abs(a.width-b.width),Math.abs(a.height-b.height)]})
  await expect.poll(async()=>(await geometry()).every(distance=>distance<1)).toBe(true)
  expect(await panel.evaluate(e=>e===document.activeElement)).toBe(true)
  // Switching page unmounts an elevated descendant without leaving a popover or an error behind.
  await page.locator('[data-capsule-id="cas.header.settings"]').evaluate(e=>e.dispatchEvent(new MouseEvent('click',{bubbles:true})))
  await expect.poll(()=>panel.count()).toBe(0)
  expect(await page.locator('[data-stack-anchor="cas.navigation"]').count()).toBe(0)
  expect(await page.locator('[role="alert"]').count()).toBe(0)
 }finally{await page.close()}
},60000)
