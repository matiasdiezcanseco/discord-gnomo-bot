import type { BirthdaySource } from '../../conversation/birthdays.js'
import type { ScheduledDelivery } from '../../conversation/scheduled-notices.js'

/**
 * Where invocations arrive and where replies/notices go: Discord in production, the terminal in
 * the local console. Schedulers and health depend only on this; everything else is shared.
 */
export abstract class Transport {
  abstract readonly name: string
  abstract isReady(): boolean
  abstract scheduledDelivery(source: BirthdaySource): ScheduledDelivery
}
