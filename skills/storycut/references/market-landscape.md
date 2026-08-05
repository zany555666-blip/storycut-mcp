# StoryCut 市场能力地图

调研快照：2026-07-29。厂商的 viral score 或“爆款”属于候选排序或营销表述，不是播放量保证。

## 商业产品

| 产品             | 最值得借鉴的能力                                        | 自动化 | 主要短板                             | 官方来源                                                                                                                                 |
| ---------------- | ------------------------------------------------------- | ------ | ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
| OpusClip         | 多模态高光、自然语言选段、重构图、候选评分、Webhook/API | 高     | 评分不可独立审计，仍需人审           | [产品](https://www.opus.pro/) / [API](https://www.opus.pro/api)                                                                          |
| Pippit           | 抽取参考视频脚本结构、叙事和视觉语言，再用新商品重建    | 中低   | 偏电商，参考工作流需严格控制相似性   | [官网](https://www.pippit.ai/)                                                                                                           |
| Descript         | 按转写文本编辑、去口头禅、Create Clips、可审阅粗剪      | 高     | 视觉驱动内容不是强项                 | [官网](https://www.descript.com/) / [API](https://www.descript.com/api)                                                                  |
| Captions         | 一键成片风格、AI B-roll、数字分身、聊天式修改           | 低     | 公开剪辑 API 弱，身份合成风险高      | [官网](https://www.captions.ai/)                                                                                                         |
| Vizard           | 长转短、品牌模板、n8n、排期发布                         | 高     | 与同类产品重合，评分透明度有限       | [官网](https://vizard.ai/) / [API](https://vizard.ai/api)                                                                                |
| Klap             | 口播切片、类型感知布局、嵌入式编辑器/API                | 高     | 强依赖语音，不适合低对白叙事         | [官网](https://klap.app/) / [API](https://klap.app/api)                                                                                  |
| VEED             | Flow/Impact/Clarity/Relevance 四维评分、文本精修        | 中     | AI Clips 端到端 API 未完全开放       | [AI Clips](https://www.veed.io/tools/auto-video-editor/ai-clip-generator)                                                                |
| Premiere/Firefly | 专业时间线、文本剪辑、媒体智能、生成补镜和工程交接      | 中     | 不是一键切条器，规模化需组合其他服务 | [Premiere](https://www.adobe.com/products/premiere.html) / [Firefly API](https://developer.adobe.com/firefly-services/docs/firefly-api/) |
| Runway           | 生成 B-roll、视频改造、参考输入、工作流/API             | 高     | 生成成本和随机性较高，不负责高光发现 | [官网](https://runwayml.com/product) / [API](https://docs.dev.runwayml.com/)                                                             |
| 剪映/CapCut      | 模板生态、中文口播、字幕、自动构图和平台语境            | 低     | 完整剪辑流程缺少通用公开 API         | [剪映](https://www.jianying.com/) / [CapCut](https://www.capcut.com/tools/long-video-to-shorts)                                          |
| 度加             | 中文热点、文案成片、高光剪辑、百家号生态                | 低     | 偏资讯和百度生态                     | [官网](https://aigc.baidu.com/)                                                                                                          |
| 快影             | 快手热点、模板剪同款、移动端生产                        | 低     | 同质化风险，专业与 API 能力有限      | [官网](https://www.kuaishou.com/kuaiying)                                                                                                |
| 万兴喵影/Filmora | 长视频切短、病毒度排序、传统时间线精修                  | 中低   | 自动化和企业管线集成较弱             | [Smart Short Clips](https://filmora.wondershare.com/long-video-to-short-video.html)                                                      |

## 开源和基础服务

| 层级     | 推荐                             | 用途                             | 许可证注意                                     |
| -------- | -------------------------------- | -------------------------------- | ---------------------------------------------- |
| 媒体底座 | FFmpeg/ffprobe                   | 探针、转码、滤镜、封装、QA       | 默认 LGPL；启用 GPL/nonfree 组件会改变分发条件 |
| ASR      | faster-whisper、WhisperX、FunASR | 多语转写、词级对齐、中文和说话人 | 框架许可不自动覆盖全部模型权重                 |
| 镜头检测 | PySceneDetect、TransNet V2       | 硬切/渐变和学习式边界            | BSD-3 / MIT                                    |
| 裁切跟踪 | MediaPipe、OpenCV、SAM2          | 人脸/姿态/主体轨迹和智能横转竖   | Apache-2.0；SAM2 成本较高                      |
| 检索评分 | OpenCLIP、VideoMAE               | B-roll 语义检索和视觉特征        | 权重和训练数据需单独复核                       |
| 字幕     | libass/ASS                       | 逐词高亮、描边和烧录             | libass ISC；字体另行授权                       |
| 渲染     | FFmpeg、Remotion                 | 确定性渲染、动态图形和预览       | Remotion 是特殊商业许可，不等同于宽松开源      |
| 质量     | ffprobe、libvmaf                 | 媒体一致性和编码质量             | VMAF 不能判断内容质量                          |

应避免直接用于闭源商业产品的默认选项：开源 Wav2Lip 权重仅限研究/个人用途；XTTS 权重有商业限制；Piper 当前维护版为 GPL-3.0。引入任何模型时维护“代码、权重、训练数据、输出条款”四层清单。

## StoryCut 组合的 10 项核心能力

1. 多模态候选发现，而不是只靠转写关键词。
2. Hook、Clarity、Payoff、Standalone 等可解释分项评分。
3. 自然语言指定主题、人物、时间范围、时长和平台。
4. 只抽取 Hook 类型、故事节点、镜头分布和节奏曲线的结构 Manifest。
5. 可编辑的词级转写时间线和停顿/口头禅控制。
6. 区分口播、访谈、屏幕演示、商品和运动的自动构图。
7. 品牌模板与逐资产授权台账。
8. 用户素材优先、授权素材其次、生成式 B-roll 最后的素材路由。
9. 事实、语义、版权、身份、字幕和技术质量的人审闸门。
10. Manifest 版本与真实留存/转化关联的反馈闭环。

## 官方合规来源

- [中国著作权法](https://www.gov.cn/guoqing/2021-10/29/content_5647633.htm)
- [中国民法典](https://www.gov.cn/xinwen/2020-06/01/content_5516649.htm)
- [互联网信息服务深度合成管理规定](https://www.cac.gov.cn/2022-12/11/c_1672221949354811.htm)
- [生成式人工智能服务管理暂行办法](https://www.cac.gov.cn/2023-07/13/c_1690898327029107.htm)
- [人工智能生成合成内容标识办法](https://www.cac.gov.cn/2025-03/14/c_1743654684782215.htm)
- [个人信息保护法](https://www.cac.gov.cn/2021-08/20/c_1631050028355286.htm)
- [YouTube 创收政策](https://support.google.com/youtube/answer/1311392?hl=zh-Hans)
- [YouTube AI 披露](https://support.google.com/youtube/answer/14328491?hl=zh-Hans)
- [TikTok AI 内容规则](https://support.tiktok.com/en/using-tiktok/creating-videos/ai-generated-content)
- [抖音开放平台](https://open.douyin.com/platform/resource/docs)

平台规则、许可证和价格会变化；商业上线前以当前官方文本为准。
