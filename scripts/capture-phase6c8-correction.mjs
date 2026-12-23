import { spawn } from 'node:child_process'
import { resolve, join } from 'node:path'
import { writeFileSync, mkdirSync, existsSync } from 'node:fs'

const PORT = 9343
const DIR = resolve('scripts/screenshots/phase6c8-correction')
if (!existsSync(DIR)) {
  mkdirSync(DIR, { recursive: true })
}

class Cdp {
  constructor(ws) {
    this.ws = ws
    this.nextId = 1
    this.pending = new Map()
    ws.addEventListener('message', (event) => {
      const message = JSON.parse(typeof event.data === 'string' ? event.data : String(event.data))
      if (!message.id || !this.pending.has(message.id)) return
      const { resolve: done, reject } = this.pending.get(message.id)
      this.pending.delete(message.id)
      if (message.error) reject(new Error(message.error.message))
      else done(message.result)
    })
  }
  static async connect(wsUrl) {
    const ws = new WebSocket(wsUrl)
    await new Promise((done, reject) => {
      ws.addEventListener('open', () => done(), { once: true })
      ws.addEventListener('error', () => reject(new Error('could not open the debug websocket')), { once: true })
    })
    const cdp = new Cdp(ws)
    await cdp.send('Page.enable')
    await cdp.send('Runtime.enable')
    return cdp
  }
  send(method, params = {}) {
    const id = this.nextId++
    return new Promise((done, reject) => {
      this.pending.set(id, { resolve: done, reject })
      this.ws.send(JSON.stringify({ id, method, params }))
    })
  }
  async evaluate(expression) {
    const res = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    return res.result.value
  }
}

async function run() {
  const electron = resolve('node_modules/electron/dist/electron.exe')
  const child = spawn(electron, ['.', '--remote-debugging-port=' + PORT, '--remote-allow-origins=*', '--user-data-dir=' + resolve('.electron-userdata-capture6c8')], { stdio: 'ignore' })
  
  await new Promise(r => setTimeout(r, 2000))
  
  let client
  try {
    const targetsRes = await fetch('http://127.0.0.1:' + PORT + '/json/list')
    const targets = await targetsRes.json()
    const page = targets.find(t => t.type === 'page' && t.url.includes('index.html'))
    if (!page) throw new Error('No page found')
    
    client = await Cdp.connect(page.webSocketDebuggerUrl)

    const id = await client.evaluate(`(() => { return window.devApi.createNote('Correction Note') })()`)
    await new Promise(r => setTimeout(r, 500))
    
    const sizes = [
      { name: 'min-180x140', w: 180, h: 140 },
      { name: 'normal-360x320', w: 360, h: 320 },
      { name: 'large-760x600', w: 760, h: 600 }
    ]
    
    for (const edge of ['straight', 'deckled', 'torn']) {
      for (const size of sizes) {
        await client.evaluate(`window.devApi.closeNote('${id}')`)
        await new Promise(r => setTimeout(r, 200))
        await client.evaluate(`window.devApi.openNote('${id}')`)
        await new Promise(r => setTimeout(r, 200))
        
        await client.send('Emulation.setDeviceMetricsOverride', { width: size.w, height: size.h, deviceScaleFactor: 3, mobile: false })
        
        await client.evaluate(`(async () => { const s = await window.noteApi.getState(); if (!s.attachment.attached) await window.noteApi.attachNote(true); await window.noteApi.setPaper({ material: "aged-parchment", edge: "${edge}", details: {} }) })()`)
        await new Promise(r => setTimeout(r, 500))
        
        const shot = await client.send('Page.captureScreenshot', { format: 'png' })
        writeFileSync(join(DIR, edge + '-' + size.name + '.png'), Buffer.from(shot.data, 'base64'))
      }
    }
    
    await client.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 320, deviceScaleFactor: 3, mobile: false })
    await client.evaluate(`(() => { const ed = document.querySelector(".ProseMirror"); if(ed) ed.innerHTML = "<p>Hear ye, hear ye.</p><p>Line 2</p><p>Line 3</p><p>Line 4</p><p>Line 5</p><p>Line 6</p><p>Line 7</p><p>Line 8</p><p>Line 9</p>" })()`)
    await new Promise(r => setTimeout(r, 200))
    let shot = await client.send('Page.captureScreenshot', { format: 'png' })
    writeFileSync(join(DIR, 'text-near-bottom.png'), Buffer.from(shot.data, 'base64'))
    
    await client.evaluate(`(() => { const ed = document.querySelector(".ProseMirror"); if(ed) ed.innerHTML = "<ul><li>First item in the list</li><li>Second item</li><li>Third item</li></ul><p>And a paragraph below.</p>" })()`)
    await new Promise(r => setTimeout(r, 200))
    shot = await client.send('Page.captureScreenshot', { format: 'png' })
    writeFileSync(join(DIR, 'paragraphs-and-list.png'), Buffer.from(shot.data, 'base64'))
    
    await client.send('Emulation.setDeviceMetricsOverride', { width: 180, height: 140, deviceScaleFactor: 3, mobile: false })
    shot = await client.send('Page.captureScreenshot', { format: 'png' })
    writeFileSync(join(DIR, 'toolbar-min-size.png'), Buffer.from(shot.data, 'base64'))
    
    await client.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 320, deviceScaleFactor: 3, mobile: false })
    await client.evaluate(`(() => { const btn = document.querySelector(".format-toolbar__paper-button"); if(btn) btn.click() })()`)
    await new Promise(r => setTimeout(r, 500))
    shot = await client.send('Page.captureScreenshot', { format: 'png' })
    writeFileSync(join(DIR, 'popover-open.png'), Buffer.from(shot.data, 'base64'))
    
    await client.evaluate(`window.devApi.deleteNote('${id}', true)`)
    console.log('done')
  } catch (e) {
    console.error(e)
  } finally {
    if (client) client.ws.close()
    child.kill()
    require('node:child_process').execSync('taskkill /T /F /PID ' + child.pid)
  }
}
run()