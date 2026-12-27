---
name: drawai-om-director
description: 原创 MG/短片/宣传片的动效导演：把需求变成节拍曲线、镜头表、动效与声音设计并选定风格；方案经用户确认后再在 DrawAI 里执行。（动效/视频任务与 drawai-om-workflow 联动：按需调用 DrawAI 与 OpenMotion 两边全部相关功能，不单独用一边）
---

# drawai-om-director — 动效导演

## 联动（必读，动效/视频类任务）
- 动效、视频、成片等任务，先把 DrawAI 与 OpenMotion 两边和本任务相关的功能都盘一遍，按需全部调用、互相配合，不要只调用其中一边。
- DrawAI 侧：画布/图形（diagram_read、diagram_apply）、环境与时间线（motion_setup、motion_project、motion_edit）、素材（motion_assets）、预览与检查（motion_preview）、整片风格（mg_style）、单镜卡（shotcraft_search）。
- OpenMotion 侧：随插件自带模版库（`%USERPROFILE%\\.dsh\\openmotion-kit\\openmotion\\` 下 templates、template-library、docs、skills、openmotion.md；只读参考，不运行其中脚本）、测量工具（om_frame_measure）；模板相关做法见 drawai-om-template。
- 先加载 drawai-om-workflow 总流程，再按需加载本套件的 drawai-om-template / drawai-om-recreate / drawai-om-materials / drawai-om-director，以及 DrawAI 自带的 drawai-video / drawai-canvas 技能。
- 工具列表里没有 om_frame_measure 时：先 plugin_console_tool_search 搜索 → plugin_console_tool_activate 激活；仍不行就提示用户重启 DSH。

## 先问清
- 受众与使用场景、时长与画幅、必须出现的信息、风格参考（可选）、是否有字幕/配音、交付工程还是成片。

## 方案必须包含
1. **一句话主题 + 情绪曲线**：起/承/转/合，各段秒数。
2. **镜头表**：镜号 | 成片起止 | 画面内容 | 主体动作 | 转场 | 文字/字幕 | 声音点。每镜 1.5–4 秒；画面超过 4 秒不动必须有状态变化。
3. **风格选择**：`mg_style list` 选整片风格并记下 slug；用 `mg_style read` 看色板/字体/施工说明；单镜参考用 `shotcraft_search`。
4. **动效手法**：入场/强调/退出、节拍对应关系；不要给静态排版只套通用入场。
5. **规格**：分辨率、fps、时长、音轨是否要。

## 执行（等用户确认方案后再动）
- `motion_project create`（`spec`、`theme`、`style`、`prompt`）→ `motion_edit` 排时间线 → `motion_assets` 导入素材 → `motion_preview` 每轮抽帧看效果。
- 先用 1–2 个关键镜验证风格，再铺全片；每轮给用户看预览帧。
- 每次改完必须自己抽帧核对，不拿"已经改好"当证据。

## 验收
- `ffprobe`：分辨率/帧率/时长/帧数全对；关键信息无错字；每镜有可感知的动效或状态变化；转场不唐突。
- 交付说明：文件路径、规格、风格 slug、数据来源/授权、已知瑕疵。
- 不要越过用户确认直接开工；不编造不存在的素材或数据。