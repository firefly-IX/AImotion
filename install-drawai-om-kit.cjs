#!/usr/bin/env node
// Install / rollback dsh-drawai-openmotion-kit into a DSH profile.
// Usage: node install-drawai-om-kit.cjs [install|rollback] [--skip-scrapling] [--with-browser]
// Env overrides: OM_KIT_PROFILE, OM_KIT_BACKUP, OM_KIT_HOME, OM_SCRAPLING_PYTHON, OM_KIT_PYTHON
'use strict'
const fs = require('fs')
const path = require('path')
const os = require('os')
const crypto = require('crypto')
const zlib = require('zlib')
const { spawnSync } = require('child_process')

const ACTION = String(process.argv[2] || 'install').toLowerCase()
const KIT_DIR = path.join(__dirname, 'drawai-om-kit')
const PROFILE_DIR = process.env.OM_KIT_PROFILE || path.join(os.homedir(), '.dsh', 'profiles', 'desktop')
const BACKUP_DIR = process.env.OM_KIT_BACKUP || path.join(os.homedir(), '.dsh', 'om-kit-backup')
const OM_HOME = process.env.OM_KIT_HOME || path.join(os.homedir(), '.dsh', 'openmotion-kit')
const PKG_NAME = 'dsh-drawai-openmotion-kit'
const kitPkg = JSON.parse(fs.readFileSync(path.join(KIT_DIR, 'package.json'), 'utf8'))
const PKG_VERSION = kitPkg.version
const DEP_SPEC = process.env.OM_KIT_DEP_SPEC || `https://github.com/firefly-IX/AImotion/releases/download/v${PKG_VERSION}/dsh-drawai-openmotion-kit-${PKG_VERSION}.tgz`
const FLAGS = new Set(process.argv.slice(3).map((s) => s.toLowerCase()))
const SKIP_SCRAPLING = FLAGS.has('--skip-scrapling')
const WITH_BROWSER = FLAGS.has('--with-browser')
const SCRAPLING_VERSION = '0.5.4'
const SCRAPLING_SPEC = 'scrapling[fetchers]==' + SCRAPLING_VERSION
const PROFILE_PKG = path.join(PROFILE_DIR, 'package.json')
const DEST = path.join(PROFILE_DIR, 'node_modules', PKG_NAME)

function fail(msg) { console.error('ERROR: ' + msg); process.exit(1) }
function copyDir(src, dst) {
  fs.rmSync(dst, { recursive: true, force: true })
  fs.mkdirSync(dst, { recursive: true })
  for (const name of fs.readdirSync(src)) {
    if (name === '__pycache__' || name === '.git' || name === 'node_modules' || name === '.DS_Store' || name === 'Thumbs.db' || name.endsWith('.pyc') || name.endsWith('.pyo') || name.endsWith('.log')) continue
    const s = path.join(src, name), d = path.join(dst, name)
    const st = fs.statSync(s)
    if (st.isDirectory()) copyDir(s, d)
    else fs.copyFileSync(s, d)
  }
}
function validExe(cmd) {
  if (!cmd) return false
  try {
    const r = spawnSync(cmd, ['-hide_banner', '-version'], { stdio: 'ignore' })
    return !r.error && r.status === 0
  } catch { return false }
}
function resolveBin(name) {
  const envKeys = name === 'ffmpeg'
    ? ['FFMPEG_PATH', 'FFMPEG_BIN', 'FFMPEG_EXE']
    : ['FFPROBE_PATH', 'FFPROBE_BIN', 'FFPROBE_EXE']
  const cands = []
  for (const k of envKeys) if (process.env[k]) cands.push(process.env[k])
  try {
    const j = JSON.parse(fs.readFileSync(path.join(OM_HOME, 'ffmpeg.json'), 'utf8'))
    if (j && j[name]) cands.push(j[name])
  } catch {}
  const exe = process.platform === 'win32' ? name + '.exe' : name
  cands.push(path.join(OM_HOME, 'ffmpeg', 'bin', exe))
  // local fallback path removed
  cands.push(name)
  for (const c of cands) if (validExe(c)) return c
  return null
}
const FFMPEG_PKGS = [
  { name: 'ffmpeg', version: '4.1.0', url: 'https://registry.npmmirror.com/@ffmpeg-installer/win32-x64/-/win32-x64-4.1.0.tgz', integrity: 'sha512-Drt5u2vzDnIONf4ZEkKtFlbvwj6rI3kxw1Ck9fpudmtgaZIHD4ucsWB2lCZBXRxJgXR+2IMSti+4rtM4C4rXgg==' },
  { name: 'ffprobe', version: '5.1.0', url: 'https://registry.npmmirror.com/@ffprobe-installer/win32-x64/-/win32-x64-5.1.0.tgz', integrity: 'sha512-jMGYeAgkrdn4e2vvYt/qakgHRE3CPju4bn5TmdPfoAm1BlX1mY9cyMd8gf5vSzI8gH8Zq5WQAyAkmekX/8TSTg==' },
]
async function downloadPkg(pkg, destTgz) {
  const res = await fetch(pkg.url, { redirect: 'follow', signal: AbortSignal.timeout(120000) })
  if (!res.ok) throw new Error('download HTTP ' + res.status)
  const buf = Buffer.from(await res.arrayBuffer())
  const hash = 'sha512-' + crypto.createHash('sha512').update(buf).digest('base64')
  if (hash !== pkg.integrity) throw new Error('integrity mismatch for ' + pkg.name)
  fs.writeFileSync(destTgz, buf)
  return buf
}
function extractFromTarGz(gzBuf, wantedName) {
  const tar = zlib.gunzipSync(gzBuf)
  let off = 0
  while (off + 512 <= tar.length) {
    const name = tar.toString('utf8', off, off + 100).replace(/\0.*$/, '')
    if (!name) break
    const sizeStr = tar.toString('utf8', off + 124, off + 136).replace(/\0/g, '').trim()
    const size = parseInt(sizeStr, 8) || 0
    const type = tar[off + 156]
    const dataStart = off + 512
    if ((type === 0 || type === 48) && path.basename(name).toLowerCase() === wantedName.toLowerCase()) {
      return tar.subarray(dataStart, dataStart + size)
    }
    off = dataStart + Math.ceil(size / 512) * 512
  }
  return null
}
async function installFfmpeg() {
  const binDir = path.join(OM_HOME, 'ffmpeg', 'bin')
  const dlDir = path.join(OM_HOME, 'ffmpeg', 'downloads')
  fs.mkdirSync(binDir, { recursive: true })
  fs.mkdirSync(dlDir, { recursive: true })
  const out = {}
  for (const pkg of FFMPEG_PKGS) {
    const wanted = pkg.name + '.exe'
    let buf = null
    let lastErr = null
    for (let attempt = 1; attempt <= 2 && !buf; attempt++) {
      try { buf = await downloadPkg(pkg, path.join(dlDir, pkg.name + '-' + pkg.version + '.tgz')) }
      catch (e) { lastErr = e; console.error('ffmpeg download attempt ' + attempt + ' failed (' + pkg.name + '): ' + e.message) }
    }
    if (!buf) throw lastErr || new Error('could not download ' + pkg.name)
    const exeBuf = extractFromTarGz(buf, wanted)
    if (!exeBuf) throw new Error(wanted + ' not found in downloaded archive')
    const dest = path.join(binDir, wanted)
    fs.writeFileSync(dest, exeBuf)
    out[pkg.name] = dest
  }
  return out
}
function writeFfmpegCfg(cfg) {
  fs.mkdirSync(OM_HOME, { recursive: true })
  fs.writeFileSync(path.join(OM_HOME, 'ffmpeg.json'), JSON.stringify(cfg, null, 2) + '\n', 'utf8')
}
function copyResources() {
  const srcRes = path.join(KIT_DIR, 'resources', 'openmotion')
  if (!fs.existsSync(srcRes)) return
  const dst = path.join(OM_HOME, 'openmotion')
  copyDir(srcRes, dst)
  console.log('resources: copied OpenMotion templates/docs/skills to ' + dst)
}
async function ensureFfmpeg() {
  const found = { ffmpeg: resolveBin('ffmpeg'), ffprobe: resolveBin('ffprobe') }
  if (found.ffmpeg && found.ffprobe) {
    writeFfmpegCfg({ ffmpeg: found.ffmpeg, ffprobe: found.ffprobe, source: 'existing' })
    console.log('ffmpeg: using existing ' + found.ffmpeg)
    console.log('ffprobe: using existing ' + found.ffprobe)
    console.log('ffmpeg: no install needed')
    return true
  }
  if (process.platform !== 'win32') {
    console.warn('WARNING: ffmpeg/ffprobe not found. Install them (e.g. apt install ffmpeg) or set FFMPEG_PATH/FFPROBE_PATH, then rerun.')
    return false
  }
  console.log('ffmpeg: not found; downloading Windows binaries from npmmirror (~50 MB, verified sha512) ...')
  try {
    const got = await installFfmpeg()
    if (!validExe(got.ffmpeg) || !validExe(got.ffprobe)) throw new Error('downloaded binary failed to run')
    writeFfmpegCfg({ ffmpeg: got.ffmpeg, ffprobe: got.ffprobe, source: 'installed' })
    console.log('ffmpeg: installed to ' + path.dirname(got.ffmpeg))
    return true
  } catch (e) {
    console.error('WARNING: ffmpeg auto-install failed: ' + e.message)
    console.error('  The plugin is still installed, but om_frame_measure needs ffmpeg/ffprobe. Install ffmpeg manually (put it on PATH or set FFMPEG_PATH/FFPROBE_PATH) and rerun this installer.')
    return false
  }
}

async function ensureScrapling() {
  if (SKIP_SCRAPLING) {
    console.log('scrapling: skipped (--skip-scrapling)')
    return false
  }
  try {
    const { pathToFileURL } = require('node:url')
    const mod = await import(pathToFileURL(path.join(KIT_DIR, 'lib', 'scrapling.mjs')).href)
    if (typeof mod.ensureScraplingEnv !== 'function') {
      console.warn('scrapling: WARN lib/scrapling.mjs has no ensureScraplingEnv(); skipping')
      return false
    }
    const res = await mod.ensureScraplingEnv({ withBrowser: WITH_BROWSER })
    if (!res || !res.ok) {
      console.warn('scrapling: WARN setup failed; om_web_grab will retry on first use - ' + ((res && res.error) || 'unknown error'))
      return false
    }
    console.log('scrapling: ' + (res.origin === 'existing' ? 'reusing existing' : 'setup complete') + ' (' + res.mode + ')')
    console.log('scrapling: python = ' + res.python)
    if (WITH_BROWSER) console.log('scrapling: browser = ' + res.browser)
    return true
  } catch (err) {
    console.warn('scrapling: WARN setup error; om_web_grab will retry on first use - ' + String((err && err.message) || err))
    return false
  }
}

;(async function main() {
  if (ACTION === 'install') {
    if (!fs.existsSync(PROFILE_PKG)) fail('profile package.json not found: ' + PROFILE_PKG + ' (set OM_KIT_PROFILE to the DSH profile directory)')
    fs.mkdirSync(BACKUP_DIR, { recursive: true })
    for (const f of ['package.json', 'pnpm-lock.yaml', 'cordis.patch.yml']) {
      const p = path.join(PROFILE_DIR, f)
      if (fs.existsSync(p)) fs.copyFileSync(p, path.join(BACKUP_DIR, f + '.bak'))
    }
    copyDir(KIT_DIR, DEST)
    copyResources()
    await Promise.all([ensureFfmpeg(), ensureScrapling()])
    const pkg = JSON.parse(fs.readFileSync(PROFILE_PKG, 'utf8'))
    pkg.dependencies = pkg.dependencies || {}
    pkg.dependencies[PKG_NAME] = DEP_SPEC
    pkg.dsh = pkg.dsh || {}
    pkg.dsh.profile = pkg.dsh.profile || {}
    const bundles = Array.isArray(pkg.dsh.profile.bundles) ? pkg.dsh.profile.bundles : []
    if (!bundles.includes(PKG_NAME)) bundles.push(PKG_NAME)
    pkg.dsh.profile.bundles = bundles
    fs.writeFileSync(PROFILE_PKG, JSON.stringify(pkg, null, 2) + '\n', 'utf8')
    JSON.parse(fs.readFileSync(PROFILE_PKG, 'utf8'))
    console.log('INSTALLED ' + PKG_NAME + '@' + PKG_VERSION)
    console.log('profile: ' + PROFILE_DIR)
    console.log('dest:    ' + DEST)
    console.log('backup:  ' + BACKUP_DIR)
    console.log('bundles: ' + bundles.length + ' (last=' + bundles[bundles.length - 1] + ')')
    console.log('next: fully exit and restart DSH; then search & activate om_frame_measure and om_web_grab in tool search')
  } else if (ACTION === 'rollback') {
    if (!fs.existsSync(BACKUP_DIR)) fail('backup dir not found: ' + BACKUP_DIR)
    for (const f of ['package.json', 'cordis.patch.yml']) {
      const b = path.join(BACKUP_DIR, f + '.bak')
      if (fs.existsSync(b)) fs.copyFileSync(b, path.join(PROFILE_DIR, f))
    }
    fs.rmSync(DEST, { recursive: true, force: true })
    console.log('ROLLED BACK ' + PKG_NAME)
    console.log('removed: ' + DEST)
    console.log('restored package.json / cordis.patch.yml from ' + BACKUP_DIR)
  } else {
    fail('unknown action "' + ACTION + '" (use install|rollback)')
  }
})().catch((e) => fail(e && e.stack || String(e)))