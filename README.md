# bosonai-tts-try

一个用来体验 **Boson AI Higgs Audio v3 TTS** 的小 demo。

前端输入一段诉求 → 后端调用 OpenAI-compatible 的 Chat 模型，把回复拆成若干带 **emotion tag** 的片段 → 再逐段（或整段）调用 Boson TTS 合成语音，在网页里直接试听。

> 写这个仓库主要是为了实测 Boson TTS 的真实表现，下面的 [体验小结](#体验小结) 是我自己用下来的主观感受。

## 技术栈

- 前端：React 18 + Vite + TypeScript，`lucide-react` 图标
- 后端：Express 5 + `zod` 校验
- 模型：
  - 文本分镜：任意 OpenAI-compatible Chat Completion（默认尝试 `gpt-4o-mini`）
  - 语音合成：Boson `higgs-audio-v3-tts`

## 工作流程

```
用户输入
  │
  ▼
POST /api/generate   ──►  Chat 模型输出 { segments: [{ emotion, content }] }
  │                       emotion 严格从 20 个预设标签里选
  ▼
POST /api/tts        ──►  单段：<|emotion:xxx|>content   → Boson TTS → 音频 Blob
POST /api/tts/full   ──►  整段：多段拼接一次合成        → Boson TTS → 音频 Blob
```

可用的 emotion 标签（共 20 个）：`enthusiasm` / `contentment` / `contemplation` / `surprise` / `anger` / `fear` / `sadness` / `elation` / `amusement` / `determination` / `pride` / `affection` / `relief` / `confusion` / `awe` / `longing` / `arousal` / `disgust` / `bitterness` / `shame` / `helplessness`。

预设音色：`chloe` / `eleanor` / `jake` / `marcus` / `nora` / `oliver`。

## 环境变量

复制 `.env.example` 为 `.env`，至少填：

```bash
BOSON_API_KEY=...        # Boson AI API Key
OPENAI_BASE_URL=...      # OpenAI-compatible 接口地址，如 https://api.openai.com/v1
OPENAI_API_KEY=...
```

可选项：

```bash
OPENAI_MODEL=gpt-4o-mini
BOSON_TTS_BASE_URL=https://api.boson.ai
BOSON_TTS_MODEL=higgs-audio-v3-tts
BOSON_TTS_VOICE=jake
BOSON_TTS_FORMAT=mp3
PORT=8787
```

## 运行

```bash
npm install
npm run dev
```

`npm run dev` 会同时拉起后端 API（默认 `127.0.0.1:8787`）和 Vite 前端，浏览器打开 Vite 输出的地址（默认 `http://127.0.0.1:5173`）即可。

## API

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `POST` | `/api/generate` | 根据用户输入生成 `{ segments: [{ emotion, content }] }` |
| `POST` | `/api/tts` | 把单段拼成 `<\|emotion:xxx\|>content`，返回音频 Blob，适合单段试听 |
| `POST` | `/api/tts/full` | 把所有片段拼成带多个 emotion tag 的 input，一次合成，适合完整连续播放 |
| `GET` | `/api/health` | 返回默认音色、可用音色与 emotion 列表 |

## 体验小结

这是我实际用下来的主观感受，仅供参考，不代表对模型能力的客观评测：

- **中英文 TTS 整体偏僵硬。** 中文和英文的发音都还算清楚，但语流、停顿和韵律比较机械，长句尤其明显，离「自然真人」还有距离，听久了会有比较强的「机器念稿」感。
- **Emotion 表现不够强。** 虽然提供了 20 种情绪标签，但实际合成出来不同 emotion 之间的差异比较小，情绪的强度和层次感都偏弱。很多情绪标签切换后，听感上区分度并不明显，离「演出来」的情绪表达还有差距。

如果你的场景对自然度和情绪表现力要求很高，建议先用自己的真实文案多试几段再做决定。

## 参考

- https://docs.boson.ai/models/higgs-audio-tts/overview
- https://docs.boson.ai/api-reference/text-to-speech/create-speech
- https://docs.boson.ai/models/higgs-audio-tts/tags
- https://docs.boson.ai/models/higgs-audio-tts/voices
