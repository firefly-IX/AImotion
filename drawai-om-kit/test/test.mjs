// Self-test for dsh-drawai-openmotion-kit: skills + tools + frame measure.
// Generates its own black/white PNG frames with ffmpeg so no fixture files are needed.
import assert from 'node:assert'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { apply } from '../lib/index.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const TMP = mkdtempSync(join(HERE, 'tmp-'))

function findFfmpeg() {
  const env = process.env.FFMPEG_PATH || process.env.OM_FFMPEG
  if (env && existsSync(env)) return env
  const home = process.env.OM_KIT_HOME || join(homedir(), '.dsh', 'openmotion-kit')
  try {
    const cfg = JSON.parse(readFileSync(join(home, 'ffmpeg.json'), 'utf8'))
    if (cfg.ffmpeg && existsSync(cfg.ffmpeg)) return cfg.ffmpeg
  } catch {}
  for (const c of [join(home, 'ffmpeg', 'bin', process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg')]) {
    if (existsSync(c)) return c
  }
  return 'ffmpeg'
}

const ffmpeg = findFfmpeg()
const mkCam = (name, color) => {
  const out = join(TMP, name)
  const r = spawnSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `color=c=${color}:s=640x360:d=1`, '-frames:v', '1', out], { encoding: 'utf8' })
  if (r.error) throw new Error('ffmpeg not runnable: ' + r.error.message)
  if (r.status !== 0) throw new Error('ffmpeg failed: ' + String(r.stderr || '').slice(-300))
  return out
}

let failed = false
try {
  const black = mkCam('black.png', 'black')
  const white = mkCam('white.png', 'white')

  const reg = { skills: [], tools: [] }
  const ctx = {
    get(name) {
      if (name === 'skills') return { register: (s) => { reg.skills.push(s); return () => {} } }
      if (name === 'tools') return { register: (t) => { reg.tools.push(t); return () => {} } }
      return undefined
    },
    effect(fn) { fn() },
    tools: { register: (t) => { reg.tools.push(t); return () => {} } }
  }
  apply(ctx)

  assert.equal(reg.skills.length, 5, 'skills count')
  assert.ok(reg.skills.some((s) => s.name === 'drawai-om-workflow'), 'workflow skill missing')
  assert.ok(reg.skills.every((s) => typeof s.content === 'string' && s.content.length > 100), 'skill content')
  assert.equal(reg.tools.length, 2, 'tools count')
  const measure = reg.tools.find((t) => t.name === 'om_frame_measure')
  const grab = reg.tools.find((t) => t.name === 'om_web_grab')
  assert.ok(measure, 'om_frame_measure missing')
  assert.ok(grab, 'om_web_grab missing')

  const r1 = await measure.execute({ ref: black, remix: black, refTime: 0, remixTime: 0 })
  assert.ok(r1 && r1.size && r1.size[0] > 0 && r1.size[1] > 0, 'measure size')
  assert.equal(r1.delta.mean_luma, 0, 'identical frames luma delta')
  assert.equal(typeof r1.ref.whole.mean_luma, 'number', 'ref luma')
  assert.ok(r1.ref.whole.detail >= 0 && r1.ref.whole.accent >= 0, 'ref detail/accent')

  const r2 = await measure.execute({ ref: black, remix: white, refTime: 0, remixTime: 0, region: '0,0,640,360' })
  assert.ok(r2.remix.region, 'region echo missing')
  assert.ok(r2.remix.region.background_luma > 200, 'white region background luma')
  assert.equal(r2.remix.region.content_pixels, 0, 'uniform white region has no content pixels')
  assert.ok(r2.ref.region.background_luma < 50, 'black region background luma')
  assert.ok(r2.delta.mean_luma > 0, 'black vs white luma delta')

  const bad = await grab.execute({ url: 'ftp://example.com/file.txt' })
  assert.equal(bad.ok, false, 'non-http url must be rejected')
  assert.ok(String(bad.error || '').includes('http'), 'url error message')
  console.log('TEST-OK', JSON.stringify({ skills: reg.skills.map((s) => s.name), tools: reg.tools.map((t) => t.name) }))
} catch (err) {
  failed = true
  console.error('TEST-FAILED', err && err.stack ? err.stack : err)
} finally {
  try { rmSync(TMP, { recursive: true, force: true }) } catch {}
}
if (failed) process.exit(1)
