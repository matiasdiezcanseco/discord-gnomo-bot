import { runtimeAllows } from '../../conversation/runtime-policy.js'
import { Inject, Injectable } from '@nestjs/common'
import { Cron } from '@nestjs/schedule'
import type { Redis } from 'ioredis'
import { Transport } from '../transport/transport.js'
import { BucketService } from '../services/bucket/bucket.service.js'
import { LoggerService } from '../services/logger/logger.service.js'
import { ConfigService } from '@nestjs/config'
import { scheduleBirthdays } from '../../conversation/birthdays.js'
import { ScheduledNotices } from '../../conversation/scheduled-notices.js'
import { describeError } from '../../diagnostics.js'

/** Sole producer for the configured group, including outside the conversation pilot. */
@Injectable()
export class BirthdayCheckTask {
  constructor(
    private readonly transport: Transport,
    private readonly bucket: BucketService,
    private readonly config: ConfigService,
    private readonly logger: LoggerService,
    @Inject('REDIS_CONNECTION') private readonly redis: Redis | null,
  ) {}

  @Cron('0 * * * * *', { name: 'birthday-check', timeZone: 'America/Lima' })
  async handleBirthdayCheck(now = Date.now()) {
    if (
      !runtimeAllows(this.config, {
        guildId: this.config.get<string>('GUILD_ID', ''),
        channelId: this.config.get<string>('GNOMOS_CHANNEL_ID', ''),
      }) ||
      !this.config.get<string>('BUCKET_URL')
    )
      return
    if (!this.redis || !this.transport.isReady()) return
    try {
      await scheduleBirthdays(
        now,
        {
          guildId: this.config.get<string>('GUILD_ID'),
          channelId: this.config.get<string>('GNOMOS_CHANNEL_ID'),
        },
        () => this.bucket.fetchBucketData<unknown>('birthdays.json'),
        new ScheduledNotices(this.redis),
      )
    } catch (error) {
      this.logger
        .createLogger('birthday-check')
        .error({ error: describeError(error) }, 'Birthday scheduling failed; safe to retry')
    }
  }
}
