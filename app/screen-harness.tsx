// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 REQ-0023 REQ-0027 REQ-0036 ARC-0012 IMP-0013 TST-0011 TST-0020
import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { ImageView } from './src/App'
import { readImage, type AppImage } from './src/image'
import demo from './demo-image.json'

async function start() {
  const image = await readImage(structuredClone(demo))
  const root = image.capsules['climate.app']
  const sample = image.capsules['climate.guard.default']
  image.capsules = { 'climate.app': root }
  for (let i = 0; i < 50; i++) {
    const id = `fixture.value${i}`, key = `fixture.value${i}`
    const capsule = structuredClone(sample)
    capsule.declaration.id = id
    capsule.home = { capsule: 'climate.app', host: 'contents', revision: root.declaration.revision }
    capsule.text.title_key = key
    image.capsules[id] = capsule
    image.text['en-GB'][key] = { text: '0' }
  }
  function Fixture() {
    const [current, setCurrent] = useState<AppImage>(image)
    useEffect(() => {
      const timer = setInterval(() => setCurrent(previous => {
        const text = { ...previous.text['en-GB'] }
        for (let i = 0; i < 50; i++) text[`fixture.value${i}`] = { text: String(Number(text[`fixture.value${i}`].text) + 1) }
        return { ...previous, text: { ...previous.text, 'en-GB': text } }
      }), 100)
      return () => clearInterval(timer)
    }, [])
    return <ImageView image={current} />
  }
  createRoot(document.getElementById('root')!).render(<Fixture />)
}
void start()
