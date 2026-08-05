# StoryCut 字幕动画适配

核验日期：2026-07-29。

## 公开来源

- 官方 Agent Skill：[`remotion-dev/skills` 的 `remotion-captions`](https://github.com/remotion-dev/skills/tree/main/skills/remotion-captions)
- 官方 API：[`@remotion/captions`](https://www.remotion.dev/docs/captions/api)
- TikTok 分页：[`createTikTokStyleCaptions()`](https://www.remotion.dev/docs/captions/create-tiktok-style-captions)
- Agent Skill 安装器：[`vercel-labs/skills`](https://github.com/vercel-labs/skills)

项目安装位置：`.agents/skills/remotion-captions/`。

许可证边界：`@remotion/captions` 是 MIT；`vercel-labs/skills` 是 MIT。`remotion-dev/skills` 分发仓库未提供清晰独立 LICENSE，因此 StoryCut 只引用并按需加载已安装 Skill，不复制其大段文本。Remotion 渲染本身仍需遵守当前 Remotion 许可证。

## 数据契约

Remotion 适配层使用官方 `Caption`：

```ts
type Caption = {
  text: string;
  startMs: number;
  endMs: number;
  timestampMs: number | null;
  confidence: number | null;
};
```

StoryCut Manifest 仍是业务真源。转换时：

- 所有时间为整数毫秒。
- 中文由转写或脚本阶段显式切分 token，不能依赖英文空格分词。
- 标点附着到前一个词或短语，不单独高亮。
- token 区间采用 `fromMs <= now && toMs > now`。
- 字幕页切换时间和语音停顿对齐，不在半句话中间翻页。

## Remotion 渲染规则

- 使用 `createTikTokStyleCaptions()` 分页，`combineTokensWithinMilliseconds` 从项目配置读取。
- 每页使用独立 `Sequence`，开始帧和持续帧由毫秒换算并取整。
- `Sequence` 内当前帧是局部帧；判断 token 时加回 `page.startMs`。
- 动画只由 `useCurrentFrame()`、`interpolate()` 和 `spring()` 驱动，不使用 CSS animation/transition。
- 字体加载完成后再渲染；超长中文短语必须缩小或重排，不能溢出安全区。
- 使用 `whiteSpace: "pre-wrap"`，显式保留适配器添加的空白。

项目组件：`src/AnimatedCaptions.tsx`。

## FFmpeg/ASS 降级规则

当前环境无法稳定启动 Remotion Headless Chrome 时，可使用 libass：

- `pop-word`：分页事件使用 `\fad`、`\fscx/\fscy` 和 `\t` 弹入；关键词使用强调色。
- `karaoke-sweep`：使用 `\kf` 按 token 时长扫色。
- `soft-rise`：使用 `\move` 和 `\fad` 做短距离上浮。
- `static`：普通 ASS 事件。

ASS 降级不能完全复现单词级弹簧物理。发布报告必须记录实际 renderer，不能宣称两种渲染逐像素一致。

## 预设参数

| preset          |    分页窗口 | 当前词缩放 | 入场         | 退场       |
| --------------- | ----------: | ---------: | ------------ | ---------- |
| `pop-word`      |  800-1000ms |  1.12-1.18 | spring pop   | 80ms fade  |
| `karaoke-sweep` | 1200-1800ms |  1.00-1.06 | 100ms fade   | 100ms fade |
| `soft-rise`     | 1000-1500ms |  1.04-1.08 | 24-36px rise | 120ms fade |
| `static`        | 1200-2000ms |       1.00 | none         | none       |

不要固定官方示例中的 1200ms。中文本地服务视频默认推荐 `pop-word` 900ms；知识口播推荐 `karaoke-sweep` 1400ms；家居氛围内容推荐 `soft-rise` 1200ms。

## QA

逐帧检查每页首帧、弹性最大值、当前词切换边界和末帧；同时检查中文标点、数字、英文品牌词、最长字幕页、安全区、背景对比度以及是否遮挡人脸、手、商品或施工动作。
