import { ConfigService } from '@nestjs/config'
import { Injectable } from '@nestjs/common'
import { HealthIndicatorService } from '@nestjs/terminus'
import { BucketService } from '../../services/bucket/bucket.service.js'

@Injectable()
export class ExternalApiHealthIndicator {
  constructor(
    private readonly bucketService: BucketService,
    private readonly config: ConfigService,
    private readonly indicator: HealthIndicatorService,
  ) {}

  async isHealthy(key: string = 'external-api') {
    const check = this.indicator.check(key)
    if (!this.config.get<string>('BUCKET_URL')) return check.up({ configured: false })
    try {
      await this.bucketService.ping()
      return check.up()
    } catch {
      return check.down('External API check failed')
    }
  }
}
