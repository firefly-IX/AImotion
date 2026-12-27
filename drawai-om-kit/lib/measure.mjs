// om_frame_measure core: compare a reference frame and a remix frame numerically.
// Ported/adapted from OpenMotion's measure_frame.mjs (openmotion-recreate skill, Apache-2.0).
// Runs ffmpeg/ffprobe with output redirected to files (no pipes) so it works in confined sandboxes.
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, openSync, closeSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join as pjoin } from 'node:path'

function pickBin(name) {
  const envKeys = name === 'ffmpeg'
    ? ['FFMPEG_PATH', 'FFMPEG_BIN', 'FFMPEG_EXE']
    : ['FFPROBE_PATH', 'FFPROBE_BIN', 'FFPROBE_EXE']
  for (const k of envKeys) if (process.env[k]) return process.env[k]
  const omHome = process.env.OM_KIT_HOME || pjoin(homedir(), '.dsh', 'openmotion-kit')
  try {
    const cfg = JSON.parse(readFileSync(pjoin(omHome, 'ffmpeg.json'), 'utf8'))
    if (cfg && cfg[name]) return cfg[name]
  } catch {}
  const exe = process.platform === 'win32' ? name + '.exe' : name
  const candidates = [pjoin(omHome, 'ffmpeg', 'bin', exe)]
  // local fallback path removed
  for (const c of candidates) if (existsSync(c)) return c
  return name
}
const FFMPEG = pickBin('ffmpeg')
const FFPROBE = pickBin('ffprobe')

// DSH may run tool code under a restricted temp policy: os.tmpdir() can be
// unwritable even when mkdtemp succeeds. Try writable bases in order and fall
// back through them until ffmpeg/ffprobe can actually write their output.
function tempBases() {
  const list = []
  if (process.env.OM_KIT_TMP) list.push(process.env.OM_KIT_TMP)
  if (process.env.DSH_WORKSPACE) list.push(pjoin(process.env.DSH_WORKSPACE, 'tools', 'tmp'))
  list.push(pjoin(process.cwd(), 'tools', 'tmp'))
  list.push(pjoin(process.cwd(), '.om-kit-tmp'))
  // local temp fallback path removed
  list.push(tmpdir())
  return [...new Set(list.filter(Boolean))]
}
function withTemp(prefix, fn) {
  let lastErr
  for (const base of tempBases()) {
    let dir
    try { dir = mkdtempSync(pjoin(base, prefix)) } catch (e) { lastErr = e; continue }
    try {
      const out = fn(dir)
      try { rmSync(dir, { recursive: true, force: true }) } catch {}
      return out
    } catch (e) {
      lastErr = e
      try { rmSync(dir, { recursive: true, force: true }) } catch {}
    }
  }
  throw lastErr || new Error('om_frame_measure: no writable temp directory')
}

function runToFile(cmd, args, outFile) {
  const errFile = outFile + '.err'
  const ofd = openSync(outFile, 'w')
  const efd = openSync(errFile, 'w')
  let r
  try {
    r = spawnSync(cmd, args, { stdio: ['ignore', ofd, efd] })
  } finally { closeSync(ofd); closeSync(efd) }
  if (r.error?.code === 'ENOENT') throw new Error(cmd + ' not found: set FFMPEG_PATH/FFPROBE_PATH or install ffmpeg')
  if (r.error) throw new Error(cmd + ': ' + r.error.message)
  if (r.status !== 0) throw new Error(cmd + ' failed: ' + readFileSync(errFile, 'utf8').trim().slice(0, 400))
  const data = readFileSync(outFile)
  try { rmSync(outFile); rmSync(errFile) } catch {}
  return data
}
function runOutput(cmd, args, outFile) {
  const errFile = outFile + '.err'
  const efd = openSync(errFile, 'w')
  let r
  try { r = spawnSync(cmd, args, { stdio: ['ignore', 'ignore', efd] }) } finally { closeSync(efd) }
  if (r.error?.code === 'ENOENT') throw new Error(cmd + ' not found: set FFMPEG_PATH/FFPROBE_PATH or install ffmpeg')
  if (r.error) throw new Error(cmd + ': ' + r.error.message)
  if (r.status !== 0) throw new Error(cmd + ' failed: ' + readFileSync(errFile, 'utf8').trim().slice(0, 400))
  const data = readFileSync(outFile)
  try { rmSync(outFile); rmSync(errFile) } catch {}
  return data
}
function probeSize(file) {
  return withTemp('om-measure-', (dir) => {
    const out = pjoin(dir, 'probe.txt')
    const buf = runToFile(FFPROBE, ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', file], out)
    const line = buf.toString().trim().split(/\r?\n/)[0]
    const [w, h] = line.split(',').map(Number)
    if (!w || !h) throw new Error('cannot read video size: ' + file)
    return [w, h]
  })
}
function rgbFrame(file, sel, w, h) {
  return withTemp('om-frame-', (dir) => {
    const out = pjoin(dir, 'frame.rgb')
    const indexed = sel.frame !== undefined
    const seek = indexed || sel.time === 0 ? [] : ['-ss', String(sel.time)]
    const select = indexed ? `select=eq(n\\,${sel.frame}),` : ''
    const base = ['-v', 'error', ...seek, '-i', file, '-frames:v', '1',
      '-vf', `${select}scale=${w}:${h}:flags=area,format=rgb24`]
    const modes = indexed ? [['-fps_mode', 'passthrough'], ['-vsync', '0'], []] : [[]]
    let raw, lastErr
    for (const mode of modes) {
      try { raw = runOutput(FFMPEG, [...base, ...mode, '-f', 'rawvideo', out], out); lastErr = null; break }
      catch (e) {
        lastErr = e
        const msg = String(e && e.message || e)
        if (!indexed || !/fps_mode|vsync|Unrecognized option|not recognized|Invalid option/i.test(msg)) throw e
      }
    }
    if (lastErr) throw lastErr
    const n = w * h
    if (raw.length < n * 3) throw new Error(`could not decode frame ${indexed ? '#' + sel.frame : sel.time + 's'} from ${file}`)
    const gray = new Uint8Array(n)
    let chroma = 0
    for (let i = 0; i < n; i++) {
      const r = raw[i * 3], g = raw[i * 3 + 1], b = raw[i * 3 + 2]
      gray[i] = (77 * r + 150 * g + 29 * b) >> 8
      if (Math.max(r, g, b) - Math.min(r, g, b) > 60) chroma++
    }
    return { gray, chroma }
  })
}
const round = (v, d) => Number(v.toFixed(d))
function wholeFrame({ gray, chroma }, w, h) {
  let edges = 0, sum = 0
  for (let i = 0; i < gray.length; i++) sum += gray[i]
  for (let y = 0; y < h - 1; y++) {
    for (let x = 0; x < w - 1; x++) {
      const i = y * w + x, v = gray[i]
      if (Math.abs(v - gray[i + 1]) > 24 || Math.abs(v - gray[i + w]) > 24) edges++
    }
  }
  const n = w * h
  return { mean_luma: round(sum / n, 1), detail: round(edges / n, 4), accent: round(chroma / n, 4) }
}
function parseRegion(text, w, h) {
  const parts = String(text).split(',').map(Number)
  if (parts.length !== 4 || !parts.every(Number.isInteger)) throw new Error('region must be x,y,w,h integers, got "' + text + '"')
  const [x, y, rw, rh] = parts
  if (x < 0 || y < 0 || rw <= 0 || rh <= 0 || x + rw > w || y + rh > h) throw new Error(`region ${text} is outside ${w}x${h}`)
  return { x, y, w: rw, h: rh }
}
function regionMetrics(gray, w, h, region, threshold) {
  const hist = new Uint32Array(256)
  for (let y = region.y; y < region.y + region.h; y++) for (let x = region.x; x < region.x + region.w; x++) hist[gray[y * w + x]]++
  let bg = 0, best = -1
  for (let i = 0; i < 256; i++) if (hist[i] > best) { best = hist[i]; bg = i }
  let minX = Infinity, minY = Infinity, maxX = -1, maxY = -1, count = 0
  for (let y = region.y; y < region.y + region.h; y++) {
    for (let x = region.x; x < region.x + region.w; x++) {
      if (Math.abs(gray[y * w + x] - bg) > threshold) {
        count++
        if (x < minX) minX = x
        if (x > maxX) maxX = x
        if (y < minY) minY = y
        if (y > maxY) maxY = y
      }
    }
  }
  const bbox = count ? { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 } : null
  const touchesRegionEdge = !!bbox && (bbox.x <= region.x || bbox.y <= region.y || bbox.x + bbox.w >= region.x + region.w || bbox.y + bbox.h >= region.y + region.h)
  const touchesFrameEdge = !!bbox && (bbox.x <= 0 || bbox.y <= 0 || bbox.x + bbox.w >= w || bbox.y + bbox.h >= h)
  return { background_luma: bg, content_pixels: count, content_ratio: round(count / (region.w * region.h), 4), content_bbox: bbox, touches_region_edge: touchesRegionEdge, touches_frame_edge: touchesFrameEdge }
}
function selectionOf(time, frame, label) {
  if (time !== undefined && time !== null && frame !== undefined && frame !== null) throw new Error('specify only one of ' + label + 'Time / ' + label + 'Frame')
  if (frame !== undefined && frame !== null) {
    const n = Number(frame)
    if (!Number.isSafeInteger(n) || n < 0) throw new Error(label + 'Frame must be a nonnegative integer')
    return { frame: n }
  }
  if (time !== undefined && time !== null) {
    const t = Number(time)
    if (!Number.isFinite(t) || t < 0) throw new Error(label + 'Time must be a finite nonnegative number')
    return { time: t }
  }
  return { time: 0 }
}
function parseSize(text) {
  const m = /^(\d+)x(\d+)$/.exec(String(text || ''))
  if (!m) throw new Error('size must be WxH, got "' + text + '"')
  return [Number(m[1]), Number(m[2])]
}
export function measureFrames(args) {
  args = args || {}
  if (typeof args.ref !== 'string' || !args.ref) throw new Error('ref is required')
  if (typeof args.remix !== 'string' || !args.remix) throw new Error('remix is required')
  const [rw0, rh0] = probeSize(args.ref)
  const [mx0, mh0] = probeSize(args.remix)
  const [w, h] = args.size ? parseSize(args.size) : [mx0, mh0]
  const threshold = args.threshold === undefined ? 60 : Number(args.threshold)
  const refSel = selectionOf(args.refTime, args.refFrame, 'ref')
  const remixSel = selectionOf(args.remixTime, args.remixFrame, 'remix')
  const refFrame = rgbFrame(args.ref, refSel, w, h)
  const remixFrame = rgbFrame(args.remix, remixSel, w, h)
  const refWhole = wholeFrame(refFrame, w, h), remixWhole = wholeFrame(remixFrame, w, h)
  const out = {
    size: [w, h],
    ref: { file: args.ref, native_size: [rw0, rh0], selection: refSel, whole: refWhole },
    remix: { file: args.remix, native_size: [mx0, mh0], selection: remixSel, whole: remixWhole },
    delta: { mean_luma: round(remixWhole.mean_luma - refWhole.mean_luma, 1), detail: round(remixWhole.detail - refWhole.detail, 4), accent: round(remixWhole.accent - refWhole.accent, 4) },
  }
  if (args.region) {
    const reg = parseRegion(args.region, w, h)
    const refReg = args.refRegion ? parseRegion(args.refRegion, w, h) : reg
    out.ref.region = regionMetrics(refFrame.gray, w, h, refReg, threshold)
    out.remix.region = regionMetrics(remixFrame.gray, w, h, reg, threshold)
  } else if (args.refRegion) {
    const refReg = parseRegion(args.refRegion, w, h)
    out.ref.region = regionMetrics(refFrame.gray, w, h, refReg, threshold)
  }
  return out
}