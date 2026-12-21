/// <reference types="node" />
/**
 * M4a.8 integration test: the resource library against the local full stack
 * (`npm run test:integration -- resource`). Signs in as the fixture personas and runs the real
 * adapter, so SQL, RLS and Storage decide. There is no edge runtime on the stack, so the download
 * is asserted at its SQL boundary (`request_resource_download`, what the function calls).
 */
import type { Json } from '@db/generated/database.types';
import { afterAll, describe, expect, it } from 'vitest';

import { ForbiddenError, NotFoundError, ValidationError } from '@/data/errors';
import type { Repositories } from '@/data/repositories';
import { idempotent } from '@/data/requestId';
import type { ResourceInput } from '@/domain';
import { e2eCredentials, personaTable, stackEnv } from '@/test/stack/env';

import { createSupabaseClient, createSwitchableStorage } from '../client';
import { toSupabaseError } from '../errors';
import { storageUploadError } from './resourceRepository';
import { createSupabaseRepositories } from '../index';
import type { SupabaseDeps } from '../rpc';
import { createUrlSigner } from '../storage';

const CH1 = 'c0a00000-0000-4000-8000-000000000001';
const MIB = 1024 * 1024;

const open: SupabaseDeps[] = [];
const sessions = new Map<string, { repositories: Repositories; deps: SupabaseDeps }>();

async function signIn(key: string) {
  const cached = sessions.get(key);
  if (cached) return cached;
  const record = personaTable()[key];
  if (!record) throw new Error(`unknown persona ${key}`);
  const env = stackEnv();
  const storage = createSwitchableStorage();
  const client = createSupabaseClient(
    { supabaseUrl: env.SUPABASE_URL, supabaseAnonKey: env.SUPABASE_ANON_KEY },
    { storage, autoRefreshToken: false },
  );
  const deps: SupabaseDeps = {
    client,
    env: { contractCheck: true, functionsEnabled: false },
    storage,
    signer: createUrlSigner(client),
  };
  open.push(deps);
  const repositories = createSupabaseRepositories(deps);
  await repositories.auth.login({
    username: record.email,
    password: e2eCredentials().password,
    remember: true,
  });
  await deps.client.rpc('onboarding_skip');
  const session = { repositories, deps };
  sessions.set(key, session);
  return session;
}

afterAll(() => {
  for (const deps of open) deps.signer.dispose();
});

let counter = 0;
const run = Date.now().toString(36);
function title(label: string): string {
  counter += 1;
  return `${label} ${run}-${counter}`;
}

/** A small valid PDF padded to `size` bytes (Storage checks the declared type and the size). */
function pdfFile(name: string, size = 12 * 1024): File {
  const head = '%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n';
  const bytes = new Uint8Array(size).fill(0x20);
  bytes.set(new TextEncoder().encode(head));
  return new File([bytes], name, { type: 'application/pdf' });
}

function input(name: string, overrides: Partial<ResourceInput> = {}): ResourceInput {
  return {
    translations: {
      en: { title: name, description: 'A document.' },
      bg: { title: `${name} (bg)`, description: 'Документ.' },
    },
    category: 'meetings',
    language: 'both',
    fileType: 'pdf',
    fileName: 'placeholder.pdf',
    fileSize: 1,
    version: '1.0',
    chapterId: CH1,
    visibility: 'all_members',
    ...overrides,
  };
}

describe('resource library', () => {
  it('uploads a real PDF, lists it, versions it, archives and restores it', async () => {
    const { repositories: officer } = await signIn('u-officer');
    const { repositories: member } = await signIn('u-member');
    const name = title('Rota');

    const created = await idempotent(() =>
      officer.resources.create(input(name), pdfFile('rota.pdf')),
    );
    expect(created).toMatchObject({
      fileName: 'rota.pdf',
      fileType: 'pdf',
      fileSize: 12 * 1024,
      version: '1.0',
      status: 'active',
      chapterId: CH1,
      downloadCount: 0,
    });

    expect((await member.resources.get(created.id)).id).toBe(created.id);
    expect((await member.resources.list({ search: name })).map((r) => r.id)).toEqual([created.id]);

    // The same version with a new file is refused; a new version replaces the file.
    const sameVersion = await idempotent(() =>
      officer.resources.update(created.id, input(name), pdfFile('rota-2.pdf', 14 * 1024)),
    ).catch((e: unknown) => e);
    expect(sameVersion).toBeInstanceOf(ValidationError);
    expect((sameVersion as ValidationError).fieldErrors.version).toBe(
      'resourcesDb.errors.versionUnchanged',
    );
    const replaced = await idempotent(() =>
      officer.resources.update(
        created.id,
        input(name, { version: '1.1' }),
        pdfFile('rota-2.pdf', 14 * 1024),
      ),
    );
    expect(replaced).toMatchObject({ version: '1.1', fileName: 'rota-2.pdf', fileSize: 14 * 1024 });

    // Metadata only, no file.
    const edited = await idempotent(() =>
      officer.resources.update(created.id, input(name, { version: '1.1', language: 'bg' })),
    );
    expect(edited.language).toBe('bg');
    expect(edited.fileName).toBe('rota-2.pdf');

    expect((await idempotent(() => officer.resources.archive(created.id))).status).toBe('archived');
    await expect(member.resources.get(created.id)).rejects.toBeInstanceOf(NotFoundError);
    expect(
      (await officer.resources.list({ search: name, includeArchived: true })).map((r) => r.id),
    ).toEqual([created.id]);
    expect((await idempotent(() => officer.resources.restore(created.id))).status).toBe('active');
  });

  it('refuses a ritual from a chapter officer, and accepts a national one from the coordinator', async () => {
    const { repositories: officer } = await signIn('u-officer');
    const { repositories: national } = await signIn('u-national-officer');
    const refused = await idempotent(() =>
      officer.resources.create(input(title('Ritual'), { category: 'rituals' }), pdfFile('r.pdf')),
    ).catch((e: unknown) => e);
    expect(refused).toBeInstanceOf(ForbiddenError);
    expect(refused).toMatchObject({ reason: 'permission_denied', permission: undefined });

    const ritual = await idempotent(() =>
      national.resources.create(
        input(title('Ritual'), { category: 'rituals', chapterId: null }),
        pdfFile('ritual.pdf'),
      ),
    );
    expect(ritual).toMatchObject({ category: 'rituals', chapterId: null });
  });

  it('a download of a ritual counts, writes the log row and names the reader', async () => {
    const { repositories: national } = await signIn('u-national-officer');
    const { deps: member } = await signIn('u-member');
    const ritual = await idempotent(() =>
      national.resources.create(
        input(title('Ritual log'), { category: 'rituals', chapterId: null }),
        pdfFile('log.pdf'),
      ),
    );
    const { data, error } = await member.client.rpc('request_resource_download', {
      p_id: ritual.id,
    });
    expect(error).toBeNull();
    const answer = data as { watermark: boolean; reader: { displayName: { en: string } } };
    expect(answer.watermark).toBe(true);
    expect(answer.reader.displayName.en.length).toBeGreaterThan(0);

    // The log is readable by audit readers only (RLS), so the sysadmin reads it.
    const { deps: admin } = await signIn('u-admin');
    const log = await admin.client
      .from('resource_download_log')
      .select('*')
      .eq('resource_id', ritual.id);
    expect(log.error).toBeNull();
    expect(log.data).toHaveLength(1);
    expect(log.data?.[0]).toMatchObject({
      user_id: personaTable()['u-member']?.id,
      watermarked: true,
    });
    const { repositories: viewer } = await signIn('u-member');
    expect((await viewer.resources.get(ritual.id)).downloadCount).toBe(1);
  });
});

describe('upload limits at the SQL and Storage boundary', () => {
  it('refuses a tampered declared size when the claim is made', async () => {
    const { deps } = await signIn('u-officer');
    const file = pdfFile('tamper.pdf');
    const { data, error } = await deps.client.rpc('begin_resource_upload', {
      p_chapter_id: CH1,
      p_file_name: 'tamper.pdf',
      p_file_type: 'pdf',
      p_file_size: 100,
    });
    expect(error).toBeNull();
    const reservation = data as { uploadId: string; path: string };
    const upload = await deps.client.storage
      .from('resources')
      .upload(reservation.path, file, { contentType: 'application/pdf', upsert: false });
    expect(upload.error).toBeNull();
    const claim = await deps.client.rpc('create_resource', {
      p_upload_id: reservation.uploadId,
      p_input: { ...input(title('Tampered')) } as unknown as Json,
      p_request_id: crypto.randomUUID(),
    });
    expect(claim.error?.message ?? '').toContain('resourcesDb.errors.fileSizeMismatch');
  });

  it('refuses more than 500 MiB at the reservation', async () => {
    const { deps } = await signIn('u-officer');
    const { error } = await deps.client.rpc('begin_resource_upload', {
      p_chapter_id: CH1,
      p_file_name: 'huge.zip',
      p_file_type: 'zip',
      p_file_size: 500 * MIB + 1,
    });
    expect(error).not.toBeNull();
    expect(toSupabaseError(error)).toBeInstanceOf(ValidationError);
  });

  it('lets 51 MiB through the reservation; a Storage 413 maps to the size message', async () => {
    const { deps } = await signIn('u-officer');
    const size = 51 * MIB;
    const { data, error } = await deps.client.rpc('begin_resource_upload', {
      p_chapter_id: CH1,
      p_file_name: 'big.zip',
      p_file_type: 'zip',
      p_file_size: size,
    });
    // The declared size is under 500 MiB, so SQL accepts the reservation.
    expect(error).toBeNull();
    expect((data as { path: string }).path).toMatch(/\.zip$/);
  });

  it('answers an oversized upload with statusCode 413, which the adapter maps to the size message', async () => {
    // The local Storage enforces the limit of the bucket (500 MiB for resources) and not the 50 MiB
    // project limit, so the 413 is provoked in the avatars bucket (2 MiB). Storage answers HTTP 400
    // with `statusCode: '413'`; the resource adapter maps that to the size ValidationError.
    const { deps } = await signIn('u-officer');
    const userId = personaTable()['u-officer']?.id ?? '';
    const blob = new Blob([new Uint8Array(3 * MIB)], { type: 'image/jpeg' });
    const upload = await deps.client.storage
      .from('avatars')
      .upload(`${userId}/avatar/too-big.jpg`, blob, { contentType: 'image/jpeg', upsert: false });
    expect(upload.error).not.toBeNull();
    expect(String((upload.error as { statusCode?: unknown }).statusCode)).toBe('413');
    const mapped = storageUploadError(upload.error, 'resources/x.pdf', 50);
    expect(mapped).toBeInstanceOf(ValidationError);
    expect((mapped as ValidationError).fieldErrors.file).toContain('common.errors.fileTooLarge');
  });
});
