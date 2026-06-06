export const EMOTION_TAGS = [
  "enthusiasm",
  "contentment",
  "contemplation",
  "surprise",
  "anger",
  "fear",
  "sadness",
  "elation",
  "amusement",
  "determination",
  "pride",
  "affection",
  "relief",
  "confusion",
  "awe",
  "longing",
  "arousal",
  "disgust",
  "bitterness",
  "shame",
  "helplessness"
] as const;

export const PRESET_VOICES = [
  "chloe",
  "eleanor",
  "jake",
  "marcus",
  "nora",
  "oliver"
] as const;

export type EmotionTag = (typeof EMOTION_TAGS)[number];
export type PresetVoice = (typeof PRESET_VOICES)[number];

export type Segment = {
  emotion: EmotionTag;
  content: string;
};

export type GenerateResponse = {
  segments: Segment[];
};
