import { cpSync, existsSync, lstatSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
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
  edge_runtime: { inspector_port: number };
  auth: {
    site_url: string;
    additional_redirect_urls: string[];
    rate_limit?: Record<string, number>;
    sms: { test_otp?: Record<string, string> };
    email: { template: { recovery: { content_path: string } } };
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
  cpSync(path.join(repo, 'supabase/templates'), path.join(root, 'supabase/templates'), {
    recursive: true,
  });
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
    expect(full.auth.email.template.recovery.content_path).toBe(
      './supabase/templates/recovery.html',
    );
  });

  it('differs from the committed file only in ports, project id, analytics and the e2e overrides', async () => {
    const { renderConfig } = await load();
    const committed = renderConfig(root, 1);
    const full = renderConfig(root, 1, { stack: 'full' });
    const strip = (c: Rendered) => {
      const copy = JSON.parse(JSON.stringify(c)) as Rendered;
      delete copy.auth.rate_limit;
      delete copy.auth.sms.test_otp;
      copy.auth.site_url = '';
      copy.auth.additional_redirect_urls = [];
      return copy;
    };
    expect(strip(full)).toEqual(strip(committed));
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
    const dir = writeSlot(root, 4, renderConfig(root, 4, { stack: 'full' }));
    const template = path.join(dir, 'templates/recovery.html');
    expect(existsSync(template)).toBe(true);
    expect(lstatSync(path.join(dir, 'templates')).isSymbolicLink()).toBe(false);
    const inode = lstatSync(template).ino;
    writeSlot(root, 4, renderConfig(root, 4, { stack: 'full' }));
    expect(lstatSync(template).ino).toBe(inode);
  });
});
