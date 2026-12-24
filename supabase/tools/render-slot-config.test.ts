import { execFileSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const repo = path.resolve(import.meta.dirname, '../..');
const scriptPath = path.join(repo, 'scripts/render-slot-config.mjs');

interface Rendered {
  project_id: string;
  analytics: { enabled: boolean };
  api: { port: number };
  db: { port: number; shadow_port: number };
  local_smtp: { port: number };
  edge_runtime: { inspector_port: number; secrets?: Record<string, string> };
  functions: Record<string, { verify_jwt: boolean; import_map: string }>;
  auth: {
    site_url: string;
    additional_redirect_urls: string[];
    rate_limit?: Record<string, number>;
    sms: { test_otp?: Record<string, string> };
    email: { template?: unknown };
    hook: Record<string, { enabled: boolean; uri: string }>;
  };
}
interface Module {
  renderConfig: (root: string, slot: number, options?: { stack?: string }) => Rendered;
  writeSlot: (root: string, slot: number, config: Rendered, options?: { copy?: boolean }) => string;
  MAX_SLOT: number;
}

async function load(): Promise<Module> {
  return (await import(/* @vite-ignore */ scriptPath)) as Module;
}

let root: string;
beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'render-slot-'));
  cpSync(path.join(repo, 'supabase/config.jsonc'), path.join(root, 'supabase/config.jsonc'), {
    recursive: true,
  });
  cpSync(path.join(repo, 'supabase/fixtures'), path.join(root, 'supabase/fixtures'), {
    recursive: true,
  });
  for (const folder of ['functions', 'contracts']) {
    cpSync(path.join(repo, 'supabase', folder), path.join(root, 'supabase', folder), {
      recursive: true,
    });
  }
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('renderConfig', () => {
  it('shifts every port by 1000 * slot and renames the project', async () => {
    const { renderConfig } = await load();
    const config = renderConfig(root, 2);
    expect(config.project_id).toBe('dm-slot2');
    expect(config.api.port).toBe(54321 + 2000);
    expect(config.db.port).toBe(54322 + 2000);
    expect(config.db.shadow_port).toBe(54320 + 2000);
    expect(config.local_smtp.port).toBe(54324 + 2000);
    expect(config.analytics.enabled).toBe(false);
  });

  it('adds the e2e overrides only for the full stack', async () => {
    const { renderConfig } = await load();
    const plain = renderConfig(root, 9);
    expect(plain.auth.site_url).toBe('http://127.0.0.1:5173');
    expect(plain.auth.rate_limit).toBeUndefined();
    expect(plain.auth.sms.test_otp).toBeUndefined();

    const full = renderConfig(root, 9, { stack: 'full' });
    expect(full.auth.site_url).toBe('http://localhost:5009');
    expect(full.auth.additional_redirect_urls).toEqual([
      'http://localhost:5009',
      'http://127.0.0.1:5009',
    ]);
    expect(Object.keys(full.auth.rate_limit ?? {}).sort()).toEqual([
      'anonymous_users',
      'email_sent',
      'sign_in_sign_ups',
      'sms_sent',
      'token_refresh',
      'token_verifications',
      'web3',
    ]);
    expect(Object.values(full.auth.rate_limit ?? {}).every((v) => v === 1000)).toBe(true);
    expect(Object.keys(full.auth.sms.test_otp ?? {})).toHaveLength(10);
    // The send_email hook sends every GoTrue mail, so no mail template is configured.
    expect(full.auth.email.template).toBeUndefined();
  });

  it('differs from the committed file only in ports, project id, analytics and the e2e overrides', async () => {
    const { renderConfig } = await load();
    const committed = renderConfig(root, 1);
    const full = renderConfig(root, 1, { stack: 'full' });
    const strip = (c: Rendered) => {
      const copy = JSON.parse(JSON.stringify(c)) as Rendered;
      delete copy.auth.rate_limit;
      delete copy.auth.sms.test_otp;
      delete copy.edge_runtime.secrets;
      copy.auth.site_url = '';
      copy.auth.additional_redirect_urls = [];
      return copy;
    };
    expect(strip(full)).toEqual(strip(committed));
  });

  it('gives the functions the fake environment and the origins of the slot, in the full stack only', async () => {
    const { renderConfig } = await load();
    expect(renderConfig(root, 9).edge_runtime.secrets).toBeUndefined();
    const secrets = renderConfig(root, 9, { stack: 'full' }).edge_runtime.secrets ?? {};
    expect(secrets.APP_ORIGINS).toBe('http://localhost:5009,http://127.0.0.1:5009');
    expect(secrets.DM_ENV).toBe('local');
    expect(secrets.EMAIL_PROVIDER).toBe('sink');
    expect(secrets.SMS_PROVIDER).toBe('sink');
    // card payments through the sink on the local test stack only; .env.example keeps them disabled
    expect(secrets.PAYMENTS_PROVIDER).toBe('sink');
    expect(secrets.STRIPE_WEBHOOK_SECRET).toMatch(/^whsec_local_only_not_a_secret_/);
    expect(secrets.STRIPE_SECRET_KEY).toBeUndefined();
    expect(secrets.EMAIL_FROM).toBe('My DeMolay Bulgaria <no-reply@example.org>');
    // the CLI refuses names it sets itself
    expect(Object.keys(secrets).filter((name) => name.startsWith('SUPABASE_'))).toEqual([]);
    for (const name of ['CODE_HMAC_PEPPER', 'CRON_SECRET', 'SCHEDULER_KEY', 'SINK_VIEW_TOKEN']) {
      expect(secrets[name], name).toMatch(/^local-only-not-a-secret-/);
    }
    for (const name of ['SEND_EMAIL_HOOK_SECRET', 'SEND_SMS_HOOK_SECRET']) {
      const [version, value = ''] = (secrets[name] ?? '').split(',whsec_');
      expect(version, name).toBe('v1');
      expect(Buffer.from(value, 'base64').toString('utf8')).toMatch(/^local-only-not-a-secret-/);
    }
  });

  it('moves the address of an HTTP hook with the API port and leaves a database hook alone', async () => {
    const { renderConfig } = await load();
    const file = path.join(root, 'supabase/config.jsonc');
    const hook = '"custom_access_token": {';
    const text = readFileSync(file, 'utf8');
    writeFileSync(
      file,
      text.replace(
        hook,
        `"probe": { "enabled": true, "uri": "http://host.docker.internal:54321/functions/v1/x" },\n${hook}`,
      ),
    );
    const config = renderConfig(root, 9);
    expect(config.auth.hook.probe?.uri).toBe('http://host.docker.internal:63321/functions/v1/x');
    expect(config.auth.hook.custom_access_token?.uri).toBe(
      'pg-functions://postgres/public/custom_access_token_hook',
    );
  });

  it('keeps the highest port of slot 11 below 65535 and refuses slots out of range', async () => {
    const { renderConfig, MAX_SLOT } = await load();
    const config = renderConfig(root, 11, { stack: 'full' });
    expect(MAX_SLOT).toBe(11);
    expect(config.api.port).toBe(65321);
    expect(config.local_smtp.port).toBe(65324);
    const ports = [
      config.api.port,
      config.db.port,
      config.db.shadow_port,
      config.local_smtp.port,
      config.edge_runtime.inspector_port,
    ];
    expect(Math.max(...ports)).toBeLessThan(65535);
    expect(() => renderConfig(root, 12)).toThrow(/1 to 11/);
    expect(() => renderConfig(root, 0)).toThrow(/1 to 11/);
  });

  it('never touches the committed config', async () => {
    const { renderConfig, writeSlot } = await load();
    const before = readFileSync(path.join(root, 'supabase/config.jsonc'), 'utf8');
    writeSlot(root, 3, renderConfig(root, 3, { stack: 'full' }));
    expect(readFileSync(path.join(root, 'supabase/config.jsonc'), 'utf8')).toBe(before);
  });
});

describe('writeSlot', () => {
  it('copies templates next to the config (the CLI refuses a link out of the project) and keeps the file in place', async () => {
    const { renderConfig, writeSlot } = await load();
    mkdirSync(path.join(root, 'supabase/templates'));
    writeFileSync(path.join(root, 'supabase/templates/mail.html'), '<p>test</p>');
    const dir = writeSlot(root, 4, renderConfig(root, 4, { stack: 'full' }));
    const template = path.join(dir, 'templates/mail.html');
    expect(existsSync(template)).toBe(true);
    expect(lstatSync(path.join(dir, 'templates')).isSymbolicLink()).toBe(false);
    const inode = lstatSync(template).ino;
    writeSlot(root, 4, renderConfig(root, 4, { stack: 'full' }));
    expect(lstatSync(template).ino).toBe(inode);
  });

  it('copies functions and contracts in place, without tests and real environment files', async () => {
    const { renderConfig, writeSlot } = await load();
    const source = path.join(root, 'supabase/functions');
    writeFileSync(path.join(source, '.env'), 'RESEND_API_KEY=real');
    writeFileSync(path.join(source, 'health/x.test.ts'), '');
    const write = () => writeSlot(root, 9, renderConfig(root, 9, { stack: 'full' }));
    const dir = write();
    const health = path.join(dir, 'functions/health/index.ts');
    expect(lstatSync(path.join(dir, 'functions')).isSymbolicLink()).toBe(false);
    expect(existsSync(path.join(dir, 'contracts/functions.ts'))).toBe(true);
    expect(existsSync(path.join(dir, 'functions/.env'))).toBe(false);
    expect(existsSync(path.join(dir, 'functions/health/x.test.ts'))).toBe(false);

    const inode = lstatSync(health).ino;
    writeFileSync(path.join(source, 'health/index.ts'), '// edited\n');
    mkdirSync(path.join(source, 'temporary'));
    write();
    expect(readFileSync(health, 'utf8')).toBe('// edited\n');
    expect(lstatSync(health).ino).toBe(inode);
    expect(existsSync(path.join(dir, 'functions/temporary'))).toBe(true);
    rmSync(path.join(source, 'temporary'), { recursive: true });
    write();
    expect(existsSync(path.join(dir, 'functions/temporary'))).toBe(false);
  });
});

describe('local-hook-secrets.sh', () => {
  it('exports the fake values, never the ones of the caller', () => {
    const out = execFileSync(
      'bash',
      ['-c', '. "$ROOT/scripts/lib/local-hook-secrets.sh"; echo "$SEND_EMAIL_HOOK_SECRET"'],
      {
        encoding: 'utf8',
        env: { ...process.env, ROOT: repo, SEND_EMAIL_HOOK_SECRET: 'v1,whsec_real' },
      },
    );
    const example = readFileSync(path.join(repo, 'supabase/functions/.env.example'), 'utf8');
    expect(out.trim()).not.toBe('v1,whsec_real');
    expect(example).toContain(`SEND_EMAIL_HOOK_SECRET=${out.trim()}\n`);
  });
});
