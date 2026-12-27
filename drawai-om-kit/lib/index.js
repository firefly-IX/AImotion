// dsh-drawai-openmotion-kit — test version
// Registers 5 OpenMotion-style skills, the om_frame_measure tool and om_web_grab (Scrapling).
// No dependency on @deepseek-ai/dsh-tools: uses the raw DSH tool registration shape.
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { measureFrames } from './measure.mjs'
import { omWebGrabTool } from './scrapling.mjs'

export const name = 'dsh-drawai-openmotion-kit'
export const inject = ['skills', 'tools'];

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

const SKILLS = [
  { id: 'drawai-om-workflow', desc: '动效/视频/成片任务总流程：盘点并调用 DrawAI 与 OpenMotion 两边所有相关功能（画布/剪辑工作台/风格/素材/预览 + 随插件自带的模版库/量帧），不单独用一边。' },
  { id: 'drawai-om-recreate', desc: '复刻参考视频/图片到 DrawAI：先量后画，数字对齐构图、亮度、细节与配色（联动 drawai-om-workflow）。' },
  { id: 'drawai-om-director', desc: '原创 MG/短片的动效导演：节拍、镜头表、风格与声音设计，确认后在 DrawAI 工作台 + OpenMotion 模版联动执行。' },
  { id: 'drawai-om-materials', desc: '收集/生成/整理素材并记录来源与许可，导入 DrawAI 工程（配合 drawai-om-workflow）。' },
  { id: 'drawai-om-template', desc: '把 OpenMotion/DrawAI 模板改造成自己的成片，保留结构替换内容（联动 DrawAI 工作台/om_frame_measure）。' },
]

function parseFrontmatter(md) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(md)
  if (!m) return { meta: {}, body: md }
  const meta = {}
  let key = null
  for (const line of m[1].split(/\r?\n/)) {
    const kv = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line)
    if (kv) { key = kv[1]; meta[key] = kv[2].trim(); continue }
    if (key && /^\s{2,}/.test(line)) meta[key] = (meta[key] ? meta[key] + ' ' : '') + line.trim()
  }
  return { meta, body: md.slice(m[0].length) }
}

const omFrameMeasureTool = {
  name: 'om_frame_measure',
  description: '比较参考帧与复刻/成片帧并给出数字：整帧 mean_luma（平均亮度 0-255）、detail（锐边像素占比）、accent（高饱和像素占比）；传 region "x,y,w,h" 时给出该区域内容边界框与是否贴边。输入可为图片或视频，按帧号或时间取帧。用于复刻参考动效时对齐构图、亮度、细节密度与配色。',
  parameters: {
    type: 'object',
    additionalProperties: false,
    properties: {
      ref: { type: 'string', description: '参考图片或视频路径' },
      remix: { type: 'string', description: '复刻/成片图片或视频路径' },
      refTime: { type: 'number', description: '参考取帧时间（秒）' },
      remixTime: { type: 'number', description: '复刻取帧时间（秒）' },
      refFrame: { type: 'integer', description: '参考取帧帧号（0 起）' },
      remixFrame: { type: 'integer', description: '复刻取帧帧号（0 起）' },
      region: { type: 'string', description: '比较区域 x,y,w,h（像素，按统一后的尺寸）' },
      refRegion: { type: 'string', description: '只给参考用的区域 x,y,w,h' },
      size: { type: 'string', description: '统一缩放尺寸 WxH；默认取复刻源尺寸' },
      threshold: { type: 'number', description: '判定内容的亮度差阈值，默认 60' },
    },
    required: ['ref', 'remix'],
  },
  output: {
    schema: { type: 'object', additionalProperties: true },
    render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
  },
  async execute(args) {
    return measureFrames(args || {})
  },
}

export function apply(ctx) {
  // 1) skills (optional service: ctx.get('skills') or ctx.skills)
  let skills
  try { skills = typeof ctx.get === 'function' ? ctx.get('skills') : undefined } catch {}
  if (!skills) skills = ctx.skills
  if (skills && typeof skills.register === 'function') {
    ctx.effect(() => {
      const disposers = []
      for (const item of SKILLS) {
        try {
          const md = readFileSync(join(ROOT, 'skills', item.id, 'SKILL.md'), 'utf8')
          const { meta, body } = parseFrontmatter(md)
          disposers.push(skills.register({
            name: meta.name || item.id,
            description: meta.description || item.desc,
            whenToUse: meta.whenToUse || item.desc,
            source: 'runtime',
            content: body,
          }))
        } catch (e) {
          console.error('[drawai-om-kit] skill register failed ' + item.id + ': ' + (e && e.message || e))
        }
      }
      return () => { for (const d of disposers) if (typeof d === 'function') d() }
    })
  } else {
    console.warn('[drawai-om-kit] skills service unavailable; 5 skills not registered')
  }

  // 2) tool
  let tools
  try { tools = typeof ctx.get === 'function' ? ctx.get('tools') : undefined } catch {}
  if (!tools) tools = ctx.tools
  if (tools && typeof tools.register === 'function') {
    ctx.effect(() => tools.register(omFrameMeasureTool))
    ctx.effect(() => tools.register(omWebGrabTool))
  } else {
    console.warn('[drawai-om-kit] tools service unavailable; om_frame_measure and om_web_grab not registered')
  }
}
