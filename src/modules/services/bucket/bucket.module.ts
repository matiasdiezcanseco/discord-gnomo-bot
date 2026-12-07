import { Module } from '@nestjs/common';
import { BucketService } from './bucket.service.js';

@Module({
  providers: [BucketService],
  exports: [BucketService],
})
export class BucketModule {}
