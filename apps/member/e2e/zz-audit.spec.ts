import { writeFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

const OUT = process.env.AUDIT_OUT ?? '/tmp/audit.json';
const ROUTES = [
  '/login', '/signup', '/forgot-password', '/invite/c1a10000000000000000000000000003',
  '/', '/news', '/events', '/events/new', '/events/ev-ch1-meeting-next', '/events/ev-ch1-installation/edit',
  '/events/ev-ch1-past-meeting/attendance', '/chapter', '/resources', '/notifications', '/profile',
  '/onboarding', '/welcome', '/more', '/workspace', '/content', '/content/new', '/members',
  '/invitations', '/verification', '/verification?view=minors', '/helpdesk', '/helpdesk/queue', '/search?q=a',
  '/admin', '/admin/members', '/admin/chapters', '/admin/content', '/admin/events', '/admin/roles',
  '/admin/permissions', '/admin/mappings', '/admin/translations', '/admin/audit', '/admin/sync',
  '/admin/people', '/admin/waves', '/nope',
];

async function probe(page: Page) {
  return page.evaluate(() => {
    const vw = document.documentElement.clientWidth;
    const out = { overflow: [] as unknown[], small: [] as string[], font: [] as string[], attrs: [] as string[], wide: [] as string[] };
    const sig = (el: Element) => {
      const t = el.tagName.toLowerCase();
      const label = (el.getAttribute('aria-label') || el.textContent || el.getAttribute('name') || el.getAttribute('placeholder') || '').trim().slice(0, 30);
      const slot = el.getAttribute('data-slot') || '';
      return `${t}${slot ? '[' + slot + ']' : ''} "${label}"`;
    };
    const clipped = (el: Element) => { for (let a: Element | null = el; a; a = a.parentElement) { const r = a.getBoundingClientRect(); if (r.width <= 2 && r.height <= 2 && getComputedStyle(a).overflow === 'hidden') return true; } return false; };
    const visible = (el: Element) => {
      if (clipped(el)) return false;
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && s.opacity !== '0';
    };
    if (document.documentElement.scrollWidth > vw) out.overflow.push(document.documentElement.scrollWidth - vw);
    for (const el of document.querySelectorAll('body *')) {
      if (!visible(el)) continue;
      const r = el.getBoundingClientRect();
      if (r.right > vw + 1 && !el.closest('[data-scroll-x],.overflow-x-auto,[data-slot=table-container],[data-radix-scroll-area-viewport]') ) {
        if (!(el.closest('.sr-only'))) out.wide.push(sig(el) + ' right=' + Math.round(r.right));
      }
    }
    const inter = document.querySelectorAll('a[href],button,[role=button],[role=tab],[role=radio],[role=checkbox],[role=switch],[role=menuitem],input:not([type=hidden]),select,textarea,summary');
    for (const el of inter) {
      if (!visible(el)) continue;
      if (el.closest('.sr-only') || el.classList.contains('sr-only')) continue;
      if (el.matches('a.skip-link,[data-skip-link]')) continue;
      let r = el.getBoundingClientRect();
      // radio/checkbox visually small: use the label if any
      if (el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio')) {
        const lab = el.closest('label') || (el.id ? document.querySelector(`label[for="${el.id}"]`) : null);
        if (lab) r = lab.getBoundingClientRect();
      }
      const after = getComputedStyle(el, '::after');
      const aw = after.content !== 'none' && after.position === 'absolute' ? parseFloat(after.width) : 0;
      const ah = after.content !== 'none' && after.position === 'absolute' ? parseFloat(after.height) : 0;
      if (aw >= 43.5 && ah >= 43.5) continue;
      if (el instanceof HTMLSelectElement && el.getAttribute('aria-hidden') === 'true') continue;
      if (r.width < 44 - 0.5 || r.height < 44 - 0.5) out.small.push(`${sig(el)} ${Math.round(r.width)}x${Math.round(r.height)}`);
    }
    for (const el of document.querySelectorAll('input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=file]),select,textarea')) {
      if (!visible(el)) continue;
      const fs = parseFloat(getComputedStyle(el).fontSize);
      if (fs < 16) out.font.push(`${sig(el)} ${fs}px`);
      if (el instanceof HTMLInputElement) {
        out.attrs.push(`${el.type}|${el.name || el.id}|im=${el.inputMode}|ac=${el.autocomplete}|label=${(el.labels?.[0]?.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 25)}`);
      }
    }
    return out;
  });
}

for (const lang of ['en', 'bg']) for (const theme of ['light', 'dark']) for (const width of [390, 320]) {
  test(`audit ${lang} ${theme} ${width}`, async ({ page }) => {
    test.setTimeout(240_000);
    await page.setViewportSize({ width, height: width === 390 ? 844 : 640 });
    await page.addInitScript(([l, t]) => { try { sessionStorage.setItem('mdb.lang', l!); sessionStorage.setItem('mdb.theme', t!); } catch { /* */ } }, [lang, theme]);
    const result: Record<string, unknown> = {};
    const errs: string[] = [];
    page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
    for (const route of ROUTES.filter((r) => ['/login', '/signup', '/forgot-password'].some((p) => r === p) || r.startsWith('/invite'))) {
      await page.goto(route); await page.waitForLoadState('networkidle'); await page.waitForTimeout(400);
      result[route] = await probe(page);
    }
    await page.goto('/login');
    await page.getByRole('textbox', { name: /Username|Потребителско/ }).fill('admin.demo');
    await page.locator('input[type=password]').first().fill('Demo!Admin2026');
    await page.locator('form button[type=submit]').first().click();
    await expect(page).toHaveURL(/\/$/);
    for (const route of ROUTES.filter((r) => !['/login', '/signup', '/forgot-password'].includes(r) && !r.startsWith('/invite'))) {
      // client-side navigation keeps the mock database in the session
      await page.evaluate((r) => { window.history.pushState({}, '', r); window.dispatchEvent(new PopStateEvent('popstate')); }, route);
      await page.waitForTimeout(250);
      result[route] = await probe(page);
    }
    result.__errors = errs;
    writeFileSync(`${OUT}.${lang}.${theme}.${width}.json`, JSON.stringify(result, null, 1));
  });
}
