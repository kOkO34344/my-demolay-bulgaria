import type { ID, User } from '@/domain';

import type { MemberRecord, UsageEventRow, UsageSessionRow } from '../../store/schema';
import type { SeedContext } from './context';

/**
 * Fictional usage (M2g.4): 90 days of sign-ins and feature use by the seeded members. Deterministic
 * (a fixed-seed generator, relative to the seed time). Addresses come only from the documentation
 * ranges 192.0.2.0/24, 198.51.100.0/24 and 203.0.113.0/24 (RFC 5737); minors' addresses are stored in
 * full like everyone else's (owner, 2026-12-22). Five cities, three of them outside Bulgaria.
 */

const DAY = 24 * 3600 * 1000;
export const USAGE_SEED_DAYS = 90;

export const USAGE_CITIES = [
  { countryCode: 'BG', region: 'Sofia City', city: 'Sofia', lat: 42.7, lon: 23.32, net: '192.0.2' },
  { countryCode: 'BG', region: 'Plovdiv', city: 'Plovdiv', lat: 42.14, lon: 24.75, net: '198.51.100' },
  { countryCode: 'RO', region: 'Bucharest', city: 'Bucharest', lat: 44.43, lon: 26.1, net: '203.0.113' },
  { countryCode: 'GR', region: 'Attica', city: 'Athens', lat: 37.98, lon: 23.73, net: '203.0.113' },
  { countryCode: 'DE', region: 'Berlin', city: 'Berlin', lat: 52.52, lon: 13.4, net: '198.51.100' },
] as const;

const FEATURES = ['home', 'news', 'events', 'eventDetail', 'resources', 'chapter', 'profile', 'notifications'];
const ACTIONS = ['resourceDownload', 'resourceSubmit', 'search'];
const DEVICES = [
  { deviceClass: 'phone', uaFamily: 'Safari' },
  { deviceClass: 'phone', uaFamily: 'Chrome' },
  { deviceClass: 'desktop', uaFamily: 'Firefox' },
  { deviceClass: 'tablet', uaFamily: 'Safari' },
] as const;

/** mulberry32: a tiny deterministic generator, so the demo looks the same on every load. */
function generator(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function isMinorAt(birthDate: string | null, at: Date): boolean {
  if (!birthDate) return true;
  const [y, m, d] = birthDate.split('-').map(Number);
  const eighteenth = Date.UTC((y ?? 0) + 18, (m ?? 1) - 1, d ?? 1);
  return at.getTime() < eighteenth;
}

export function seedUsage(
  ctx: SeedContext,
  members: Record<ID, MemberRecord>,
  users: Record<ID, User>,
): { sessions: UsageSessionRow[]; events: UsageEventRow[] } {
  const random = generator(20261222);
  const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)] as T;
  const people = Object.values(members)
    .filter((m) => users[m.id]?.status === 'active')
    .sort((a, b) => a.id.localeCompare(b.id));
  const sessions: UsageSessionRow[] = [];
  const events: UsageEventRow[] = [];
  people.forEach((member, index) => {
    // Most people sign in every few days; a few are frequent. The home city follows the chapter.
    const every = 2 + (index % 6);
    const home = USAGE_CITIES[index % 2 === 0 ? 0 : 1];
    for (let day = USAGE_SEED_DAYS - 1 - (index % every); day >= 1; day -= every) {
      const startedAt = new Date(ctx.now.getTime() - day * DAY);
      startedAt.setUTCHours(6 + Math.floor(random() * 14), Math.floor(random() * 60), 0, 0);
      const city = random() < 0.12 ? pick(USAGE_CITIES.slice(2)) : home;
      const device = pick(DEVICES);
      const id = `usage-s-${sessions.length + 1}`;
      const minor = isMinorAt(member.private.birthDate, startedAt);
      const count = 1 + Math.floor(random() * 4);
      const lastSeenAt = new Date(startedAt.getTime() + count * 4 * 60 * 1000);
      sessions.push({
        id,
        userId: member.id,
        chapterId: member.chapterId,
        memberType: member.memberType,
        isMinor: minor,
        startedAt: startedAt.toISOString(),
        lastSeenAt: lastSeenAt.toISOString(),
        ip: `${city.net}.${1 + ((index * 7 + day) % 250)}`,
        countryCode: city.countryCode,
        region: city.region,
        city: city.city,
        lat: city.lat,
        lon: city.lon,
        uaFamily: device.uaFamily,
        deviceClass: device.deviceClass,
      });
      for (let n = 0; n < count; n += 1) {
        const action = random() < 0.2;
        events.push({
          id: `usage-e-${events.length + 1}`,
          sessionId: id,
          userId: member.id,
          chapterId: member.chapterId,
          isMinor: minor,
          occurredAt: new Date(startedAt.getTime() + (n + 1) * 3 * 60 * 1000).toISOString(),
          kind: action ? 'feature' : 'page',
          featureKey: action ? pick(ACTIONS) : pick(FEATURES),
        });
      }
    }
  });
  return { sessions, events };
}
