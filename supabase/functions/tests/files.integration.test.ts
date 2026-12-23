/**
 * `resource-download` and `avatar-resize` on a running full stack: a plain file is signed as it is,
 * a ritual comes back as a copy with the reader's name on every page, and a picture comes back small,
 * without EXIF data, with the original gone.
 */
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  fn,
  persona,
  resetLimits,
  root,
  rpc,
  running,
  serviceKey,
  tokenOf,
  url,
} from '../../tools/functions-stack';

const fixtures = path.join(root, 'supabase/functions');

async function storage(
  method: string,
  object: string,
  token: string,
  body?: Buffer,
  type?: string,
) {
  return fetch(`${url}/storage/v1/object/${object}`, {
    method,
    headers: {
      apikey: token === serviceKey ? serviceKey : token,
      authorization: `Bearer ${token}`,
      ...(type && { 'content-type': type }),
    },
    ...(body && { body: new Uint8Array(body) }),
  });
}

describe.skipIf(!running)('files on a full stack', () => {
  let admin: string;
  let member: string;
  const resources: string[] = [];
  const work = mkdtempSync(path.join(tmpdir(), 'dm-files-'));

  beforeAll(async () => {
    await resetLimits();
    admin = await tokenOf('u-admin');
    member = await tokenOf('u-member');
  });
  afterAll(async () => {
    for (const id of resources) {
      await rpc('archive_resource', { p_id: id, p_request_id: randomUUID() }, admin);
    }
    rmSync(work, { recursive: true, force: true });
  });

  /** Uploads a fixture PDF the way the app does and returns the resource's id. */
  async function upload(category: 'meetings' | 'rituals') {
    const bytes = readFileSync(path.join(fixtures, 'resource-download/fixtures/thirty-pages.pdf'));
    const reservation = await rpc<{ uploadId: string; path: string }>(
      'begin_resource_upload',
      {
        p_chapter_id: null,
        p_file_name: 'fixture.pdf',
        p_file_type: 'pdf',
        p_file_size: bytes.length,
      },
      admin,
    );
    const stored = await storage(
      'POST',
      `resources/${reservation.path}`,
      admin,
      bytes,
      'application/pdf',
    );
    expect(stored.status).toBe(200);
    const created = await rpc<{ id: string }>(
      'create_resource',
      {
        p_upload_id: reservation.uploadId,
        p_input: {
          translations: { en: { title: `Files ${category} ${Date.now()}`, description: '' } },
          category,
          language: 'both',
          fileType: 'pdf',
          fileName: 'fixture.pdf',
          fileSize: bytes.length,
          version: '1.0',
          chapterId: null,
          visibility: 'all_members',
        },
        p_request_id: randomUUID(),
      },
      admin,
    );
    resources.push(created.id);
    return { id: created.id, size: bytes.length };
  }

  const download = (token: string | undefined, resourceId: string) =>
    fn<{
      url: string;
      contentType: string;
      fileSize: number;
      watermarkedFor: { en: string; bg: string } | null;
    }>('resource-download', { token, body: { resourceId } });

  it('signs an ordinary file as it is', async () => {
    const file = await upload('meetings');
    const answer = await download(member, file.id);
    expect(answer.status).toBe(200);
    expect(answer.body.watermarkedFor).toBeNull();
    const bytes = await (await fetch(answer.body.url)).arrayBuffer();
    expect(bytes.byteLength).toBe(file.size);
  });

  it("puts the reader's name on every page of a ritual, and refuses the anonymous", async () => {
    const file = await upload('rituals');
    const answer = await download(member, file.id);
    expect(answer.status).toBe(200);
    const name = answer.body.watermarkedFor?.bg ?? '';
    expect(name).not.toBe('');
    const copy = path.join(work, 'copy.pdf');
    writeFileSync(copy, Buffer.from(await (await fetch(answer.body.url)).arrayBuffer()));
    const pages = JSON.parse(
      execFileSync(
        path.join(root, 'scripts/deno.sh'),
        [
          'run',
          '--allow-read',
          '--allow-env',
          path.join(fixtures, 'resource-download/testing/pdfText.ts'),
          copy,
        ],
        { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
      ),
    ) as string[];
    expect(pages).toHaveLength(30);
    for (const page of pages) expect(page).toContain(name);
    expect((await download(undefined, file.id)).status).toBe(401);
  });

  it('resizes a picture, drops its EXIF data and removes the original', async () => {
    const userId = persona('u-member').id;
    const original = `${userId}/avatar/${randomUUID()}.jpg`;
    const bytes = readFileSync(path.join(fixtures, 'avatar-resize/fixtures/photo-gps.jpg'));
    expect((await storage('POST', `avatars/${original}`, member, bytes, 'image/jpeg')).status).toBe(
      200,
    );
    const foreign = await fn('avatar-resize', {
      token: admin,
      body: { path: original },
    });
    expect(foreign.status).toBe(403);
    const answer = await fn<{ path: string; width: number; height: number }>('avatar-resize', {
      token: member,
      body: { path: original },
    });
    expect(answer.status).toBe(200);
    expect(answer.body).toMatchObject({ width: 512, height: 512 });
    const copy = await storage('GET', `avatars/${answer.body.path}`, serviceKey);
    expect(copy.status).toBe(200);
    expect(Buffer.from(await copy.arrayBuffer()).includes('Exif')).toBe(false);
    expect((await storage('GET', `avatars/${original}`, serviceKey)).status).not.toBe(200);
    await fetch(`${url}/storage/v1/object/avatars`, {
      method: 'DELETE',
      headers: {
        apikey: serviceKey,
        authorization: `Bearer ${serviceKey}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ prefixes: [answer.body.path] }),
    });
  });

  it("cleans an event photo with the caller's own rights: the organizer may, a member may not", async () => {
    const listed = await rpc<{ items?: { id: string; status: string }[] }>(
      'list_events',
      { p_query: {} },
      admin,
    );
    const event = (listed.items ?? []).find((e) => e.status !== 'cancelled');
    expect(event).toBeDefined();
    if (!event) return;
    const original = `events/${event.id}/${randomUUID()}.jpg`;
    const bytes = readFileSync(path.join(fixtures, 'avatar-resize/fixtures/photo-gps.jpg'));
    expect(
      (await storage('POST', `event-images/${original}`, admin, bytes, 'image/jpeg')).status,
    ).toBe(200);
    // A member can read the event's image but not write beside it: refused, the original stays.
    const refused = await fn('avatar-resize', {
      token: member,
      body: { path: original, bucket: 'event-images' },
    });
    expect(refused.status).not.toBe(200);
    expect((await storage('GET', `event-images/${original}`, serviceKey)).status).toBe(200);
    const answer = await fn<{ path: string }>('avatar-resize', {
      token: admin,
      body: { path: original, bucket: 'event-images' },
    });
    expect(answer.status).toBe(200);
    expect(answer.body.path.startsWith(`events/${event.id}/`)).toBe(true);
    const copy = await storage('GET', `event-images/${answer.body.path}`, serviceKey);
    expect(copy.status).toBe(200);
    expect(Buffer.from(await copy.arrayBuffer()).includes('Exif')).toBe(false);
    expect((await storage('GET', `event-images/${original}`, serviceKey)).status).not.toBe(200);
    await fetch(`${url}/storage/v1/object/event-images`, {
      method: 'DELETE',
      headers: {
        apikey: serviceKey,
        authorization: `Bearer ${serviceKey}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ prefixes: [answer.body.path] }),
    });
  });
});
