import { Module } from '@nestjs/common'
import { TerminusModule } from '@nestjs/terminus'
import { HealthController } from './health.controller.js'
import { RedisHealthIndicator } from './indicators/redis.health.js'
import { DiscordHealthIndicator } from './indicators/discord.health.js'
import { ExternalApiHealthIndicator } from './indicators/external-api.health.js'
import { BucketModule } from '../services/bucket/bucket.module.js'

@Module({
  imports: [TerminusModule.forRoot({}), BucketModule],
  controllers: [HealthController],
  providers: [RedisHealthIndicator, DiscordHealthIndicator, ExternalApiHealthIndicator],
})
export class HealthModule {}
