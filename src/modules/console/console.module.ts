import { conversationTrace } from '../services/logger/conversation-trace.js'
import { Global, Module } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import type { Redis } from 'ioredis'
import { RedisModule } from '../services/redis/redis.module.js'
import { LoggerModule } from '../services/logger/logger.module.js'
import { ConfigModule } from '../config/config.module.js'
import { LoggerService } from '../services/logger/logger.service.js'
import { RuntimeMemory } from '../discord/runtime-memory.js'
import { Transport } from '../transport/transport.js'
import { composeRuntimeConversation } from '../../conversation/composition.js'
import { safeReader } from '../../web/safe-reader.js'
import { ConsoleSession } from './console-session.js'
import { ConsoleReceiver, ConsoleTransport } from './console-transport.js'

/**
 * Local transport: replaces DiscordModule only. The conversation is composed exactly as in
 * production (model, persona, tools, memory pool, Redis claims/notices, trace logging).
 */
@Global()
@Module({
  imports: [RedisModule, LoggerModule, ConfigModule],
  providers: [
    ConsoleSession,
    ConsoleTransport,
    { provide: Transport, useExisting: ConsoleTransport },
    ConsoleReceiver,
    RuntimeMemory,
    {
      provide: 'CONVERSATION',
      inject: [ConsoleSession, ConfigService, 'REDIS_CONNECTION', LoggerService, RuntimeMemory],
      useFactory: (
        session: ConsoleSession,
        config: ConfigService,
        redis: Redis | null,
        logger: LoggerService,
        memory: RuntimeMemory,
      ) => {
        if (config.get<string>('GNOMO_TRANSPORT') !== 'console')
          throw new Error('The console transport requires GNOMO_TRANSPORT=console')
        return composeRuntimeConversation({
          platform: session.platform(),
          config,
          redis,
          trace: conversationTrace(logger.createLogger('conversation')),
          memory: memory.dependencies,
          web: session.web(safeReader()),
        })
      },
    },
  ],
  exports: [ConsoleSession, ConsoleReceiver, Transport],
})
export class ConsoleModule {}
