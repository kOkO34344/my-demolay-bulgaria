/**
 * CPU time and peak memory of one watermarking, each case in a fresh process:
 *   scripts/deno.sh run --allow-read --allow-env --allow-sys \
 *     supabase/functions/resource-download/testing/measure.ts <file.pdf>
 */
import { memoryUsage, resourceUsage } from 'node:process';

import { watermarkPdf } from '../watermark.ts';

const source = await Deno.readFile(Deno.args[0] as string);
const before = resourceUsage();
const marked = await watermarkPdf(source, {
  name: 'Александър Йовчев',
  date: '2027-01-05',
  code: '0a1b2c3d',
  readerId: '33333333-3333-4333-8333-333333333333',
  requestedAt: '2027-01-05T10:00:00.000Z',
});
const after = resourceUsage();
const cpu = after.userCPUTime + after.systemCPUTime - before.userCPUTime - before.systemCPUTime;
console.log(
  JSON.stringify({
    bytesIn: source.byteLength,
    bytesOut: marked.byteLength,
    cpuMs: Math.round(cpu / 1000),
    rssMb: Math.round(memoryUsage.rss() / 1e6),
    peakRssMb: Math.round(after.maxRSS / 1024),
  }),
);
