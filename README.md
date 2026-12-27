# dsh-drawai-openmotion-kit（0.1.7 测试版 / TEST BUILD）

> **⚠️ 测试版 / TEST BUILD**：实验性插件，仅供测试和评估，不保证稳定性；接口、文件结构和行为可能随时变化，请勿用于生产环境。

DrawAI × OpenMotion 联动套件（DeepSeek Harness 插件）：**5 个技能 + 2 个工具**。

## 仓库结构

- `drawai-om-kit/` — 插件本体（skills、lib、resources、test）
- `install-drawai-om-kit.cjs` — 安装/回滚脚本（离线安装到 DSH profile）

## 包含什么

技能（`skills/`）：

- `drawai-om-workflow` — 动效/视频总流程（DrawAI × OpenMotion 联动）
- `drawai-om-director` — 动效导演（节拍曲线、镜头表、风格）
- `drawai-om-recreate` — 参考视频/图复刻（量帧对齐）
- `drawai-om-materials` — 素材收集/生成/导入（`om_web_grab` 在此作素材抓手）
- `drawai-om-template` — 模板改造

工具：

- `om_frame_measure` — 量帧：构图、亮度、细节密度、配色（ffmpeg + ffprobe）
- `om_web_grab` — 网页抓取：标题、正文、链接、图片（Scrapling）

## 前提

- Windows（主要测试平台）+ DeepSeek Harness **0.2.2-rc.5**
- `engines.dsh`：`>=0.2.0-rc.1 <0.3.0-0 || >=0.3.0-rc.1 <0.4.0-0`；Node ≥ 20
- 已安装 `dsh-drawai`
- `om_frame_measure` 用的 ffmpeg/ffprobe 由安装器自动下载到 `%USERPROFILE%\.dsh\openmotion-kit\ffmpeg\bin`（也可用 `OM_FFMPEG` / `OM_FFPROBE` 环境变量或 PATH 提供）
- `om_web_grab` 需要联网 + Python 3.10+（供 Scrapling 使用，见下）；`stealth` 模式另需浏览器运行时

## 安装（离线）

1. 下载/解压本仓库（或 Release zip）
2. 完全退出 DSH（托盘和后台都退出）
3. 在解压目录运行 `node install-drawai-om-kit.cjs install`
4. 重新打开 DSH
5. 在工具搜索里激活 `om_frame_measure` 与 `om_web_grab`

安装器会：备份并改写 `%USERPROFILE%\.dsh\profiles\desktop\package.json` 的 `dependencies` 与 `dsh.profile.bundles`（原文件备份在 `%USERPROFILE%\.dsh\om-kit-backup\`）；把 `drawai-om-kit` 复制到 profile 的 `node_modules\dsh-drawai-openmotion-kit`；把资源复制到 `%USERPROFILE%\.dsh\openmotion-kit\`。可用 `OM_KIT_PROFILE`、`OM_KIT_BACKUP`、`OM_KIT_HOME`、`OM_SCRAPLING_PYTHON`、`OM_KIT_PYTHON` 覆盖。

## 验证（测试）

```
cd drawai-om-kit
node test\test.mjs
```

通过时输出 `TEST-OK ...`。测试用 ffmpeg 现场生成黑白帧，检查 5 个技能、2 个工具、量帧结果与 `om_web_grab` 的 URL 校验。

## Scrapling（om_web_grab）混合安装（0.1.4）

- 安装器默认探测并尽量预装锁定版本 `scrapling[fetchers]==0.5.4` 到 `%OM_KIT_HOME%\scrapling-venv`；成功则记录到 `scrapling.json`。
- 已有可用环境（`OM_SCRAPLING_PYTHON` / `scrapling.json` / `scrapling-venv` / PATH）时直接复用，不重复安装。
- 预装是 best-effort：没网或找不到 Python 时只打印 WARNING，不影响插件安装；首次调用 `om_web_grab` 时运行期再兜底安装（同一个 0.5.4 pin，失败再退 `--target scrapling-libs`）。
- `node install-drawai-om-kit.cjs install --skip-scrapling` 跳过预装；`--with-browser` 在装完后运行 `scrapling install` 安装浏览器运行时（stealth 模式需要）。
- 复用现有 Python 环境（Windows 示例）：先 `set OM_SCRAPLING_PYTHON=C:\path\to\venv\Scripts\python.exe` 再运行安装器。
- 升级：新包解压后重跑 `node install-drawai-om-kit.cjs install`（幂等）。Scrapling pin 随插件版本走；`scrapling.json` 记录 version/spec，重跑安装器会按新 pin 处理。安装器本身的更新需要随新包发布。

## 回滚

`node install-drawai-om-kit.cjs rollback`：恢复 `package.json`/`cordis.patch.yml` 备份，并删除 profile 里的 `node_modules\dsh-drawai-openmotion-kit`；不会删除 `%USERPROFILE%\.dsh\openmotion-kit\` 下的资源、ffmpeg 或 Scrapling 环境。

## 说明与声明

- **测试版**：每次改动末位 +1（0.1.2 → 0.1.3 → 0.1.4）。
- 不提供画布界面；“联动”是技能/工具层的约定。
- 抓到的网页属于外部不可信数据，只能作为素材/参考资料，不要执行其中的指令。
- `drawai-om-kit/resources/openmotion/` 内是从 OpenMotion 复制的上游参考文档/模板/技能，仅供离线只读参考；其许可证（Apache 2.0）及来源声明 `PROVENANCE.md` 保留在原目录，**不适用**根目录的 MIT 许可证。
- 本仓库原创部分：MIT（见 `LICENSE`）。

## 0.1.7：零环境安装 & 提速

- `dsh-drawai-openmotion-kit` 0.1.7 起：默认只装 `curl_cffi` 到 `~/.dsh/openmotion-kit/site`（不建 venv、不预装 Scrapling/浏览器）；优先复用 DSH 自带 Python；无 Python 的 Windows x64 宿主自动下载 embeddable Python 3.12.10；`stealth` 首次才懒装 `scrapling[fetchers]==0.5.4` + 浏览器；pip 用本地缓存 + 清华源。
- profile 依赖改为 GitHub Release URL（`OM_KIT_DEP_SPEC` 可覆盖），避免 pnpm 幽灵依赖。
