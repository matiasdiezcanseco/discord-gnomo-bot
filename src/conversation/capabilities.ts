import { searchCapabilities, type PublicSearch } from './public-search'
import { z } from 'zod'
import { Catalog, defineCapability } from './catalog'
import { memberCapabilities } from './member-capabilities'
import type { MemberDirectory } from './member-directory'
import { messagesHistory, type HistoryReader } from './channel-history'
import { collectionCapabilities, type CollectionSource } from './collection-content'
import { memoryCapabilities } from './explicit-memory'
import { mediaCapabilities } from './media-library'
import { audioCatalog } from './audio-catalog'
import { webRead } from './web-read'
import { safeReader, type SafeReader } from '../web/safe-reader'
import { presenceCapability, voiceCapability, type LiveMembers } from './live-members'
import { reminderCapability } from './reminders'
import type { ScheduledNotices } from './scheduled-notices'
import { imageCapability, type ImageGenerator } from './image-generation'
import type { RequesterCooldown } from './paid-generation'
import { speechCapability, type SpeechGenerator } from './speech-generation'
import { reactionCapabilities, type Reactions } from './reactions'
import { pollCapabilities, type Polls } from './polls'
import { voicePlayCapability, type VoicePlaybackDependencies } from './voice-playback'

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
  extensions?: import('./catalog').Capability[]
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
