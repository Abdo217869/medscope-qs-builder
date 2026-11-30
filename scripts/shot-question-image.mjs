// scripts/shot-question-image.mjs - Screenshot a question with an image in the sheet preview.
// Seeds IndexedDB with a demo image + localStorage with sample text containing
// the [Image: ...] marker, reloads, waits for the <img> to render, screenshots.
// Usage: npm run build && npx vite preview --port 4173 --strictPort & node scripts/shot-question-image.mjs
import { chromium } from 'playwright';
import { readFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'reference', 'question-images');
mkdirSync(outDir, { recursive: true });

const png = readFileSync(join(root, 'public', 'medscope-watermark-default.png'));
const dataUrl = `data:image/png;base64,${png.toString('base64')}`;

const SAMPLE = `# Anatomy

1- Which structure is shown in the figure?
[Image: qimg_demo1]
a) Patella *
b) Femur
c) Tibia
d) Fibula

2- Which bone is a sesamoid bone?
a) Patella *
b) Femur
c) Humerus
`;

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 1000 } });
  page.on('pageerror', (e) => console.log('PAGE ERROR:', e.message));
  await page.goto('http://localhost:4173/', { waitUntil: 'load' });

  // Seed: demo image record in IndexedDB + sample text in localStorage, then reload.
  await page.evaluate(async ({ dataUrl, sample }) => {
    await new Promise((resolve, reject) => {
      const req = indexedDB.open('medscope_store', 1);
      req.onupgradeneeded = (e) => {
        if (!e.target.result.objectStoreNames.contains('assets')) {
          e.target.result.createObjectStore('assets');
        }
      };
      req.onsuccess = (e) => {
        const tx = e.target.result.transaction('assets', 'readwrite');
        tx.objectStore('assets').put(
          { id: 'qimg_demo1', dataUrl, width: 512, height: 512, mime: 'image/png', name: 'demo.png' },
          'qimg_demo1'
        );
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      };
      req.onerror = () => reject(req.error);
    });
    localStorage.setItem('mq.raw', sample);
    localStorage.setItem('mq.key', '');
    // Skip the first-run tour overlay so the stepper is clickable.
    localStorage.setItem('mq.tourSeen', 'true');
  }, { dataUrl, sample: SAMPLE });

  await page.reload({ waitUntil: 'load' });
  // Dismiss the "previous work found" recovery banner if it shows.
  await page.locator('#btnDismissRecover').click({ timeout: 3000 }).catch(() => {});
  // The preview lives in step 3; on load the app shows step 1, so go there first.
  await page.locator('.step-btn[data-step="3"]').first().click();
  await page.waitForSelector('.page', { timeout: 15000 });
  await page.waitForSelector('.q-img', { timeout: 15000, state: 'visible' });
  const imgCount = await page.locator('.q-img').count();
  console.log('rendered question images:', imgCount);

  const firstPage = page.locator('.q:has(.q-img)').first();
  await firstPage.screenshot({ path: join(outDir, 'question-with-image.png') });
  console.log('saved preview:', join(outDir, 'question-with-image.png'));

  // Editor view: open step 2 and screenshot the card with its thumbnail.
  await page.locator('.step-btn[data-step="2"]').first().click();
  await page.waitForSelector('.qimg-thumb', { timeout: 15000 });
  const card = page.locator('.ecard').first();
  await card.screenshot({ path: join(outDir, 'question-image-editor.png') });
  console.log('saved editor:', join(outDir, 'question-image-editor.png'));
} finally {
  await browser.close();
}
