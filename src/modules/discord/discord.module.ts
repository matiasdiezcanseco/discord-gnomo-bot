import { conversationTrace } from '../services/logger/conversation-trace.js'
import { Global, Module } from '@nestjs/common'
import { Transport } from '../transport/transport.js'
import { DiscordService } from './discord.service.js'
import { MessageHandlerService } from './message-handler.service.js'
import { RedisModule } from '../services/redis/redis.module.js'
import { LoggerModule } from '../services/logger/logger.module.js'
import { ConfigModule } from '../config/config.module.js'
import { ConfigService } from '@nestjs/config'
import type { Redis } from 'ioredis'
import { LoggerService } from '../services/logger/logger.service.js'
import { composeConversation } from './conversation-composition.js'
import { RuntimeMemory } from './runtime-memory.js'
import { discordAmbientReactions } from './ambient-reactions.js'

/** Production transport: Discord receiver, replies and scheduled delivery. */
@Global()
@Module({
  imports: [RedisModule, LoggerModule, ConfigModule],
  providers: [
    DiscordService,
    { provide: Transport, useExisting: DiscordService },
    MessageHandlerService,
    RuntimeMemory,
    {
      provide: 'CONVERSATION',
      inject: [DiscordService, ConfigService, 'REDIS_CONNECTION', LoggerService, RuntimeMemory],
      useFactory: (
        discord: DiscordService,
        config: ConfigService,
        redis: Redis | null,
        logger: LoggerService,
        memory: RuntimeMemory,
      ) =>
        composeConversation({
          client: discord.getClient(),
          voiceStage: discord.voiceStage,
          config: config,
          redis: redis,
          trace: conversationTrace(logger.createLogger('conversation')),
          memory: memory.dependencies,
        }),
    },
    {
      provide: 'AMBIENT_REACTIONS',
      inject: [DiscordService, ConfigService, 'REDIS_CONNECTION'],
      useFactory: (discord: DiscordService, config: ConfigService, redis: Redis | null) =>
        discordAmbientReactions({ client: discord.getClient(), config, redis }) ?? null,
    },
  ],
  exports: [DiscordService, Transport],
})
export class DiscordModule {}
