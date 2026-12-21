/**
 * The pool of ten test-OTP phone numbers (supabase/fixtures/e2e-credentials.json). GoTrue enforces unique phones and
 * the database is reset once per run, so a retry, the mobile project or a second spec must never reuse a number:
 * draw the next free one. "In use" compares digits only (GoTrue stores phones without the plus).
 */
export interface TestPhone {
  phone: string;
  code: string;
}

export function digits(phone: string): string {
  return phone.replace(/^\+/, '');
}

export function createPhonePool(
  testOtp: Record<string, string>,
  start: number,
  inUse: () => Promise<ReadonlySet<string>> | ReadonlySet<string>,
) {
  const numbers = Object.keys(testOtp).sort();
  let counter = 0;
  const drawn = new Set<string>();
  return {
    size: numbers.length,
    async next(): Promise<TestPhone> {
      const used = await inUse();
      for (let step = 0; step < numbers.length; step += 1) {
        const index = (start + counter + step) % numbers.length;
        const phone = numbers[index] ?? '';
        if (used.has(digits(phone)) || drawn.has(phone)) continue;
        drawn.add(phone);
        counter += step + 1;
        return { phone: phone.startsWith('+') ? phone : `+${phone}`, code: testOtp[phone] ?? '' };
      }
      throw new Error(
        `the test phone pool is exhausted: all ${numbers.length} numbers are in use; run npm run stack:prepare to free them`,
      );
    },
  };
}
