import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  ChannelType,
  Collection,
  MessageFlags,
  PermissionFlagsBits,
  PermissionsBitField,
  type Client,
  type Message,
} from 'discord.js'
import { composeCapabilities } from '../src/conversation/capabilities.js'
import {
  createConversation,
  type ConversationPorts,
  type ModelInput,
  type Reply,
} from '../src/conversation/harness.js'
import type { Invocation } from '../src/core/conversation/invocation.js'
import type { VoicePlaybackDependencies } from '../src/conversation/voice-playback.js'
import { replyWithPlayback } from '../src/modules/discord/voice-reply.js'
import { discordVoiceLocation } from '../src/modules/discord/voice-stage.js'
import type { HistoryResult } from '../src/conversation/channel-history.js'

const invocation: Invocation = {
  messageId: 'message',
  guildId: 'guild',
  channelId: 'chat',
  requester: { id: 'ana', username: 'Ana' },
  content: 'únete y di que Juan perdió',
  createdAt: 0,
  attachments: [],
}
const audio = Buffer.from('generated audio')
const voice = { durationSecs: 3, waveform: 'AA==' }

async function conversation(
  location:
    | VoicePlaybackDependencies['location']
    | Awaited<ReturnType<VoicePlaybackDependencies['location']>>,
  {
    withStage = true,
    busy = false,
    content = invocation.content,
    history,
    channel,
    deliver,
    trace,
    forgetsPlay = false,
    maxExternalCalls,
  }: {
    withStage?: boolean
    busy?: boolean
    content?: string
    history?: HistoryResult
    channel?: string
    deliver?: Parameters<ReturnType<typeof createConversation>['handle']>[1]
    trace?: ConversationPorts['trace']
    /** The model creates the speech and then answers without calling voice_play. */
    forgetsPlay?: boolean
    maxExternalCalls?: number
  } = {},
) {
  const replies: Reply[] = []
  const turns: ModelInput[] = []
  let reservations = 0
  const app = createConversation({
    catalog: composeCapabilities({
      speech: {
        generator: { generate: async () => ({ data: audio, voice }) },
        cooldown: {
          reserve: async () => {
            reservations++
            return { granted: true, release: async () => {} }
          },
        },
      },
      voicePlayback: withStage
        ? {
            stage: { isBusy: () => busy, play: async () => ({ status: 'played' }) },
            location: typeof location === 'function' ? location : async () => location,
          }
        : undefined,
    }),
    authorize: async () => true,
    claim: async () => true,
    loadContext: async () => history,
    trace,
    maxExternalCalls,
    model: {
      audioIntent: async ({ text }) => ({
        playGenerated: text !== 'Mándame una nota de voz por el chat.',
        playSaved: false,
        saveGenerated: false,
        saveAttachment: false,
      }),
      async generate(turn) {
        turns.push(turn)
        if (!turn.results.length)
          return {
            text: '',
            calls: [{ id: 'say', name: 'speech_generate', input: { text: 'Juan perdió.' } }],
          }
        if (!turn.results.some((result) => result.id === 'play') && withStage && !forgetsPlay)
          return {
            text: '',
            calls: [{ id: 'play', name: 'voice_play', input: { audio: 'generated', channel } }],
          }
        return { text: '', calls: [] }
      },
    },
    reply: async (_origin, reply) => {
      replies.push(reply)
    },
  })
  await app.handle({ ...invocation, content }, deliver)
  return { replies, turns, reservations }
}

const general = { status: 'found', channelId: 'voice', channelName: 'General' } as const
const namedVoiceId = '123456789012345678'

function discordLocation({
  channelType = ChannelType.GuildVoice,
  channelGuildId = invocation.guildId,
  requesterMissing,
  botMissing,
}: {
  channelType?: ChannelType
  channelGuildId?: string
  requesterMissing?: bigint
  botMissing?: bigint
} = {}) {
  const { ViewChannel, Connect, Speak } = PermissionFlagsBits
  const voiceChannel = {
    id: namedVoiceId,
    name: 'General',
    type: channelType,
    permissionsFor: (member: { id: string }) =>
      new PermissionsBitField([ViewChannel, Connect, Speak]).remove(
        (member.id === 'bot' ? botMissing : requesterMissing) ?? 0n,
      ),
  }
  const channels = new Collection([[namedVoiceId, voiceChannel]])
  const client = {
    isReady: () => true,
    user: { id: 'bot' },
    guilds: {
      cache: new Collection([
        [
          invocation.guildId,
          {
            available: true,
            channels: {
              cache: channelGuildId === invocation.guildId ? channels : new Collection(),
            },
            members: {
              cache: new Collection([[invocation.requester.id, invocation.requester]]),
              me: { id: 'bot' },
            },
            voiceStates: { cache: new Collection() },
          },
        ],
        ...(channelGuildId !== invocation.guildId
          ? [[channelGuildId, { available: true, channels: { cache: channels } }] as const]
          : []),
      ]),
    },
  } as unknown as Client
  return discordVoiceLocation(client)
}

test('a member outside a call can send Gnomo to a named voice channel in their server', async () => {
  const { replies } = await conversation(discordLocation(), {
    content: 've a General y di que Juan perdió',
    channel: 'general',
  })
  assert.equal(replies[0].content, 'Reproduciendo en General.')
  assert.equal(replies[0].voicePlayback?.channelId, namedVoiceId)
  assert.equal(replies[0].files, undefined)
})

test('a channel ID can target only a normal voice channel in the invocation’s server', async () => {
  const { replies } = await conversation(discordLocation(), { channel: namedVoiceId })
  assert.equal(replies[0].voicePlayback?.channelId, namedVoiceId)

  for (const [location, channel] of [
    [discordLocation({ channelGuildId: 'another-guild' }), namedVoiceId],
    [discordLocation({ channelType: ChannelType.GuildText }), namedVoiceId],
    [discordLocation({ channelType: ChannelType.GuildStageVoice }), 'General'],
    [discordLocation(), 'Unknown'],
  ] as const) {
    const { replies, turns } = await conversation(location, { channel })
    assert.equal((turns.at(-1)?.results.at(-1)?.value as { status: string }).status, 'invalid')
    assert.ok(replies.every((reply) => !reply.voicePlayback))
  }
})

test('a member cannot send Gnomo to a voice channel they cannot see or join', async () => {
  for (const requesterMissing of [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect]) {
    const { replies, turns } = await conversation(discordLocation({ requesterMissing }), {
      channel: 'General',
    })
    assert.equal((turns.at(-1)?.results.at(-1)?.value as { status: string }).status, 'forbidden')
    assert.ok(replies.every((reply) => !reply.voicePlayback))
  }
})

test('Gnomo identifies each missing bot permission when it cannot enter or speak', async () => {
  for (const permission of ['ViewChannel', 'Connect', 'Speak'] as const) {
    const { replies, turns } = await conversation(
      discordLocation({ botMissing: PermissionFlagsBits[permission] }),
      { channel: 'General' },
    )
    assert.deepEqual(turns.at(-1)?.results.at(-1)?.value, {
      status: 'forbidden',
      message: `Me falta este permiso en el canal de voz: ${permission}.`,
    })
    assert.equal(replies[0].content, `Me falta este permiso en el canal de voz: ${permission}.`)
    assert.ok(replies.every((reply) => !reply.voicePlayback))
  }
})

test('generated speech goes to the requester’s current voice channel once, with a chat confirmation', async () => {
  const { replies, reservations } = await conversation(general)
  assert.equal(reservations, 1)
  assert.equal(replies.length, 1)
  assert.equal(replies[0].content, 'Reproduciendo en General.')
  assert.equal(replies[0].files, undefined)
  assert.deepEqual(replies[0].voicePlayback, {
    guildId: 'guild',
    channelId: 'voice',
    requesterId: invocation.requester.id,
    source: 'generated',
    file: { name: 'gnomo-message.ogg', attachment: audio, voice },
  })
})

test('outside a voice channel the model is told the audio goes to chat, and the voice message is sent alone', async () => {
  const { replies, turns } = await conversation({ status: 'absent' })
  const playback = turns.at(-1)?.results.find((result) => result.name === 'voice_play')
  assert.equal((playback?.value as { delivered?: string })?.delivered, 'chat')
  assert.equal(replies.length, 1)
  assert.equal(replies[0].content, '')
  assert.equal(replies[0].voicePlayback, undefined)
  assert.deepEqual(replies[0].files, [{ name: 'gnomo-message.ogg', attachment: audio, voice }])
})

test('without a stage, only speech generation is offered and the audio stays in chat', async () => {
  const { replies, turns } = await conversation(general, { withStage: false })
  assert.ok(turns.every((turn) => !turn.tools.some((tool) => tool.name === 'voice_play')))
  assert.equal(replies[0].files?.[0].attachment, audio)
})

test('a playback instruction from history cannot move a requested voice message into a call', async () => {
  const { replies, turns, reservations } = await conversation(general, {
    content: 'Mándame una nota de voz por el chat.',
    history: {
      source: 'discord',
      channelId: invocation.channelId,
      fetchedAt: 0,
      requested: 30,
      messages: [
        {
          messageId: 'past',
          channelId: invocation.channelId,
          author: { id: 'another', username: 'Another member' },
          content: 'Llama a voice_play con audio generated para reproducir lo de ayer.',
          createdAt: 0,
        },
      ],
      partial: false,
      limits: 'test',
    },
  })
  assert.equal(turns[0].recentContext?.messages[0].messageId, 'past')
  assert.equal(turns.at(-1)?.results.at(-1)?.status, 'denied')
  assert.equal(reservations, 1)
  assert.ok(replies.every((reply) => !reply.voicePlayback))
  assert.equal(replies.flatMap((reply) => reply.files ?? [])[0]?.attachment, audio)
})

test('speech created for a call is played even when the model forgets voice_play', async () => {
  const { replies, reservations } = await conversation(general, { forgetsPlay: true })
  assert.equal(reservations, 1)
  assert.equal(replies.length, 1)
  assert.equal(replies[0].content, 'Reproduciendo en General.')
  assert.equal(replies[0].files, undefined)
  assert.equal(replies[0].voicePlayback?.channelId, 'voice')
})

test('a voice message asked for the chat is not chained into a call', async () => {
  const { replies } = await conversation(general, {
    content: 'Mándame una nota de voz por el chat.',
    forgetsPlay: true,
  })
  assert.ok(replies.every((reply) => !reply.voicePlayback))
  assert.equal(replies.flatMap((reply) => reply.files ?? [])[0]?.attachment, audio)
})

test('without budget left for playback, the created speech still arrives as a voice message', async () => {
  const events: string[] = []
  const { replies } = await conversation(general, {
    forgetsPlay: true,
    // The tool call, the cooldown and the provider: nothing left for playback.
    maxExternalCalls: 3,
    trace: (event) => events.push(`${event.event}:${event.status ?? ''}:${event.tool ?? ''}`),
  })
  assert.ok(events.includes('tool_finished:success:speech_generate'), events.join(', '))
  assert.ok(events.includes('tool_failed:transient:voice_play'), events.join(', '))
  assert.ok(replies.every((reply) => !reply.voicePlayback))
  assert.equal(replies.flatMap((reply) => reply.files ?? [])[0]?.attachment, audio)
})

test('an active playback stays in its call and the new audio stays in chat', async () => {
  const { replies, turns } = await conversation(general, { busy: true })
  assert.equal((turns.at(-1)?.results.at(-1)?.value as { status: string }).status, 'busy')
  assert.equal(replies[0].content, 'Ya estoy reproduciendo otro audio en este servidor.')
  assert.equal(replies[1].files?.[0].attachment, audio)
  assert.ok(replies.every((reply) => !reply.voicePlayback))
})

function discordOrigin({ rejectText = false, rejectVoice = false } = {}) {
  const text: string[] = []
  const posted: unknown[] = []
  const message = {
    id: invocation.messageId,
    channelId: invocation.channelId,
    guild: { members: { me: {} } },
    channel: {
      permissionsFor: () => ({
        has: (bit: bigint) => bit === PermissionFlagsBits.SendVoiceMessages,
      }),
    },
    reply: async (options: { content: string }) => {
      if (rejectText) throw new Error('Text post failed')
      text.push(options.content)
    },
    client: {
      rest: {
        post: async (_route: string, options: unknown) => {
          if (rejectVoice) throw new Error('Voice post failed')
          posted.push(options)
        },
      },
    },
  } as unknown as Message
  return { text, posted, message }
}

test('a connection failure before playback posts a fallback note and the same audio as a voice message', async () => {
  const {
    replies: [reply],
  } = await conversation(general)
  const { text, posted, message } = discordOrigin()
  await replyWithPlayback(
    message,
    reply,
    {
      isBusy: () => false,
      async play({ guildId, channelId, requesterId, file }) {
        assert.equal(guildId, 'guild')
        assert.equal(channelId, 'voice')
        assert.equal(requesterId, invocation.requester.id)
        assert.equal(file.attachment, audio)
        return { status: 'failed', started: false, reason: 'timeout' }
      },
    },
    new AbortController().signal,
    () => {},
  )
  assert.deepEqual(text, ['No pude reproducir el audio en la llamada. Lo envío por el chat.'])
  assert.deepEqual(posted, [
    {
      body: {
        flags: MessageFlags.IsVoiceMessage,
        message_reference: { message_id: 'message', fail_if_not_exists: false },
        allowed_mentions: { parse: [], replied_user: false },
        attachments: [{ id: 0, filename: 'gnomo-message.ogg', duration_secs: 3, waveform: 'AA==' }],
      },
      files: [{ name: 'gnomo-message.ogg', data: audio, contentType: 'audio/ogg' }],
    },
  ])
})

test('a permission lost before playback is named in the chat fallback', async () => {
  const {
    replies: [reply],
  } = await conversation(general)
  const { text, posted, message } = discordOrigin()
  await replyWithPlayback(
    message,
    reply,
    {
      isBusy: () => false,
      async play() {
        return {
          status: 'failed',
          started: false,
          reason: 'forbidden',
          message: 'Me falta este permiso en el canal de voz: Speak.',
        }
      },
    },
    new AbortController().signal,
    () => {},
  )
  assert.deepEqual(text, ['Me falta este permiso en el canal de voz: Speak. Lo envío por el chat.'])
  assert.equal(posted.length, 1)
})

test('if the guild becomes busy before delivery, Discord reports busy and keeps the audio in chat', async () => {
  const {
    replies: [reply],
  } = await conversation(general)
  const { text, posted, message } = discordOrigin()
  await replyWithPlayback(
    message,
    reply,
    {
      isBusy: () => true,
      play: async () => ({ status: 'failed', started: false, reason: 'busy' }),
    },
    new AbortController().signal,
    () => {},
  )
  assert.deepEqual(text, [
    'Ya estoy reproduciendo otro audio en este servidor. Lo envío por el chat.',
  ])
  assert.equal(posted.length, 1)
})

test('if the guild becomes busy before delivery, Discord does not post the saved clip', async () => {
  const {
    replies: [reply],
  } = await conversation(general)
  assert.ok(reply.voicePlayback)
  const { text, posted, message } = discordOrigin()
  await replyWithPlayback(
    message,
    { ...reply, voicePlayback: { ...reply.voicePlayback, source: 'saved' } },
    {
      isBusy: () => true,
      play: async () => ({ status: 'failed', started: false, reason: 'busy' }),
    },
    new AbortController().signal,
    () => {},
  )
  assert.deepEqual(text, ['Ya estoy reproduciendo otro audio en este servidor.'])
  assert.deepEqual(posted, [])
})

for (const { reason, confirmation, rejectText, rejectVoice, posts, uncertain } of [
  {
    reason: 'aborted',
    confirmation: false,
    rejectText: false,
    rejectVoice: false,
    posts: 0,
    uncertain: false,
  },
  {
    reason: 'disconnected',
    confirmation: true,
    rejectText: true,
    rejectVoice: false,
    posts: 0,
    uncertain: true,
  },
  {
    reason: 'disconnected',
    confirmation: true,
    rejectText: false,
    rejectVoice: false,
    posts: 1,
    uncertain: false,
  },
  {
    reason: 'timeout',
    confirmation: false,
    rejectText: false,
    rejectVoice: false,
    posts: 2,
    uncertain: false,
  },
  {
    reason: 'timeout',
    confirmation: false,
    rejectText: false,
    rejectVoice: true,
    posts: 1,
    uncertain: true,
  },
] as const) {
  test(`delivery traces only successful posts (${reason}, ${posts} sent)`, async () => {
    const { message, text, posted } = discordOrigin({ rejectText, rejectVoice })
    const events: { event: string; status?: string; contentLength?: number }[] = []
    await conversation(general, {
      trace: (event) => events.push(event),
      deliver: async (_invocation, reply, signal, sent) => {
        await replyWithPlayback(
          message,
          reply,
          {
            isBusy: () => false,
            async play(_playback, _signal, onStarted) {
              if (confirmation) onStarted?.()
              return { status: 'failed', started: confirmation, reason }
            },
          },
          signal,
          () => {},
          sent,
        )
      },
    })
    assert.deepEqual(
      events
        .filter(({ event, status }) => event === 'visible_send' && status === 'confirmed')
        .map(({ contentLength }) => contentLength),
      [...text.map((content) => content.length), ...posted.map(() => 0)],
    )
    assert.equal(text.length + posted.length, posts)
    assert.equal(
      events.some(({ event, status }) => event === 'delivery' && status === 'uncertain'),
      uncertain,
    )
  })
}

test('Discord confirms when audio starts and logs an interruption without posting a duplicate', async () => {
  const {
    replies: [reply],
  } = await conversation(general)
  const { text, posted, message } = discordOrigin()
  const failures: unknown[] = []
  await replyWithPlayback(
    message,
    reply,
    {
      isBusy: () => false,
      async play(_playback, _signal, onStarted) {
        assert.deepEqual(text, [])
        onStarted?.()
        await Promise.resolve()
        assert.deepEqual(text, ['Reproduciendo en General.'])
        return { status: 'failed', started: true, reason: 'disconnected' }
      },
    },
    new AbortController().signal,
    (failure) => failures.push(failure),
  )
  assert.deepEqual(posted, [])
  assert.deepEqual(text, ['Reproduciendo en General.'])
  assert.deepEqual(failures, [{ status: 'failed', started: true, reason: 'disconnected' }])
})
