import { Module } from '@nestjs/common'
import { ScheduleModule as NestScheduleModule } from '@nestjs/schedule'
import { BirthdayCheckTask } from './birthday-check.task.js'
import { BucketModule } from '../services/bucket/bucket.module.js'
import { LoggerModule } from '../services/logger/logger.module.js'
import { ConfigModule } from '../config/config.module.js'
import { ReliableNoticesTask } from './reliable-notices.task.js'

@Module({
  imports: [NestScheduleModule.forRoot(), BucketModule, LoggerModule, ConfigModule],
  providers: [BirthdayCheckTask, ReliableNoticesTask],
})
export class ScheduleModule {}
