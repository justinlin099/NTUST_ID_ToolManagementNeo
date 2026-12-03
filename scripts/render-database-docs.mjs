import { chromium } from '@playwright/test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';

const directory = resolve('documentation/database');
const browser = await chromium.launch({ channel: 'msedge', headless: true });
try {
  const context = await browser.newContext({ offline: true });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(pathToFileURL(join(directory, 'Database-Design.html')).href);
  await page.evaluate(() => document.fonts.ready);
  await page.pdf({
    path: join(directory, 'Database-Design.pdf'),
    printBackground: true,
    preferCSSPageSize: true,
  });
  const svg = readFileSync(join(directory, 'ER-Diagram.svg'), 'utf8');
  await page.setContent(
    `<html><head><meta charset="utf-8"><style>@page{size:A3 landscape;margin:10mm}html,body{margin:0;padding:0}svg{width:100%;height:270mm;object-fit:contain}</style></head><body>${svg}</body></html>`,
  );
  await page.evaluate(() => document.fonts.ready);
  await page.pdf({
    path: join(directory, 'ER-Diagram.pdf'),
    printBackground: true,
    preferCSSPageSize: true,
  });
  const qa = resolve('.local/database-docs');
  mkdirSync(qa, { recursive: true });
  writeFileSync(
    join(qa, 'render-report.json'),
    JSON.stringify(
      {
        offline: true,
        pageErrors: errors,
        pdfs: ['Database-Design.pdf', 'ER-Diagram.pdf'],
        diagramSize: [2150, 1510],
      },
      null,
      2,
    ),
  );
  if (errors.length) throw new Error(errors.join('\n'));
  console.log('Rendered database documentation and standalone A3 ER diagram offline.');
} finally {
  await browser.close();
}
