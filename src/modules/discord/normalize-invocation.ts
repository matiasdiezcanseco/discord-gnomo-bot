import type { Message } from 'discord.js'
import { isAudioAttachment, type Invocation } from '../../core/conversation/invocation.js'

type MessageEvent = Pick<
  Message,
  'id' | 'guildId' | 'channelId' | 'createdTimestamp' | 'content'
> & {
  author: Pick<Message['author'], 'id' | 'username' | 'bot'>
  attachments: ReadonlyMap<string, Invocation['attachments'][number]>
  reference?: { messageId?: string | null; channelId?: string | null } | null
  /** Author of the replied-to message; Discord sets it even when the reply does not ping. */
  mentions?: { repliedUser?: { id: string } | null } | null
}

type Attachment = Invocation['attachments'][number]

/**
 * A reply that brings no attachments of its own uses the images of the message it answers
 * («@Gnomo guarda este meme» as a reply). Only what the image verifier accepts: anything else
 * (GIF, video, oversized) would fail the whole request instead of being ignored.
 */
export function referencedImages(attachments: Iterable<Attachment>): Attachment[] {
  return [...attachments]
    .filter(
      (attachment) =>
        ['image/png', 'image/jpeg', 'image/webp'].includes(
          attachment.contentType?.toLowerCase().split(';')[0].trim() ?? '',
        ) && attachment.size <= 2_500_000,
    )
    .slice(0, 2)
}

/**
 * A message addresses the bot when it mentions it, or when it is a same-channel reply to one of
 * the bot's own messages: continuing a conversation with Discord's reply must not need the tag.
 */
export function addressesBot(
  event: Pick<MessageEvent, 'content' | 'channelId' | 'reference' | 'mentions'>,
  botId: string,
): boolean {
  if ([...(event.content ?? '').matchAll(/<@!?(\d+)>/g)].some((match) => match[1] === botId))
    return true
  return (
    !!event.reference?.messageId &&
    event.reference.channelId === event.channelId &&
    event.mentions?.repliedUser?.id === botId
  )
}

export function normalizeInvocation(
  event: MessageEvent,
  allowedGuildId: string | undefined,
  botId: string | undefined,
  referenced: Attachment[] = [],
): Invocation | null {
  if (!allowedGuildId || !botId || event.author.bot || event.guildId !== allowedGuildId) return null
  if (!addressesBot(event, botId)) return null
  const referencedMessageId =
    event.reference?.channelId === event.channelId ? event.reference.messageId : undefined
  const referencedAudio = referencedMessageId ? referenced.filter(isAudioAttachment) : []
  const metadata = ({ id, url, name, contentType, size }: Attachment) => ({
    id,
    url,
    name,
    contentType,
    size,
  })
  return {
    messageId: event.id,
    ...(referencedMessageId ? { referencedMessageId } : {}),
    ...(referencedAudio.length
      ? { referencedAudioAttachments: referencedAudio.map(metadata) }
      : {}),
    guildId: allowedGuildId,
    channelId: event.channelId,
    requester: { id: event.author.id, username: event.author.username },
    content: event.content
      .replace(/<@!?(\d+)>/g, (mention, id) => (id === botId ? '' : mention))
      .trim(),
    createdAt: event.createdTimestamp,
    attachments: [
      ...(event.attachments.size ? event.attachments.values() : referencedImages(referenced)),
    ].map(metadata),
  }
}
