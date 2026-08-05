---
name: storycut
description: 使用用户自有或已授权的本地素材进行自动剪辑、长视频切片、口播剪辑、混剪、短视频结构拆解、语义审片、原创再创作、专业渲染和质量闸门。当用户提到 StoryCut、自动剪辑、长视频转短视频、切片、viral clip、repurpose video、参考视频或短视频脚本时使用；只抽象参考结构，不复制原素材、原文案或人物身份。
---

# 叙剪 StoryCut

## 可执行运行时

本 Skill 不只是工作流说明，还包含本地执行入口：

```bash
node "自动化剪辑MCP/skills/storycut/scripts/storycut.mjs" --help
```

它提供 `init`、`probe`、`analyze`、`manifest`、`validate` 和 `assemble`。同时，StoryCut MCP 0.5.0 提供 17 个工具，覆盖语义审片联系表、Faster Whisper 单文件/批量转写、专业计划、审批后渲染、质量闸门，以及后台任务的进度、取消和重试。入口只处理本地素材，不下载参考视频；结构分析由 Agent 完成不可逆抽象，脚本负责媒体探针、时间线、FFmpeg 拼接和验证。完整命令和适配器约定见 `references/runtime.md`。

一键自动剪辑入口：

```bash
node "自动化剪辑MCP/skills/storycut/scripts/autocut.mjs" \
  --project storycut/my-project \
  --duration 26000 \
  --hook "原创 Hook 文案" \
  --cta "原创 CTA 文案" \
  --language zh
```

它会生成候选片段评分、默认使用 `faster-whisper small` 的真实转写、OpenCV 三帧视觉质量评分、原创分镜草案、Manifest、技术粗剪和 QA 报告。`autocut` 只能作为选镜草稿，禁止把它直接描述为专业成片或发布版本。OpenCV 负责清晰度、曝光、运动量、构图、人脸和重复度；它不等同于语义视觉模型。任何模型都不能保证播放量或“爆款”。

专业模式必须先调用 `storycut_prepare_semantic_review`，由具备画面理解能力的 Agent 或人工检查每张返回的联系表，并为镜头标注 `result/payoff/proof/before/problem/context/process/detail/cta` 语义角色。存在音乐时先调用 `storycut_analyze_beats` 生成真实 BPM、拍点和能量段，再调用 `storycut_plan_professional_edit`；规划器会优先读取 `analysis/beat-grid.json`。字幕和声音样式必须在 `creative/style-choices.json` 中明确标记 `APPROVED`，并由用户确认渲染后，才可调用 `storycut_start_professional_render`。专业渲染支持 Remotion 动态画面和 FFmpeg 稳定路径，默认生成原创节拍脉冲、Impact、Whoosh，并对旁白与音乐执行 Ducking 和响度标准化。后台任务会依次运行 `storycut_media_qa` 与 `storycut_professional_quality_gate`；任一状态不是 `PASS` 时不得交付为最终成片。长任务必须通过 `storycut_job_status` 查看持久化进度；取消或中断后使用 `storycut_retry_job` 新建可追溯的重试任务。

项目已接入 Remotion 官方 `remotion-best-practices`、`remotion-captions`、`remotion-markup`、`remotion-multimedia`、`remotion-render` Skills。制作动态图形、字幕或渲染时按需加载相关 Skill；StoryCut Manifest 和专业剪辑计划仍是真源。第三方 Skill 市场只用于发现候选，安装前必须核对作者、许可证、文件内容、网络行为、密钥访问和执行命令。

把参考内容转化为不可逆的结构洞察，再用用户自有或已授权资产生成独立作品。核心承诺是可复现、可审阅、可追溯，不承诺播放量，也不提供搬运、去水印或平台检测规避。

## 何时触发

以下任务应使用本 Skill：

- 长视频自动切成多个短视频。
- 拆解热门视频的 Hook、节奏、镜头密度、字幕密度、情绪曲线和 CTA。
- 基于参考视频制作原创脚本、分镜或剪辑方案。
- 用本地素材生成 Remotion/FFmpeg 时间线并渲染。
- 为一条内容生成多平台、多时长或多 Hook 版本。
- 建立视频生产 SOP、质量评分、素材授权与发布清单。

以下任务必须拒绝或改写成合规方案：

- 下载未获授权的平台视频、去水印或提取原音。
- 逐镜复制原视频、近似改写原脚本、复用原音乐或标志性表达。
- 未经单独同意克隆他人人脸、声音或身份。
- 批量铺量、养号、规避原创检测或承诺“保爆款”。

遇到上述请求，改为提供“结构抽象 + 原创重建”：只保留通用方法，替换脚本、素材、人物、声音、构图和品牌表达。

## 开始前只问必要问题

一次收集缺失信息，已有答案不要重复询问：

1. 目标：涨粉、引流、成交、知识传播还是内容再利用？
2. 平台与规格：抖音/快手/视频号/小红书/TikTok/Reels/Shorts，比例、时长、语言。
3. 素材：本地文件路径、用户自有素材库或明确授权来源。
4. 参考：本地参考文件或用户提供的结构描述；公开视频 URL 默认只做公开信息研究，不下载。
5. 受众、品牌语气、禁用词、CTA、必须保留的信息。
6. 权利状态：自有、已授权、仅供结构研究；是否含第三方人脸、人声、音乐或未成年人。

用户暂时无法提供素材时，不阻塞策划。先交付结构模板、脚本、镜头清单、素材需求表和 Manifest 草案，并明确不能完成实际剪辑。

字幕和声音样式不要在首次需求采集时机械追问。先分析素材、平台和品牌，再在正式渲染前给出少量适配选项，让用户选择或明确授权使用推荐值。

## 标准工作流

### 1. 建立项目目录

默认在当前项目建立以下目录，除非用户指定别处：

```text
storycut/<project-slug>/
  input/              # 用户提供的原始素材，不自动复制第三方内容
  analysis/           # 转写、镜头、结构、候选片段
  creative/           # 原创脚本、分镜、字幕、样式选择、素材需求
  timeline/           # 可重渲染 Manifest/EDL/Remotion props
  output/             # 预览和最终视频
  qa/                 # 权利、质量和发布报告
```

所有项目使用小写英文 slug。不要覆盖源文件；派生文件写入项目目录。

### 2. 权利闸门

在处理前生成 `qa/rights-check.md`，记录：

- 每个输入文件的来源、权利人、授权范围和到期时间。
- 是否允许剪辑、商业使用、广告投放、跨平台发布和 AI 处理。
- 人脸与人声是否有单独同意。
- 音乐、字体、B-roll、商标和产品素材的许可证。
- AI 生成内容是否需要显式标识、元数据标识和平台披露。

状态只能是 `PASS`、`CONDITIONAL` 或 `BLOCKED`。`BLOCKED` 时不得进入渲染；`CONDITIONAL` 必须列出导出前待完成事项。

### 3. 环境与媒体探针

先检查依赖，不要假定已安装：

```bash
command -v ffmpeg
command -v ffprobe
node --version
npm --version
```

若 `ffprobe` 可用，对每个授权输入保存机器可读探针：

```bash
ffprobe -v error -show_format -show_streams -of json "input.mp4" > "analysis/input.ffprobe.json"
```

若依赖缺失，报告缺失项并继续完成文本和结构产物。安装依赖前先征得用户同意。

### 4. 参考视频结构抽象

结构分析只能保留不可逆的通用特征，写入 `analysis/reference-structure.json`：

- `hook_type`：问题、结果前置、反常识、冲突、视觉奇观、承诺。
- `story_beats`：Hook、背景、问题、证据、转折、解决、CTA。
- `pace`：镜头时长分布、切镜频率、停顿、语速、节拍点。
- `visual_grammar`：景别、主体位置、B-roll 类型、屏幕文字区域。
- `caption_grammar`：每行字数、每秒字数、强调方式、换行规律。
- `emotion_curve`：按 0 到 1 标准化的情绪强度，不保留原台词。
- `retention_hypotheses`：哪些结构可能提高理解、悬念或信息收益。

禁止写入原视频逐字稿、可逆帧序列、原音乐、原字幕或逐镜重拍指令。若用户只给 URL，使用官方页面或用户提供的数据做研究，不运行下载器。

### 5. 原创创意重建

生成至少 3 个明显不同的方案，并在 `creative/concepts.md` 中比较：

- 不同 Hook，不只替换同义词。
- 不同证据、例子、镜头与声音设计。
- 与参考不同的表达顺序或视觉语法。
- 每个方案标注受众、承诺、核心情绪、CTA 和素材成本。

选择方案后输出：

- `creative/script.md`：原创旁白/对白，按时间段标注。
- `creative/storyboard.md`：镜头目的、画面、景别、动作、字幕和素材来源。
- `creative/asset-list.md`：已有、待拍、授权库、可生成四类素材。

新作品必须通过“普通观众能明显识别为不同作品”的人工判断。不能只依靠变速、裁切、调色、换字幕或换配音。

### 6. 字幕与声音样式确认

完成素材分析和脚本后、制作完整成片前，必须通过用户样式确认。使用 `question` 工具在一次交互中提供适配当前项目的选项，不要让用户面对无限参数。

字幕至少让用户选择：

- 颜色：主文字色、关键词强调色、描边/底色；提供 2-4 个可见名称的预设和“自定义”。
- 大小：小、中、大或自定义像素；同时显示在当前画布中的推荐像素值。
- 位置：顶部、中部、底部或自定义；说明会避开平台按钮、人物脸部和关键物体。
- 动效：弹入逐词、卡拉 OK 扫色、轻柔上浮、静态或自定义；先用同一句字幕生成预览。

旁白至少让用户选择：

- 来源：本人录音、保留素材原声、当前环境可用的通用 TTS、已配置的第三方通用 TTS、无旁白。
- 音色：根据当前环境实际可用 voice ID 列出 2-4 个候选，附“自然女声、温暖男声、专业播报”等易懂标签；不要虚构不存在的音色。
- 语速：舒缓、自然、明快或自定义倍率。需要时再询问音高和情绪，不默认暴露所有高级参数。

用户可以选择“使用推荐方案”。没有用户明确选择或授权推荐值时，状态保持 `PENDING`，不得渲染完整成片。将结果写入 `creative/style-choices.json`，并按 `schemas/style-choices.schema.json` 校验。

用户不确定时，先生成 6-10 秒样式预览：

- 字幕最多对比 3 套，使用同一个画面和同一句文本。
- 音色最多提供 3 个 5-8 秒试听，使用同一句原创旁白。
- 预览文件写入 `output/style-preview/`，用户确认后再完整渲染。

每次选择都写入 Manifest 的 `styleChoices`，包括预设 ID、精确颜色值、字号、位置、voice ID、语速、选择时间和确认状态。详细选项见 `references/style-options.md`。

当用户选择字幕动画时，按需加载项目内公开依赖 `remotion-captions` Skill，并遵循 `references/caption-animation.md` 的 StoryCut 适配规则。业务时间线仍以 StoryCut Manifest 为真源，`@remotion/captions` 的 `Caption` 结构只作为 Remotion 渲染适配层。不要让第三方 Skill 接管总工作流。

声音安全要求：不得用“像某明星/某博主”的方式逼近真实人物音色。授权品牌声线或声音克隆必须记录本人单独同意和 `consentId`；合成旁白必须进入 AI 标识检查。

### 7. 长视频候选片段评分

每个候选片段给出 0 到 100 分，并保留分项，不把分数描述为播放量预测：

```text
score = 0.25 * hook
      + 0.20 * clarity
      + 0.15 * payoff
      + 0.15 * standalone
      + 0.10 * visual
      + 0.10 * emotion
      + 0.05 * brand_fit
      - penalties
```

`penalties` 包括断句、事实风险、上下文缺失、重复、画质差、音频差和权利不明。候选结果写入 `analysis/candidates.json`，至少包含时间范围、标题建议、分项分数、选择理由、风险和建议改法。

### 8. 建立可重渲染时间线

时间线必须符合 `schemas/storycut-manifest.schema.json`。复制 Schema 到项目或从 Skill 目录引用均可。必须保存：

- 项目和 Manifest 版本。
- 输入素材哈希与授权 ID。
- 平台、画布、帧率、时长与安全区。
- 每个片段的源入点/出点、时间线入点/出点、裁切、音量和转场。
- 字幕样式、旁白来源与 voice ID、B-roll、音乐、品牌模板、AI 生成标记。
- 模型/工具版本、提示词摘要、随机种子和渲染参数。

内部时间使用整数毫秒；实际渲染时按素材 time base 做边界校正。不要持续使用浮点秒累计时间。

### 9. 渲染策略

优先使用项目已有技术栈：

- 已有 Remotion：根据 Manifest 生成 props 或 Composition，保留可视化预览和模板能力。
- 只有 FFmpeg：用滤镜图完成裁切、拼接、响度、字幕和编码。
- 两者都有：Remotion 负责动态图形与字幕，FFmpeg 负责探针、标准化和最终 QA。

不要为了一个项目引入多个渲染框架。Remotion 商业使用前核对当前许可证与公司规模要求。

默认竖屏交付参数：1080x1920、H.264、AAC、30fps、48kHz。平台或素材另有要求时，以用户要求为准。

完整渲染前读取 `creative/style-choices.json`。确认状态不是 `APPROVED` 时停止并请求用户确认；不得静默使用硬编码字幕或音色。用户修改选择后只更新样式配置和受影响产物，不重新做无关的素材分析。

### 10. 质量闸门

生成 `qa/release-report.md`，逐项记录结果：

- 内容：Hook 清楚、承诺兑现、无断章取义、事实已核验、CTA 明确。
- 视觉：主体未被裁断、字幕未越安全区、无黑帧/冻帧、转场无闪烁。
- 音频：对白清晰、无削波、响度一致、音乐不压人声、音画同步。
- 样式：最终字幕颜色、字号、位置和旁白 voice ID 与用户确认记录一致。
- 原创：无原素材、原声、近似台词、标志性表达或逐镜对应。
- 权利：所有资产有来源，人物/声音有同意，授权覆盖目标用途。
- AI 标识：文件元数据、画面标识和平台披露符合发布地及平台要求。
- 技术：分辨率、帧率、码率、时长、文件大小和可播放性通过。

至少检查首帧、Hook 结束、每个转折、CTA 和尾帧。能渲染时输出低码率预览供人工审阅，获批后再导出高质量版本。

### 11. 反馈闭环

发布后只在用户提供或官方 API 授权的情况下记录数据：3 秒留存、平均观看时长、完播、重播、收藏、分享、评论、点击和转化。写入 `analysis/performance.json`，关联 Manifest 版本和方案 ID。

把表现解释为相关性证据，不宣称因果。下一轮优先做一个变量的 A/B 测试，例如 Hook 或时长，不同时改所有因素。

## 交付格式

每次任务结束都要简洁汇报：

1. 已产出的文件与成片路径。
2. 采用的结构假设与原创差异。
3. 未通过或有条件通过的权利/质量项。
4. 未执行的步骤及原因，例如缺素材、FFmpeg 未安装或渲染器失败。
5. 下一次 A/B 测试建议。

不得只给泛泛建议。只要素材和环境允许，应实际创建 Manifest、时间线、预览和 QA 报告。

## 深入参考

- 市场能力与来源：`references/market-landscape.md`
- 产品定位、架构和商业化：`references/product-blueprint.md`
- Manifest 规范：`schemas/storycut-manifest.schema.json`
- Manifest 示例：`schemas/storycut-manifest.example.json`
- 字幕与声音选项：`references/style-options.md`
- 字幕动画与公开来源：`references/caption-animation.md`
- 样式选择规范：`schemas/style-choices.schema.json`
- 样式选择示例：`schemas/style-choices.example.json`

市场价格、平台规则和许可证会变化。涉及采购、商用发布或高风险身份合成时，必须复核当前官方页面，不能只依赖本 Skill 的快照。
