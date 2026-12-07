import { ConfigService } from '@nestjs/config'
import { Controller, Get } from '@nestjs/common'
import { HealthCheck, HealthCheckService } from '@nestjs/terminus'
import { RedisHealthIndicator } from './indicators/redis.health.js'
import { DiscordHealthIndicator } from './indicators/discord.health.js'
import { ExternalApiHealthIndicator } from './indicators/external-api.health.js'

@Controller('health')
export class HealthController {
  constructor(
    private readonly config: ConfigService,
    private readonly health: HealthCheckService,
    private readonly redis: RedisHealthIndicator,
    private readonly discord: DiscordHealthIndicator,
    private readonly externalApi: ExternalApiHealthIndicator,
  ) {}

  @Get('diagnostics')
  diagnostics() {
    return {
      runtime: this.config.get<string>('RUNTIME_MODE', 'paused'),
      model: this.config.get<string>('OPENAI_MODEL'),
      configured: Object.fromEntries(
        [
          'BOT_TOKEN',
          'REDIS_URL',
          'BUCKET_URL',
          'BROWSERBASE_API_KEY',
          'PILOT_MEMORY_DATABASE_URL',
          'DATABASE_URL',
          'DATABASE_URL_POOLED',
          'MEMORY_OWNER_ID',
          'PILOT_MEMORY_EMBEDDING_MODEL',
        ].map((key) => [key, Boolean(this.config.get(key))]),
      ),
      migrations: 'automatic-before-runtime',
    }
  }
  @Get()
  @HealthCheck()
  check() {
    return this.health.check([
      () => this.redis.isHealthy(),
      () => this.discord.isHealthy(),
      () => this.externalApi.isHealthy(),
    ])
  }
}
