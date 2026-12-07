import { searchCapabilities, type PublicSearch } from './public-search.js'
import { z } from 'zod'
import { Catalog, defineCapability } from './catalog.js'
import { memberCapabilities } from './member-capabilities.js'
import type { MemberDirectory } from './member-directory.js'
import { messagesHistory, type HistoryReader } from './channel-history.js'
import { collectionCapabilities, type CollectionSource } from './collection-content.js'
import { memoryCapabilities } from './explicit-memory.js'
import { mediaCapabilities } from './media-library.js'
import { audioCatalog } from './audio-catalog.js'
import { webRead } from './web-read.js'
import { safeReader, type SafeReader } from '../web/safe-reader.js'
import { presenceCapability, voiceCapability, type LiveMembers } from './live-members.js'
import { reminderCapability } from './reminders.js'
import type { ScheduledNotices } from './scheduled-notices.js'
import { imageCapability, type ImageGenerator } from './image-generation.js'
import type { RequesterCooldown } from './paid-generation.js'
import { speechCapability, type SpeechGenerator } from './speech-generation.js'
import { reactionCapabilities, type Reactions } from './reactions.js'
import { pollCapabilities, type Polls } from './polls.js'
import { voicePlayCapability, type VoicePlaybackDependencies } from './voice-playback.js'

/**
 * Single composition point. A capability module owns its whole definition (identity, effect,
 * label, wording); adding one means exporting it here, never editing the loop.
 */
export interface CapabilityDependencies {
  collection?: CollectionSource
  members?: MemberDirectory
  history?: HistoryReader
  reactions?: Reactions
  polls?: { polls?: Polls; cooldown?: RequesterCooldown; cooldownSeconds?: number }
  search?: PublicSearch
  live?: Partial<LiveMembers>
  web?: SafeReader
  memory?: ReturnType<typeof memoryCapabilities>
  media?: ReturnType<typeof mediaCapabilities>
  audio?: ReturnType<typeof audioCatalog>
  notices?: ScheduledNotices
  images?: { generator?: ImageGenerator; cooldown?: RequesterCooldown }
  speech?: { generator?: SpeechGenerator; cooldown?: RequesterCooldown; cooldownMinutes?: number }
  voicePlayback?: VoicePlaybackDependencies & { savedCooldown?: RequesterCooldown }
  extensions?: import('./catalog.js').Capability[]
}
export function composeCapabilities({
  collection,
  members,
  history,
  reactions,
  polls,
  search,
  live,
  web = safeReader(),
  memory,
  media,
  audio = audioCatalog(),
  notices,
  images,
  speech,
  voicePlayback,
  extensions = [],
}: CapabilityDependencies = {}) {
  const canPlayGenerated = !!speech?.generator && !!speech.cooldown
  const savedAudio =
    audio.findSavedAudio && voicePlayback?.savedCooldown
      ? { find: audio.findSavedAudio, cooldown: voicePlayback.savedCooldown }
      : undefined
  return new Catalog([
    ...extensions,
    ...reactionCapabilities(reactions),
    ...pollCapabilities(polls?.polls, polls?.cooldown, polls?.cooldownSeconds),
    reminderCapability(notices),
    imageCapability(images?.generator, images?.cooldown),
    speechCapability(speech?.generator, speech?.cooldown, speech?.cooldownMinutes, !!voicePlayback),
    ...(voicePlayback ? [voicePlayCapability(voicePlayback, canPlayGenerated, savedAudio)] : []),
    webRead(web),
    messagesHistory(history),
    ...collectionCapabilities(collection),
    ...searchCapabilities(search),
    ...(memory ?? memoryCapabilities()),
    ...(media ?? mediaCapabilities()),
    ...audio.capabilities,
    ...(members ? memberCapabilities(members) : []),
    ...(live?.presence ? [presenceCapability(live.presence)] : []),
    ...(live?.voice ? [voiceCapability(live.voice)] : []),
    defineCapability({
      name: 'runtime_status',
      description: 'Comprueba la disponibilidad de la conversación autorizada.',
      capability: 'runtime.status',
      scope: 'channel',
      effect: 'read',
      input: z.strictObject({}),
      output: z.strictObject({ status: z.literal('ready'), messageId: z.string() }),
      maxCalls: 1,
      maxResultChars: 200,
      available: async () => true,
      execute: async (_, context) => ({
        status: 'ready' as const,
        messageId: context.invocation.messageId,
      }),
    }),
  ])
}
