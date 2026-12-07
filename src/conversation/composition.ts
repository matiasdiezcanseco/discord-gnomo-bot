import type { ConfigService } from '@nestjs/config'
import type { Redis } from 'ioredis'
import { openai } from '@ai-sdk/openai'
import { configuredFacts, enablement, runtimeSettings } from '../modules/config/runtime-settings.js'
import type { Invocation } from '../core/conversation/invocation.js'
import { runtimeAllows } from './runtime-policy.js'
import { browserbaseSearch } from './public-search.js'
import { createConversation, type ConversationPorts } from './harness.js'
import { aiSdkModel } from './ai-sdk-model.js'
import { composeCapabilities } from './capabilities.js'
import { redisClaims } from './redis-claims.js'
import { memberMentions } from './member-mentions.js'
import { bucketCollection } from './collection-content.js'
import { memoryCapabilities, type MemoryDependencies } from './explicit-memory.js'
import { safeReader, type SafeReader } from '../web/safe-reader.js'
import { attachedImages } from './attached-images.js'
import { mediaCapabilities } from './media-library.js'
import { audioCatalog } from './audio-catalog.js'
import { ffmpegAudioConverter } from './audio-upload-converter.js'
import {
  catalogObjectReader,
  s3CatalogStore,
  type CatalogObjectStore,
} from './catalog-object-store.js'
import { ScheduledNotices } from './scheduled-notices.js'
import { aiSdkImages } from './image-generation.js'
import { redisCooldown } from './paid-generation.js'
import { fishAudioSpeech, openaiRealtimeSpeech } from './speech-generation.js'
import type { MemberDirectory } from './member-directory.js'
import type { LiveMembers } from './live-members.js'
import type { HistoryReader } from './channel-history.js'
import type { Reactions } from './reactions.js'
import type { Polls } from './polls.js'
import type { VoicePlaybackDependencies } from './voice-playback.js'

/**
 * Everything that depends on where messages live (Discord or the local console). The rest of the
 * conversation runtime — model, persona, budgets, tools, memory, reminders — is shared verbatim.
 */
export interface ConversationPlatform {
  reactions?(
    authorize: (invocation: Invocation, signal?: AbortSignal) => Promise<boolean>,
  ): Reactions
  polls?(authorize: (invocation: Invocation, signal?: AbortSignal) => Promise<boolean>): Polls
  /** Live requester/bot access to the invocation channel, after deployment policy passed. */
  access(invocation: Invocation, signal?: AbortSignal): Promise<boolean>
  members: MemberDirectory
  live: LiveMembers
  voicePlayback?: VoicePlaybackDependencies
  history(
    authorize: (invocation: Invocation, signal?: AbortSignal) => Promise<boolean>,
    cacheEnabled: boolean,
  ): HistoryReader
}

export interface RuntimeComposition {
  platform: ConversationPlatform
  config: ConfigService
  redis: Redis | null
  clock?: ConversationPorts['clock']
  trace?: ConversationPorts['trace']
  model?: ConversationPorts['model']
  web?: SafeReader
  memory?: MemoryDependencies
  /** Defaults to the S3-compatible bucket from BUCKET_NAME/AWS_* configuration. */
  mediaStore?: CatalogObjectStore
}

export function composeRuntimeConversation({
  platform,
  config,
  redis,
  trace,
  clock,
  model,
  web = safeReader(),
  memory,
  mediaStore = s3CatalogStore((key) => config.get<string>(key)),
}: RuntimeComposition) {
  const settings = runtimeSettings(config)
  // The environment promises; what was actually connected decides.
  const on = enablement({
    ...configuredFacts(config),
    redis: !!redis,
    database: !!memory,
    mediaBucket: !!mediaStore,
  })
  // Every tool in the catalog is permitted by its own definition, so authorization is only
  // about where and who: deployment policy, then fresh platform access.
  const authorize: ConversationPorts['authorize'] = async (invocation, _tool, signal) => {
    signal?.throwIfAborted()
    if (!runtimeAllows(config, invocation)) return false
    // Fresh platform data; model arguments never participate in this lookup.
    return platform.access(invocation, signal)
  }
  // With durable memory enabled, never retain history pages that may contain old memory replies.
  const history = platform.history(
    (invocation, signal) => authorize(invocation, undefined, signal),
    !memory,
  )
  const loadImages: NonNullable<ConversationPorts['loadImages']> = async (context) =>
    attachedImages(web)({
      ...context,
      external: async (work) => {
        if (!(await authorize(context.invocation, undefined, context.signal)))
          throw new Error('permission revoked')
        return context.external(work)
      },
    })
  const reauthorize = (invocation: Invocation, signal?: AbortSignal) =>
    authorize(invocation, undefined, signal)
  const { fish } = settings.speech
  const speechGenerator =
    settings.speech.provider === 'fish' && fish.apiKey && fish.voiceId
      ? fishAudioSpeech({ apiKey: fish.apiKey, voiceId: fish.voiceId, model: fish.model })
      : settings.openaiApiKey
        ? openaiRealtimeSpeech({
            apiKey: settings.openaiApiKey,
            model: settings.speech.model,
            voice: settings.speech.voice,
          })
        : undefined
  const audio = audioCatalog(
    on.audio.enabled && memory && mediaStore
      ? {
          pool: memory.pool,
          embedding: memory.embedding,
          store: mediaStore,
          read: catalogObjectReader(mediaStore),
          ownerId: settings.memoryOwnerId,
          upload: { ...settings.audioUpload, read: web.read, convert: ffmpegAudioConverter() },
        }
      : undefined,
    reauthorize,
  )
  return createConversation({
    loadImages,
    loadContext: async (context) => history(context, 30),
    model: model ?? aiSdkModel(openai(settings.model), 1500, settings.reasoningEffort),
    catalog: composeCapabilities({
      collection: bucketCollection(settings.collectionUrl),
      members: platform.members,
      history,
      reactions: platform.reactions?.(reauthorize),
      polls: {
        polls: platform.polls?.(reauthorize),
        cooldown: redis
          ? redisCooldown(redis, settings.pollCooldownSeconds, 'gnomo:poll-quota:v1')
          : undefined,
        cooldownSeconds: settings.pollCooldownSeconds,
      },
      search: browserbaseSearch(settings.searchApiKey),
      live: platform.live,
      web,
      memory: memoryCapabilities(
        on.memory.enabled ? memory : undefined,
        settings.memoryOwnerId,
        reauthorize,
      ),
      media: mediaCapabilities(
        on.media.enabled && memory && mediaStore
          ? { pool: memory.pool, embedding: memory.embedding, store: mediaStore, loadImages }
          : undefined,
        settings.memoryOwnerId,
        reauthorize,
      ),
      audio,
      notices: on.reminders.enabled && redis ? new ScheduledNotices(redis) : undefined,
      voicePlayback:
        platform.voicePlayback && redis
          ? {
              ...platform.voicePlayback,
              savedCooldown: audio.findSavedAudio
                ? redisCooldown(
                    redis,
                    settings.savedAudioCooldownSeconds,
                    'gnomo:saved-audio-quota:v1',
                  )
                : undefined,
            }
          : undefined,
      images:
        on.images.enabled && redis
          ? {
              generator: aiSdkImages(openai.image(settings.image.model), settings.image.quality),
              cooldown: redisCooldown(redis, 3600, 'gnomo:image-quota:v1'),
            }
          : undefined,
      speech:
        on.speech.enabled && redis && speechGenerator
          ? {
              generator: speechGenerator,
              cooldown: redisCooldown(
                redis,
                settings.speech.cooldownMinutes * 60,
                'gnomo:speech-quota:v1',
              ),
              cooldownMinutes: settings.speech.cooldownMinutes,
            }
          : undefined,
    }),
    allowedUserMentions: memberMentions(platform.members),
    trace,
    // Opt-in: request/reply text (redacted, truncated) in traces for debugging.
    traceContent: settings.logContent,
    clock,
    concurrency: settings.concurrency,
    timeoutMs: settings.timeoutMs,
    maxExternalCalls: settings.maxExternalCalls,
    synthesisTimeoutMs: settings.synthesisTimeoutMs,
    claim: redis
      ? redisClaims(redis)
      : async () => {
          throw new Error('Redis unavailable')
        },
    authorize,
    // Discovery needs no second platform lookup: the invocation was authorized before the loop.
    discover: async () => true,
    // Delivery is bound to the originating message by the sole receiver.
    reply: async () => {
      throw new Error('Origin reply transport required')
    },
  })
}
