import { Global, Module, type DynamicModule, type Type } from '@nestjs/common'
import { ConfigModule } from './modules/config/config.module.js'
import { LoggerModule } from './modules/services/logger/logger.module.js'
import { RedisModule } from './modules/services/redis/redis.module.js'
import { BucketModule } from './modules/services/bucket/bucket.module.js'
import { DiscordModule } from './modules/discord/discord.module.js'
import { ConsoleModule } from './modules/console/console.module.js'
import { ScheduleModule } from './modules/schedule/schedule.module.js'
import { HealthModule } from './modules/health/health.module.js'
import { DatabaseModule } from './database/database.module.js'

@Module({})
class RuntimeModule {}

/**
 * The complete bot runtime. The transport module (global, provides `Transport` and the
 * conversation) is the only part that differs between production and the local console.
 */
function runtime(transport: Type): DynamicModule {
  return {
    module: RuntimeModule,
    global: true,
    imports: [
      ConfigModule,
      DatabaseModule,
      LoggerModule.registerAsync({
        imports: [ConfigModule],
        inject: [],
        useFactory: () => ({}),
      }),
      RedisModule,
      BucketModule,
      transport,
      ScheduleModule,
      HealthModule,
    ],
  }
}

@Global()
@Module({ imports: [runtime(DiscordModule)] })
export class AppModule {}

/** Same runtime with the terminal as transport; see src/console.ts. */
@Global()
@Module({ imports: [runtime(ConsoleModule)] })
export class ConsoleAppModule {}
