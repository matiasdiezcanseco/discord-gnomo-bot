/** Preserve the established fallback; explicit OPENAI_MODEL always wins. */
export const DEFAULT_OPENAI_MODEL = 'gpt-4o-mini'

/** Cheapest GPT Image model; explicit OPENAI_IMAGE_MODEL always wins. */
export const DEFAULT_OPENAI_IMAGE_MODEL = 'gpt-image-1-mini'

/**
 * Realtime voice model: OpenAI's replacement for gpt-4o-mini-tts/tts-1, which shut down on
 * 2027-01-06. Explicit OPENAI_SPEECH_MODEL always wins, but it must be a Realtime model.
 */
export const DEFAULT_OPENAI_SPEECH_MODEL = 'gpt-realtime-2.1-mini'
/** One of the two voices OpenAI recommends for best quality (marin, cedar). */
export const DEFAULT_OPENAI_SPEECH_VOICE = 'cedar'
/** Fish Audio's recommended production TTS model; explicit FISH_AUDIO_MODEL always wins. */
export const DEFAULT_FISH_AUDIO_MODEL = 's2.1-pro'

export const MAX_VOICE_CONNECT_TIMEOUT_MS = 15000

/**
 * External calls (tool calls plus their provider/platform subcalls) per invocation. Greeting the
 * people in a call takes members, voice state, the speech cooldown, the provider and playback;
 * the former 8 ran out before playback.
 */
export const DEFAULT_MAX_EXTERNAL_CALLS = 16

/** One poll per requester per window; POLL_COOLDOWN_SECONDS overrides it. */
export const DEFAULT_POLL_COOLDOWN_SECONDS = 600
