import { Injectable } from '@nestjs/common'
import { HealthIndicatorService } from '@nestjs/terminus'
import { Transport } from '../../transport/transport.js'

@Injectable()
export class DiscordHealthIndicator {
  constructor(
    private readonly transport: Transport,
    private readonly indicator: HealthIndicatorService,
  ) {}

  async isHealthy(key: string = this.transport.name) {
    const check = this.indicator.check(key)
    try {
      return this.transport.isReady() ? check.up() : check.down()
    } catch {
      return check.down('Transport check failed')
    }
  }
}
