import { Inject, Injectable } from '@nestjs/common'
import { HealthIndicatorService } from '@nestjs/terminus'
import type { Redis } from 'ioredis'
@Injectable()
export class RedisHealthIndicator {
  constructor(
    @Inject('REDIS_CONNECTION') private readonly redis: Redis | null,
    private readonly indicator: HealthIndicatorService,
  ) {}
  async isHealthy(key = 'redis') {
    const check = this.indicator.check(key)
    if (!this.redis) return check.up({ configured: false, admission: 'unavailable' })
    try {
      await this.redis.ping()
      return check.up({ configured: true })
    } catch {
      return check.down()
    }
  }
}
