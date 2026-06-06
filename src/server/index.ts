import "dotenv/config";

import express, { type Request, type Response } from "express";
import { z } from "zod";
import {
  EMOTION_TAGS,
  PRESET_VOICES,
  type EmotionTag,
  type GenerateResponse,
  type Segment
} from "../shared/types";

const app = express();
const port = Number(process.env.PORT ?? 8787);

app.use(express.json({ limit: "1mb" }));

const emotionSchema = z.enum(EMOTION_TAGS);
const voiceSchema = z.string().trim().min(1).max(120);

const generateRequestSchema = z.object({
  prompt: z.string().trim().min(1).max(4000)
});

const segmentSchema = z.object({
  emotion: emotionSchema,
  content: z.string().trim().min(1).max(800)
});

const ttsRequestSchema = z.object({
  emotion: emotionSchema,
  content: z.string().trim().min(1).max(5000),
  voice: voiceSchema.optional()
});

const fullTtsRequestSchema = z.object({
  segments: z.array(segmentSchema).min(1).max(8),
  voice: voiceSchema.optional()
});

const segmentResponseSchema = z.object({
  segments: z.array(segmentSchema).min(1).max(8)
});

type ChatCompletionResponse = {
  choices?: Array<{
    message?: {
      content?: string | null;
    };
  }>;
  error?: {
    message?: string;
  };
};

type ChatCompletionResult =
  | {
      ok: true;
      content: string;
    }
  | {
      ok: false;
      message: string;
      status: number;
    };

function requireEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`缺少环境变量 ${name}`);
  }
  return value;
}

function openAiChatCompletionsUrl(): string {
  const baseUrl = requireEnv("OPENAI_BASE_URL").replace(/\/+$/, "");
  if (baseUrl.endsWith("/chat/completions")) {
    return baseUrl;
  }
  if (baseUrl.endsWith("/v1")) {
    return `${baseUrl}/chat/completions`;
  }
  return `${baseUrl}/v1/chat/completions`;
}

function bosonSpeechUrl(): string {
  const baseUrl = (process.env.BOSON_TTS_BASE_URL ?? "https://api.boson.ai").replace(
    /\/+$/,
    ""
  );
  return `${baseUrl}/v1/audio/speech`;
}

function openAiModelCandidates(): string[] {
  const configuredModel = process.env.OPENAI_MODEL?.trim();
  if (configuredModel) {
    return [configuredModel];
  }
  return ["gpt-4o-mini", "deepseek-v4-flash", "deepseek-v4-pro"];
}

function shouldRetryWithNextModel(message: string): boolean {
  const lower = message.toLowerCase();
  return lower.includes("model") || lower.includes("模型");
}

function shouldRetryWithoutJsonMode(message: string): boolean {
  const lower = message.toLowerCase();
  return lower.includes("response_format") || lower.includes("json_object");
}

function parseJsonObject(raw: string): unknown {
  const trimmed = raw.trim();
  const withoutFence = trimmed
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  try {
    return JSON.parse(withoutFence);
  } catch {
    const start = withoutFence.indexOf("{");
    const end = withoutFence.lastIndexOf("}");
    if (start >= 0 && end > start) {
      return JSON.parse(withoutFence.slice(start, end + 1));
    }
    throw new Error("模型没有返回合法 JSON");
  }
}

function normalizeSegments(value: unknown): Segment[] {
  const parsed = segmentResponseSchema.safeParse(value);
  if (parsed.success) {
    return parsed.data.segments;
  }

  const rawSegments =
    typeof value === "object" && value !== null && Array.isArray((value as GenerateResponse).segments)
      ? (value as GenerateResponse).segments
      : [];

  const normalized = rawSegments
    .map((item): Segment | null => {
      if (typeof item !== "object" || item === null) {
        return null;
      }
      const maybeEmotion = String((item as Partial<Segment>).emotion ?? "").trim();
      const content = String((item as Partial<Segment>).content ?? "").trim();
      if (!content) {
        return null;
      }
      const emotion = EMOTION_TAGS.includes(maybeEmotion as EmotionTag)
        ? (maybeEmotion as EmotionTag)
        : "contentment";
      return {
        emotion,
        content: content.slice(0, 800)
      };
    })
    .filter((item): item is Segment => item !== null)
    .slice(0, 8);

  if (normalized.length === 0) {
    throw new Error("模型返回的 segments 为空或格式不正确");
  }

  return normalized;
}

async function generateSegments(prompt: string): Promise<Segment[]> {
  const openAiKey = requireEnv("OPENAI_API_KEY");
  const emotionList = EMOTION_TAGS.join(", ");

  const systemPrompt = [
    "你是一个适合 TTS 的中文对话回复与分镜助手。",
    "请根据用户输入生成一段自然、可朗读的回复，并拆成 2 到 6 个情绪片段。",
    `每个 emotion 必须严格从这个列表选择：${emotionList}。`,
    "content 只写要朗读的正文，不要包含 emotion tag、Markdown、编号、JSON 字符串或解释。",
    "输出必须是 JSON object，格式为 {\"segments\":[{\"emotion\":\"contentment\",\"content\":\"...\"}]}。"
  ].join("\n");

  const messages: Array<{ role: "system" | "user"; content: string }> = [
    { role: "system", content: systemPrompt },
    { role: "user", content: prompt }
  ];

  let lastError = "OpenAI-compatible API 请求失败";
  const configuredModel = Boolean(process.env.OPENAI_MODEL?.trim());

  for (const model of openAiModelCandidates()) {
    for (const jsonMode of [true, false]) {
      const result = await requestChatCompletion({
        openAiKey,
        model,
        messages,
        jsonMode
      });

      if (result.ok) {
        return normalizeSegments(parseJsonObject(result.content));
      }

      lastError = result.message;
      if (!jsonMode || !shouldRetryWithoutJsonMode(result.message)) {
        break;
      }
    }

    if (configuredModel || !shouldRetryWithNextModel(lastError)) {
      break;
    }
  }

  throw new Error(lastError);
}

async function requestChatCompletion({
  openAiKey,
  model,
  messages,
  jsonMode
}: {
  openAiKey: string;
  model: string;
  messages: Array<{ role: "system" | "user"; content: string }>;
  jsonMode: boolean;
}): Promise<ChatCompletionResult> {
  const response = await fetch(openAiChatCompletionsUrl(), {
    method: "POST",
    headers: {
      Authorization: `Bearer ${openAiKey}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      model,
      temperature: 0.75,
      ...(jsonMode ? { response_format: { type: "json_object" } } : {}),
      messages
    })
  });

  const data = (await response.json().catch(() => ({}))) as ChatCompletionResponse;
  if (!response.ok) {
    return {
      ok: false,
      status: response.status,
      message: data.error?.message ?? `OpenAI-compatible API 请求失败：${response.status}`
    };
  }

  const content = data.choices?.[0]?.message?.content;
  if (!content) {
    return {
      ok: false,
      status: response.status,
      message: "OpenAI-compatible API 没有返回 message.content"
    };
  }

  return {
    ok: true,
    content
  };
}

function contentTypeForFormat(format: string): string {
  switch (format) {
    case "wav":
      return "audio/wav";
    case "aac":
      return "audio/aac";
    case "flac":
      return "audio/flac";
    case "opus":
      return "audio/ogg";
    case "pcm":
      return "audio/L16";
    case "mp3":
    default:
      return "audio/mpeg";
  }
}

function selectedVoice(voice?: string): string {
  const envVoice = voiceSchema.safeParse(process.env.BOSON_TTS_VOICE);
  return voice ?? (envVoice.success ? envVoice.data : "jake");
}

function segmentToTaggedInput(segment: Segment): string {
  return `<|emotion:${segment.emotion}|>${segment.content}`;
}

async function synthesizeSpeech(input: string, voice?: string): Promise<{
  audio: Buffer;
  contentType: string;
}> {
  const bosonKey = requireEnv("BOSON_API_KEY");
  const model = process.env.BOSON_TTS_MODEL?.trim() || "higgs-audio-v3-tts";
  const responseFormat = process.env.BOSON_TTS_FORMAT?.trim() || "mp3";

  if (input.length > 5000) {
    throw new Error("TTS input 超过 5000 字符");
  }

  const response = await fetch(bosonSpeechUrl(), {
    method: "POST",
    headers: {
      Authorization: `Bearer ${bosonKey}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      input,
      model,
      voice: selectedVoice(voice),
      response_format: responseFormat
    })
  });

  if (!response.ok) {
    const text = await response.text().catch(() => "");
    throw new Error(text || `Boson TTS 请求失败：${response.status}`);
  }

  return {
    audio: Buffer.from(await response.arrayBuffer()),
    contentType: response.headers.get("content-type") || contentTypeForFormat(responseFormat)
  };
}

function sendAudio(res: Response, audio: Buffer, contentType: string): void {
  res.setHeader("Content-Type", contentType);
  res.setHeader("Cache-Control", "no-store");
  res.send(audio);
}

app.get("/api/health", (_req: Request, res: Response) => {
  res.json({
    ok: true,
    defaultVoice: process.env.BOSON_TTS_VOICE?.trim() || "jake",
    voices: PRESET_VOICES,
    emotions: EMOTION_TAGS
  });
});

app.post("/api/generate", async (req: Request, res: Response) => {
  try {
    const { prompt } = generateRequestSchema.parse(req.body);
    const segments = await generateSegments(prompt);
    res.json({ segments } satisfies GenerateResponse);
  } catch (error) {
    const message = error instanceof Error ? error.message : "生成失败";
    res.status(400).json({ error: message });
  }
});

app.post("/api/tts", async (req: Request, res: Response) => {
  try {
    const { emotion, content, voice } = ttsRequestSchema.parse(req.body);
    const { audio, contentType } = await synthesizeSpeech(
      segmentToTaggedInput({ emotion, content }),
      voice
    );
    sendAudio(res, audio, contentType);
  } catch (error) {
    const message = error instanceof Error ? error.message : "TTS 生成失败";
    res.status(400).json({ error: message });
  }
});

app.post("/api/tts/full", async (req: Request, res: Response) => {
  try {
    const { segments, voice } = fullTtsRequestSchema.parse(req.body);
    const input = segments.map(segmentToTaggedInput).join("\n");
    const { audio, contentType } = await synthesizeSpeech(input, voice);
    sendAudio(res, audio, contentType);
  } catch (error) {
    const message = error instanceof Error ? error.message : "TTS 生成失败";
    res.status(400).json({ error: message });
  }
});

app.listen(port, "127.0.0.1", () => {
  console.log(`API server listening on http://127.0.0.1:${port}`);
});
