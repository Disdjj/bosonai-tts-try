import { AlertCircle, Loader2, Pause, Play, Send, Volume2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import {
  EMOTION_TAGS,
  PRESET_VOICES,
  type GenerateResponse,
  type Segment
} from "./shared/types";

type SegmentView = Segment & {
  audioUrl?: string;
  audioLoading?: boolean;
  audioError?: string;
};

type ApiError = {
  error?: string;
};

type HealthResponse = {
  defaultVoice: string;
  voices: string[];
};

const DEFAULT_PROMPT =
  "请帮我回复一个刚完成产品发布的团队，表达肯定、轻松和一点期待，适合用 TTS 朗读。";

function isGenerateResponse(value: unknown): value is GenerateResponse {
  return (
    typeof value === "object" &&
    value !== null &&
    Array.isArray((value as GenerateResponse).segments) &&
    (value as GenerateResponse).segments.every(
      (item) =>
        typeof item?.content === "string" &&
        EMOTION_TAGS.includes(item.emotion)
    )
  );
}

async function readError(response: Response, fallback: string): Promise<string> {
  const text = await response.text().catch(() => "");
  if (!text) {
    return fallback;
  }
  try {
    const parsed = JSON.parse(text) as ApiError;
    return parsed.error || fallback;
  } catch {
    return text;
  }
}

function emotionLabel(emotion: string): string {
  return `<|emotion:${emotion}|>`;
}

export default function App() {
  const [prompt, setPrompt] = useState(DEFAULT_PROMPT);
  const [voice, setVoice] = useState("jake");
  const [voiceOptions, setVoiceOptions] = useState<string[]>([...PRESET_VOICES]);
  const [segments, setSegments] = useState<SegmentView[]>([]);
  const [isGenerating, setIsGenerating] = useState(false);
  const [playingTarget, setPlayingTarget] = useState<"full" | number | null>(null);
  const [fullAudioUrl, setFullAudioUrl] = useState<string | undefined>();
  const [fullAudioLoading, setFullAudioLoading] = useState(false);
  const [fullAudioError, setFullAudioError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const objectUrlsRef = useRef<string[]>([]);

  useEffect(() => {
    const audio = new Audio();
    audioRef.current = audio;

    const handleEnded = () => setPlayingTarget(null);
    audio.addEventListener("ended", handleEnded);

    return () => {
      audio.pause();
      audio.removeEventListener("ended", handleEnded);
      objectUrlsRef.current.forEach((url) => URL.revokeObjectURL(url));
      objectUrlsRef.current = [];
    };
  }, []);

  useEffect(() => {
    void fetch("/api/health")
      .then((response) => response.json())
      .then((json: HealthResponse) => {
        const options = Array.from(new Set([...json.voices, json.defaultVoice].filter(Boolean)));
        if (options.length > 0) {
          setVoiceOptions(options);
        }
        if (json.defaultVoice) {
          setVoice(json.defaultVoice);
        }
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    clearAudioCache();
    setSegments((current) =>
      current.map(({ audioUrl: _audioUrl, audioLoading: _audioLoading, audioError: _audioError, ...item }) => item)
    );
  }, [voice]);

  function clearAudioCache() {
    audioRef.current?.pause();
    setPlayingTarget(null);
    objectUrlsRef.current.forEach((url) => URL.revokeObjectURL(url));
    objectUrlsRef.current = [];
    setFullAudioUrl(undefined);
    setFullAudioLoading(false);
    setFullAudioError(null);
  }

  async function handleGenerate() {
    const trimmedPrompt = prompt.trim();
    if (!trimmedPrompt || isGenerating) {
      return;
    }

    setIsGenerating(true);
    setError(null);
    clearAudioCache();
    setSegments([]);

    try {
      const response = await fetch("/api/generate", {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({ prompt: trimmedPrompt })
      });

      const json = (await response.json().catch(() => null)) as unknown;
      if (!response.ok) {
        throw new Error(
          typeof json === "object" && json !== null && "error" in json
            ? String((json as ApiError).error)
            : "生成失败"
        );
      }
      if (!isGenerateResponse(json)) {
        throw new Error("后端返回格式不正确");
      }

      setSegments(json.segments);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "生成失败");
    } finally {
      setIsGenerating(false);
    }
  }

  async function loadFullAudio(): Promise<string> {
    if (fullAudioUrl) {
      return fullAudioUrl;
    }

    setFullAudioLoading(true);
    setFullAudioError(null);

    try {
      const response = await fetch("/api/tts/full", {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          segments: segments.map(({ emotion, content }) => ({ emotion, content })),
          voice
        })
      });

      if (!response.ok) {
        throw new Error(await readError(response, "整段 TTS 生成失败"));
      }

      const blob = await response.blob();
      const audioUrl = URL.createObjectURL(blob);
      objectUrlsRef.current.push(audioUrl);
      setFullAudioUrl(audioUrl);
      setFullAudioLoading(false);
      return audioUrl;
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : "整段 TTS 生成失败";
      setFullAudioLoading(false);
      setFullAudioError(message);
      throw caught;
    }
  }

  async function loadAudio(index: number): Promise<string> {
    const segment = segments[index];
    if (segment.audioUrl) {
      return segment.audioUrl;
    }

    setSegments((current) =>
      current.map((item, itemIndex) =>
        itemIndex === index ? { ...item, audioLoading: true, audioError: undefined } : item
      )
    );

    try {
      const response = await fetch("/api/tts", {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          emotion: segment.emotion,
          content: segment.content,
          voice
        })
      });

      if (!response.ok) {
        throw new Error(await readError(response, "TTS 生成失败"));
      }

      const blob = await response.blob();
      const audioUrl = URL.createObjectURL(blob);
      objectUrlsRef.current.push(audioUrl);

      setSegments((current) =>
        current.map((item, itemIndex) =>
          itemIndex === index ? { ...item, audioUrl, audioLoading: false } : item
        )
      );

      return audioUrl;
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : "TTS 生成失败";
      setSegments((current) =>
        current.map((item, itemIndex) =>
          itemIndex === index ? { ...item, audioLoading: false, audioError: message } : item
        )
      );
      throw caught;
    }
  }

  async function handlePlay(index: number) {
    const audio = audioRef.current;
    if (!audio) {
      return;
    }

    if (playingTarget === index && !audio.paused) {
      audio.pause();
      setPlayingTarget(null);
      return;
    }

    try {
      const audioUrl = await loadAudio(index);
      audio.pause();
      audio.src = audioUrl;
      await audio.play();
      setPlayingTarget(index);
    } catch {
      setPlayingTarget(null);
    }
  }

  async function handlePlayFull() {
    const audio = audioRef.current;
    if (!audio || segments.length === 0) {
      return;
    }

    if (playingTarget === "full" && !audio.paused) {
      audio.pause();
      setPlayingTarget(null);
      return;
    }

    try {
      const audioUrl = await loadFullAudio();
      audio.pause();
      audio.src = audioUrl;
      await audio.play();
      setPlayingTarget("full");
    } catch {
      setPlayingTarget(null);
    }
  }

  return (
    <div className="app-shell">
      <aside className="composer-panel">
        <div className="brand-row">
          <div className="brand-mark">
            <Volume2 aria-hidden="true" size={22} />
          </div>
          <div>
            <h1>Boson AI TTS Demo</h1>
            <p>结构化回复 + emotion tag 连贯播放</p>
          </div>
        </div>

        <label className="field-label" htmlFor="prompt">
          用户输入
        </label>
        <textarea
          id="prompt"
          value={prompt}
          onChange={(event) => setPrompt(event.target.value)}
          placeholder="输入你想让模型回复的内容"
          rows={9}
        />

        <div className="control-row">
          <div className="select-wrap">
            <label className="field-label" htmlFor="voice">
              Voice
            </label>
            <select
              id="voice"
              value={voice}
              onChange={(event) => setVoice(event.target.value)}
            >
              {voiceOptions.map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </select>
          </div>
          <button className="primary-action" type="button" onClick={handleGenerate} disabled={isGenerating}>
            {isGenerating ? <Loader2 className="spin" aria-hidden="true" size={18} /> : <Send aria-hidden="true" size={18} />}
            <span>{isGenerating ? "生成中" : "生成回复"}</span>
          </button>
        </div>

        {error ? (
          <div className="error-box" role="alert">
            <AlertCircle aria-hidden="true" size={18} />
            <span>{error}</span>
          </div>
        ) : null}
      </aside>

      <main className="result-panel">
        <div className="result-heading">
          <div>
            <span className="section-kicker">Segments</span>
            <h2>情绪片段</h2>
          </div>
          <span className="count-pill">{segments.length} 项</span>
        </div>

        {segments.length === 0 ? (
          <div className="empty-state">
            <Volume2 aria-hidden="true" size={26} />
            <p>生成后会在这里显示可播放的 emotion 片段。</p>
          </div>
        ) : (
          <>
            <div className="full-player">
              <button
                className="full-play-button"
                type="button"
                onClick={() => void handlePlayFull()}
                disabled={fullAudioLoading}
              >
                {fullAudioLoading ? (
                  <Loader2 className="spin" aria-hidden="true" size={18} />
                ) : playingTarget === "full" ? (
                  <Pause aria-hidden="true" size={18} />
                ) : (
                  <Play aria-hidden="true" size={18} />
                )}
                <span>{fullAudioLoading ? "合成中" : playingTarget === "full" ? "暂停完整内容" : "播放完整内容"}</span>
              </button>
              {fullAudioError ? <span className="inline-error">{fullAudioError}</span> : null}
            </div>

            <ol className="segment-list">
              {segments.map((segment, index) => {
                const isPlaying = playingTarget === index;
                return (
                  <li className="segment-item" key={`${segment.emotion}-${index}`}>
                    <div className="segment-meta">
                      <code>{emotionLabel(segment.emotion)}</code>
                      <span>#{index + 1}</span>
                    </div>
                    <p>{segment.content}</p>
                    <div className="segment-actions">
                      <button
                        className="play-button"
                        type="button"
                        title={isPlaying ? "暂停" : "播放"}
                        aria-label={`${isPlaying ? "暂停" : "播放"}第 ${index + 1} 段`}
                        onClick={() => void handlePlay(index)}
                        disabled={segment.audioLoading}
                      >
                        {segment.audioLoading ? (
                          <Loader2 className="spin" aria-hidden="true" size={18} />
                        ) : isPlaying ? (
                          <Pause aria-hidden="true" size={18} />
                        ) : (
                          <Play aria-hidden="true" size={18} />
                        )}
                      </button>
                      {segment.audioError ? <span className="inline-error">{segment.audioError}</span> : null}
                    </div>
                  </li>
                );
              })}
            </ol>
          </>
        )}
      </main>
    </div>
  );
}
