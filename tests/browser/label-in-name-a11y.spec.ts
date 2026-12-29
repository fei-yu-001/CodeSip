import { createServer, type Server } from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { test, expect, type Page } from '@playwright/test';

const WORKBENCH_DIST = path.resolve('dist/workbench');
const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.json': 'application/json',
};

let workbenchServer: Server;
let workbenchUrl = '';

async function assertAllVisibleButtonsPassLabelInName(page: Page, contextLabel: string) {
  const results = await page.evaluate(() => {
    const normalize = (value: string) => value.replace(/\s+/g, ' ').trim();
    const isVisuallyHidden = (el: Element): boolean => {
      if (el.getAttribute('aria-hidden') === 'true') return true;
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden') return true;
      if (el.classList.contains('sr-only')) return true;
      if (
        style.position === 'absolute' &&
        style.overflow === 'hidden' &&
        (style.width === '1px' || style.height === '1px')
      ) {
        return true;
      }
      return false;
    };
    const isHiddenFromA11y = (el: Element): boolean => {
      if (el.getAttribute('aria-hidden') === 'true') return true;
      const style = window.getComputedStyle(el);
      return style.display === 'none' || style.visibility === 'hidden';
    };
    const visibleTextOf = (node: Node): string => {
      if (node.nodeType === Node.TEXT_NODE) return node.textContent || '';
      if (node.nodeType !== Node.ELEMENT_NODE) return '';
      const el = node as Element;
      if (isVisuallyHidden(el)) return '';
      let out = '';
      for (const child of el.childNodes) {
        const part = visibleTextOf(child);
        if (part) out += (out && !out.endsWith(' ') && !part.startsWith(' ') ? ' ' : '') + part;
      }
      return out;
    };
    const accessibleTextOf = (node: Node): string => {
      if (node.nodeType === Node.TEXT_NODE) return node.textContent || '';
      if (node.nodeType !== Node.ELEMENT_NODE) return '';
      const el = node as Element;
      if (isHiddenFromA11y(el)) return '';
      if (el.tagName === 'IMG') return el.getAttribute('alt') || '';
      const ariaLabel = el.getAttribute('aria-label');
      if (ariaLabel) return ariaLabel;
      let out = '';
      for (const child of el.childNodes) {
        const part = accessibleTextOf(child);
        if (part) out += (out && !out.endsWith(' ') && !part.startsWith(' ') ? ' ' : '') + part;
      }
      return out;
    };
    const accessibleNameOf = (btn: HTMLButtonElement): string => {
      const ariaLabel = btn.getAttribute('aria-label');
      if (ariaLabel && ariaLabel.trim()) return normalize(ariaLabel);
      const labelledBy = btn.getAttribute('aria-labelledby');
      if (labelledBy) {
        const parts = labelledBy
          .split(/\s+/)
          .map((id) => document.getElementById(id)?.textContent || '')
          .join(' ');
        if (parts.trim()) return normalize(parts);
      }
      return normalize(accessibleTextOf(btn));
    };

    const issues: Array<{
      className: string;
      visibleText: string;
      accessibleName: string;
      reason: string;
    }> = [];

    for (const btn of Array.from(document.querySelectorAll('button'))) {
      const rect = btn.getBoundingClientRect();
      const style = window.getComputedStyle(btn);
      if (
        style.display === 'none' ||
        style.visibility === 'hidden' ||
        rect.width === 0 ||
        rect.height === 0
      ) {
        continue;
      }
      const visibleText = normalize(visibleTextOf(btn));
      const accessibleName = accessibleNameOf(btn);
      if (!accessibleName) {
        issues.push({
          className: btn.className,
          visibleText,
          accessibleName,
          reason: 'missing accessible name (WCAG 4.1.2)',
        });
        continue;
      }
      if (visibleText) {
        const vNorm = visibleText.toLowerCase().replace(/\s+/g, '');
        const aNorm = accessibleName.toLowerCase().replace(/\s+/g, '');
        if (!aNorm.startsWith(vNorm)) {
          issues.push({
            className: btn.className,
            visibleText,
            accessibleName,
            reason: 'accessible name does not start with visible text (WCAG 2.5.3 / G208)',
          });
        }
      }
    }
    return issues;
  });

  expect(results, `Label in Name issues in ${contextLabel}`).toEqual([]);
}

test.beforeAll(async () => {
  workbenchServer = createServer(async (req, res) => {
    const urlPath = (req.url || '/').split('?')[0];
    if (urlPath === '/api/v1/system/capabilities') {
      res.writeHead(404);
      res.end();
      return;
    }
    let filePath = path.join(WORKBENCH_DIST, urlPath === '/' ? 'index.html' : urlPath);
    try {
      const stat = await fs.stat(filePath);
      if (stat.isDirectory()) filePath = path.join(WORKBENCH_DIST, 'index.html');
    } catch {
      filePath = path.join(WORKBENCH_DIST, 'index.html');
    }
    const ext = path.extname(filePath);
    const data = await fs.readFile(filePath);
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
    res.end(data);
  });
  await new Promise<void>((resolve) => workbenchServer.listen(0, '127.0.0.1', resolve));
  const address = workbenchServer.address();
  if (!address || typeof address === 'string') throw new Error('Failed to bind workbench server');
  workbenchUrl = `http://127.0.0.1:${address.port}`;
});

test.afterAll(async () => {
  await new Promise<void>((resolve) => workbenchServer.close(() => resolve()));
});

test('workbench buttons satisfy WCAG 2.2 SC 2.5.3 Label in Name across states', async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, 'Desktop 1280x800 audit viewport');
  await page.setViewportSize({ width: 1280, height: 800 });

  await page.goto(`${workbenchUrl}/overview`, { waitUntil: 'networkidle' });
  await expect(page.getByRole('button', { name: /^素笺·代码本/ })).toBeVisible();
  await expect(page.getByRole('button', { name: '搜索笔记、命令…', exact: true })).toBeVisible();
  await expect(page.locator('.search-kbd')).toHaveAttribute('aria-hidden', 'true');
  await assertAllVisibleButtonsPassLabelInName(page, 'workbench /overview');

  await page.goto(`${workbenchUrl}/reader`, { waitUntil: 'networkidle' });
  await assertAllVisibleButtonsPassLabelInName(page, 'workbench /reader (locked)');

  await page.fill('#vault-passphrase', 'codesip');
  await page.click('button[type="submit"]');
  await expect(page.locator('.article-title')).toHaveText('MaixCAM INT8 量化部署');

  // Verify CodeBlock stateful wrap & copy buttons update accessible names to match visible text
  const wrapBtn = page.locator('.code-head button').first();
  await expect(wrapBtn).toHaveAccessibleName('折行 / 滚动');
  await wrapBtn.click();
  await expect(wrapBtn).toHaveAccessibleName('已折行');

  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: async () => undefined },
    });
  });
  const copyBtn = page.locator('.code-head button').nth(1);
  await expect(copyBtn).toHaveAccessibleName(/^复制/);
  await copyBtn.click();
  await expect(copyBtn).toHaveAccessibleName(/^已复制/);
  await assertAllVisibleButtonsPassLabelInName(page, 'workbench /reader (unlocked)');

  await page.goto(`${workbenchUrl}/conflicts`, { waitUntil: 'networkidle' });
  await assertAllVisibleButtonsPassLabelInName(page, 'workbench /conflicts');
});

test('web shell and assistant buttons satisfy WCAG 2.2 SC 2.5.3 in zh and en locales', async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, 'Desktop 1280x800 audit viewport');
  await page.setViewportSize({ width: 1280, height: 800 });

  // Chinese locale (default)
  await page.goto('/', { waitUntil: 'networkidle' });
  await expect(page.locator('.brand-settings-trigger')).toHaveAccessibleName(/^CodeSip\s+系统设置$/);
  await expect(page.locator('.user-profile-btn')).toHaveAccessibleName(/^连接/);
  await expect(page.locator('.settings-trigger-btn')).toHaveAccessibleName('系统设置');
  await assertAllVisibleButtonsPassLabelInName(page, 'web / (zh)');

  // Open Qiqi assistant dialog and verify identity header + settings upload button
  await page.getByRole('button', { name: '阅读助手', exact: true }).first().click();
  const dialog = page.getByRole('dialog', { name: '阅读助手' });
  await expect(dialog).toBeVisible();
  const identityBtn = dialog.locator('.qiqi-assistant-identity');
  await expect(identityBtn).toHaveAccessibleName(/阅读助手 API 设置/);
  await assertAllVisibleButtonsPassLabelInName(page, 'web / (assistant zh)');

  await identityBtn.click();
  await expect(dialog.getByRole('button', { name: /^上传 TXT \/ MD/ })).toBeVisible();
  await assertAllVisibleButtonsPassLabelInName(page, 'web / (assistant settings zh)');
  await dialog.getByRole('button', { name: '关闭阅读助手' }).click();

  // Switch to English locale via System Settings dialog
  await page.locator('.settings-trigger-btn').click();
  const settingsDialog = page.getByRole('dialog', { name: '系统设置' });
  await expect(settingsDialog).toBeVisible();
  await settingsDialog.getByRole('button', { name: 'English', exact: true }).click();
  await settingsDialog.getByRole('button', { name: '关闭' }).click();

  await expect(page.locator('.brand-settings-trigger')).toHaveAccessibleName(/^CodeSip\s+Settings$/);
  await expect(page.locator('.user-profile-btn')).toHaveAccessibleName(/^Connect/);
  await expect(page.locator('.settings-trigger-btn')).toHaveAccessibleName('Settings');
  await expect(page.getByRole('button', { name: 'Assistant', exact: true }).first()).toBeVisible();
  await assertAllVisibleButtonsPassLabelInName(page, 'web / (en)');
});
