import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PermissionFlagsBits, type Client } from 'discord.js'
import { ConfigService } from '@nestjs/config'
import type { Redis } from 'ioredis'
import type { ExecutionContext } from '../src/conversation/catalog.js'
import type { RequesterCooldown } from '../src/conversation/paid-generation.js'
import {
  describeWindow,
  pollCapabilities,
  pollDraft,
  type Polls,
} from '../src/conversation/polls.js'
import { discordPolls, pollEmoji } from '../src/modules/discord/polls.js'
import { composeConversation } from '../src/modules/discord/conversation-composition.js'

const invocation = {
  messageId: '900',
  guildId: 'g',
  channelId: 'general',
  referencedMessageId: '899',
  requester: { id: 'u', username: 'Ana' },
  content: 'haz una encuesta: ¿dónde comemos? pizza o sushi',
  createdAt: Date.now(),
  attachments: [],
}
function context(): ExecutionContext {
  return {
    invocation,
    signal: new AbortController().signal,
    idempotencyKey: 'test',
    external: (work) => work(),
  }
}
function client(canSendPolls = true) {
  return {
    token: 'test-only',
    user: { id: 'bot' },
    guilds: {
      fetch: async () => ({
        members: { fetch: async () => ({ id: 'bot', roles: { cache: new Map() } }) },
        channels: {
          fetch: async () => ({
            isTextBased: () => true,
            isThread: () => false,
            permissionsFor: () => ({
              has: (flags: bigint | bigint[]) =>
                canSendPolls || ![flags].flat().includes(PermissionFlagsBits.SendPolls),
            }),
          }),
        },
      }),
    },
  } as unknown as Client
}
const draft = {
  question: '¿Dónde comemos el viernes?',
  answers: [
    { text: 'Pizza', emoji: '🍕' },
    { text: 'Sushi', emoji: 'gnomo_sushi:123' },
  ],
  hours: 24,
  multiselect: false,
}
function cooldown(granted = true) {
  const calls = { reserve: 0, release: 0 }
  const port: RequesterCooldown = {
    reserve: async () => {
      calls.reserve++
      return granted
        ? { granted: true, release: async () => void calls.release++ }
        : { granted: false, retryInMs: 4 * 60000 }
    },
  }
  return { port, calls }
}
const create = (polls?: Polls, limit?: RequesterCooldown) => pollCapabilities(polls, limit)[0]
const results = (polls?: Polls) => pollCapabilities(polls)[1]

test('composed conversation posts a native poll replying to the request', async () => {
  const posts: { url: string; body: unknown }[] = []
  let step = 0
  const conversation = composeConversation({
    client: client(),
    config: new ConfigService({
      GUILD_ID: 'g',
      RUNTIME_MODE: 'pilot',
      RUNTIME_CHANNEL_IDS: 'general',
    }),
    redis: { set: async () => 'OK' } as unknown as Redis,
    discordFetch: async (url, options) => {
      // The conversation reads recent channel history before the model runs.
      if (options?.method !== 'POST') return new Response('[]')
      posts.push({ url: String(url), body: JSON.parse(String(options?.body)) })
      return new Response(JSON.stringify({ id: '901' }))
    },
    model: {
      generate: async ({ results, tools }) => {
        assert.ok(tools.some((tool) => tool.name === 'poll_create'))
        assert.ok(tools.some((tool) => tool.name === 'poll_results'))
        if (step++ === 0)
          return { text: '', calls: [{ id: 'poll', name: 'poll_create', input: draft }] }
        assert.equal(results[0].status, 'success')
        assert.deepEqual(results[0].value, {
          status: 'created',
          message: 'Encuesta publicada en el canal; no repitas las opciones.',
          messageId: '901',
        })
        return { text: 'Ahí está la encuesta.', calls: [] }
      },
    },
  })
  await conversation.handle(invocation, async () => {})
  assert.deepEqual(posts, [
    {
      url: 'https://discord.com/api/v10/channels/general/messages',
      body: {
        poll: {
          question: { text: '¿Dónde comemos el viernes?' },
          answers: [
            { poll_media: { text: 'Pizza', emoji: { name: '🍕' } } },
            { poll_media: { text: 'Sushi', emoji: { id: '123' } } },
          ],
          duration: 24,
          allow_multiselect: false,
          layout_type: 1,
        },
        allowed_mentions: { parse: [] },
        message_reference: { message_id: '900', fail_if_not_exists: false },
      },
    },
  ])
})

test('without Discord SendPolls nothing is posted and the cooldown slot is returned', async () => {
  let requests = 0
  const polls = discordPolls(
    client(false),
    async () => true,
    async () => {
      requests++
      return new Response(null, { status: 500 })
    },
  )
  const limit = cooldown()
  assert.deepEqual(await create(polls, limit.port).execute(draft, context()), {
    status: 'forbidden',
    message: 'No tengo permiso para crear encuestas en este canal (falta Send Polls).',
  })
  assert.equal(requests, 0)
  assert.deepEqual(limit.calls, { reserve: 1, release: 1 })
})

test('a requester over the poll cooldown gets the wait and nothing is posted', async () => {
  let created = 0
  const polls: Polls = {
    create: async () => {
      created++
      return { status: 'created', messageId: '1' }
    },
    results: async () => null,
  }
  const value = await create(polls, cooldown(false).port).execute(draft, context())
  assert.equal(created, 0)
  assert.deepEqual(value, {
    status: 'rate_limited',
    message: 'Solo puedes crear una encuesta cada 10 minutos. Inténtalo en 4 min.',
    retryInMinutes: 4,
  })
})

test('a failed post releases the slot and propagates without retrying', async () => {
  let requests = 0
  const polls = discordPolls(
    client(),
    async () => true,
    async () => {
      requests++
      return new Response(null, { status: 502 })
    },
  )
  const limit = cooldown()
  await assert.rejects(
    create(polls, limit.port).execute(draft, context()),
    /Discord poll failed: HTTP 502/,
  )
  assert.equal(requests, 1)
  assert.deepEqual(limit.calls, { reserve: 1, release: 1 })
})

test('poll creation requires both a platform and a cooldown store', async () => {
  const polls: Polls = {
    create: async () => ({ status: 'created', messageId: '1' }),
    results: async () => null,
  }
  assert.equal(await create(polls).available(context()), false)
  assert.equal(await create(undefined, cooldown().port).available(context()), false)
  assert.equal(await create(polls, cooldown().port).available(context()), true)
  assert.equal(await results(polls).available(context()), true)
})

test('poll drafts follow Discord limits', () => {
  const answers = (count: number) => Array.from({ length: count }, (_, i) => ({ text: `${i}` }))
  assert.deepEqual(pollDraft.parse({ question: 'q', answers: answers(2) }), {
    question: 'q',
    answers: answers(2),
    hours: 24,
    multiselect: false,
  })
  assert.throws(() => pollDraft.parse({ question: 'q', answers: answers(1) }))
  assert.throws(() => pollDraft.parse({ question: 'q', answers: answers(11) }))
  assert.throws(() => pollDraft.parse({ question: 'q', answers: answers(2), hours: 769 }))
  assert.throws(() =>
    pollDraft.parse({ question: 'q', answers: [{ text: 'x'.repeat(56) }, { text: 'y' }] }),
  )
})

test('custom emojis from server_emojis become ids; anything else stays Unicode', () => {
  assert.deepEqual(pollEmoji('gnomo_risa:123'), { id: '123' })
  assert.deepEqual(pollEmoji('<a:gnomo_risa:123>'), { id: '123' })
  assert.deepEqual(pollEmoji('🍕'), { name: '🍕' })
})

test('poll results read the replied-to message of the current channel', async () => {
  const urls: string[] = []
  let body: unknown = {
    id: '899',
    content: '',
    poll: {
      question: { text: '¿Dónde comemos?' },
      answers: [
        { answer_id: 1, poll_media: { text: 'Pizza' } },
        { answer_id: 2, poll_media: { text: 'Sushi' } },
      ],
      expiry: '2026-12-08T12:00:00.000000+00:00',
      allow_multiselect: false,
      results: { is_finalized: false, answer_counts: [{ id: 2, count: 3, me_voted: false }] },
    },
  }
  let status = 200
  const polls = discordPolls(
    client(),
    async () => true,
    async (url) => {
      urls.push(String(url))
      return new Response(status === 404 ? null : JSON.stringify(body), { status })
    },
  )
  const read = results(polls)
  assert.deepEqual(await read.execute({}, context()), {
    status: 'found',
    poll: {
      messageId: '899',
      question: '¿Dónde comemos?',
      answers: [
        { text: 'Pizza', votes: 0 },
        { text: 'Sushi', votes: 3 },
      ],
      totalVotes: 3,
      multiselect: false,
      finalized: false,
      expiresAt: '2026-12-08T12:00:00.000000+00:00',
    },
  })
  assert.deepEqual(urls, ['https://discord.com/api/v10/channels/general/messages/899'])

  body = { id: '898', content: 'hola' }
  assert.deepEqual(await read.execute({ messageId: '898' }, context()), { status: 'not_found' })
  status = 404
  assert.deepEqual(await read.execute({ messageId: '897' }, context()), { status: 'not_found' })
})

test('revoked channel access stops poll reads and writes before any request', async () => {
  let requests = 0
  const polls = discordPolls(
    client(),
    async () => false,
    async () => {
      requests++
      return new Response('{}')
    },
  )
  const limit = cooldown()
  await assert.rejects(create(polls, limit.port).execute(draft, context()), /permission denied/)
  await assert.rejects(results(polls).execute({ messageId: '1' }, context()), /permission denied/)
  assert.equal(requests, 0)
  assert.deepEqual(limit.calls, { reserve: 1, release: 1 })
})

test('the cooldown message follows the configured window', async () => {
  const polls: Polls = {
    create: async () => ({ status: 'created', messageId: '1' }),
    results: async () => null,
  }
  const [hourly] = pollCapabilities(polls, cooldown(false).port, 3600)
  const value = (await hourly.execute(draft, context())) as { message: string }
  assert.equal(value.message, 'Solo puedes crear una encuesta cada 1 hora. Inténtalo en 4 min.')
  assert.equal(describeWindow(600), '10 minutos')
  assert.equal(describeWindow(45), '45 segundos')
})
