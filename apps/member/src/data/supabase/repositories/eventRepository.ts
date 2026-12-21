import { NotImplementedError } from '@/data/errors';
import type { EventRepository } from '@/data/repositories';

import type { SupabaseDeps } from '../rpc';

/**
 * Supabase implementation of `EventRepository`. Every method rejects with `NotImplementedError`
 * until the item that owns this domain replaces its stub (docs/milestones/M4a.md); `withTypedErrors`
 * turns the rejection into an `AppError`.
 */
export function createSupabaseEventRepository(_deps: SupabaseDeps): EventRepository {
  return {
    list: () => Promise.reject(new NotImplementedError('events.list')),
    get: () => Promise.reject(new NotImplementedError('events.get')),
    create: () => Promise.reject(new NotImplementedError('events.create')),
    update: () => Promise.reject(new NotImplementedError('events.update')),
    publish: () => Promise.reject(new NotImplementedError('events.publish')),
    cancel: () => Promise.reject(new NotImplementedError('events.cancel')),
    setImage: () => Promise.reject(new NotImplementedError('events.setImage')),
    obligatoryDayEvents: () =>
      Promise.reject(new NotImplementedError('events.obligatoryDayEvents')),
    setParticipantVisibility: () =>
      Promise.reject(new NotImplementedError('events.setParticipantVisibility')),
    setCapacity: () => Promise.reject(new NotImplementedError('events.setCapacity')),
    rsvp: () => Promise.reject(new NotImplementedError('events.rsvp')),
    myRsvp: () => Promise.reject(new NotImplementedError('events.myRsvp')),
    listParticipants: () => Promise.reject(new NotImplementedError('events.listParticipants')),
    participantTotals: () => Promise.reject(new NotImplementedError('events.participantTotals')),
    listAttendance: () => Promise.reject(new NotImplementedError('events.listAttendance')),
    recordAttendance: () => Promise.reject(new NotImplementedError('events.recordAttendance')),
    addNote: () => Promise.reject(new NotImplementedError('events.addNote')),
    exportCalendar: () => Promise.reject(new NotImplementedError('events.exportCalendar')),
  };
}
