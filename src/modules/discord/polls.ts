import { PermissionFlagsBits, type Client } from 'discord.js'
import { z } from 'zod'
import type { Invocation } from '../../core/conversation/invocation.js'
import type { ExecutionContext } from '../../conversation/catalog.js'
import type { PollDraft, Polls, PollSnapshot } from '../../conversation/polls.js'
import { readBoundedBody } from '../../web/bounded-body.js'

const pollMessage = z.object({
  id: z.string(),
  poll: z
    .object({
      question: z.object({ text: z.string().nullish() }),
      answers: z.array(
        z.object({ answer_id: z.number(), poll_media: z.object({ text: z.string().nullish() }) }),
      ),
      expiry: z.string().nullish(),
      allow_multiselect: z.boolean(),
      results: z
        .object({
          is_finalized: z.boolean(),
          answer_counts: z.array(z.object({ id: z.number(), count: z.number() })),
        })
        .nullish(),
    })
    .nullish(),
})
const createdMessage = z.object({ id: z.string() })

/** `name:id` or `<:name:id>` from server_emojis is a custom emoji; anything else is Unicode. */
export function pollEmoji(emoji: string) {
  const custom = /^<?a?:?([A-Za-z0-9_]+):(\d{1,20})>?$/.exec(emoji)
  return custom ? { id: custom[2] } : { name: emoji }
}

export function pollPayload(invocation: Invocation, draft: PollDraft) {
  return {
    poll: {
      question: { text: draft.question },
      answers: draft.answers.map((answer) => ({
        poll_media: {
          text: answer.text,
          ...(answer.emoji ? { emoji: pollEmoji(answer.emoji) } : {}),
        },
      })),
      duration: draft.hours,
      allow_multiselect: draft.multiselect,
      layout_type: 1,
    },
    allowed_mentions: { parse: [] },
    message_reference: { message_id: invocation.messageId, fail_if_not_exists: false },
  }
}

export function pollSnapshotFrom(message: z.infer<typeof pollMessage>): PollSnapshot | null {
  const poll = message.poll
  if (!poll) return null
  const counts = new Map(poll.results?.answer_counts.map((count) => [count.id, count.count]))
  const answers = poll.answers.map((answer) => ({
    text: answer.poll_media.text ?? '',
    votes: counts.get(answer.answer_id) ?? 0,
  }))
  return {
    messageId: message.id,
    question: poll.question.text ?? '',
    answers,
    totalVotes: answers.reduce((sum, answer) => sum + answer.votes, 0),
    multiselect: poll.allow_multiselect,
    finalized: poll.results?.is_finalized ?? false,
    expiresAt: poll.expiry ?? null,
  }
}

/** No hidden retries: every REST request shares the invocation's budget and cancellation. */
export function discordPolls(
  client: Client,
  authorize: (invocation: Invocation, signal?: AbortSignal) => Promise<boolean>,
  fetcher: typeof fetch = fetch,
): Polls {
  async function check(context: ExecutionContext) {
    context.signal.throwIfAborted()
    if (!(await authorize(context.invocation, context.signal)))
      throw new Error('Poll permission denied')
    context.signal.throwIfAborted()
  }
  /** SendPolls is not part of the shared channel access, so it is checked right before posting. */
  async function canSendPolls({ invocation, signal }: ExecutionContext) {
    if (!client.user) throw new Error('Discord unavailable')
    const guild = await client.guilds.fetch(invocation.guildId)
    const [channel, bot] = await Promise.all([
      guild.channels.fetch(invocation.channelId),
      guild.members.fetch({ user: client.user.id }),
    ])
    signal.throwIfAborted()
    return !!channel?.permissionsFor(bot)?.has(PermissionFlagsBits.SendPolls)
  }
  const messagesUrl = (invocation: Invocation) =>
    `https://discord.com/api/v10/channels/${encodeURIComponent(invocation.channelId)}/messages`
  async function readJson(response: Response, signal: AbortSignal) {
    if (!response.body) throw new Error('Discord returned an empty body')
    return JSON.parse((await readBoundedBody(response.body, 200000, signal)).toString('utf8'))
  }
  return {
    async create(context, draft) {
      await check(context)
      if (!(await canSendPolls(context))) return { status: 'forbidden' }
      await check(context)
      return context.external(async () => {
        context.signal.throwIfAborted()
        const response = await fetcher(messagesUrl(context.invocation), {
          method: 'POST',
          signal: context.signal,
          headers: { Authorization: `Bot ${client.token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify(pollPayload(context.invocation, draft)),
        })
        // 403 is a proven rejection (missing permission): nothing was posted.
        if (response.status === 403) return { status: 'forbidden' as const }
        if (!response.ok) throw new Error(`Discord poll failed: HTTP ${response.status}`)
        const { id } = createdMessage.parse(await readJson(response, context.signal))
        return { status: 'created' as const, messageId: id }
      })
    },
    async results(context, messageId) {
      if (!/^\d{1,20}$/.test(messageId)) throw new Error('Invalid message ID')
      await check(context)
      return context.external(async () => {
        context.signal.throwIfAborted()
        const response = await fetcher(`${messagesUrl(context.invocation)}/${messageId}`, {
          signal: context.signal,
          headers: { Authorization: `Bot ${client.token}` },
        })
        if (response.status === 404) return null
        if (!response.ok) throw new Error(`Discord poll read failed: HTTP ${response.status}`)
        return pollSnapshotFrom(pollMessage.parse(await readJson(response, context.signal)))
      })
    },
  }
}
