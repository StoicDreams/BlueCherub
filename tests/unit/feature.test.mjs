import { test, expect, openPage, signIn, expectSignedIn, readText, WEBAPP, ROOT_FILES } from './support/site.mjs';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const GUIDE = join(ROOT_FILES, 'guide', 'studio-guide.md');

/** Every studio screenshot and clip a file refers to, such as /img/screenshots/studio/rig-layers.png. */
function screenshotRefs(file) {
    return [...readText(file).matchAll(/\/img\/screenshots\/studio\/[\w-]+\.(png|mp4)/g)].map(match => match[0]);
}

test.describe('app-feature', () => {
    test('never starts clips for visitors who prefer reduced motion', async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await openPage(page, '/');
        const feature = page.locator('app-feature[video]').first();
        await feature.scrollIntoViewIfNeeded();
        await expect(feature.getByRole('button', { name: 'Play clip' })).toBeVisible();
        // The clip decides whether to play when it comes into view, which is when it gets its visible attribute.
        await expect(feature).toHaveAttribute('visible');
        await expect.poll(() => feature.locator('video').evaluate(el => el.paused)).toBe(true);
    });

    test('every screenshot and clip the home page and guide use exists', () => {
        const refs = [...screenshotRefs(join(WEBAPP, 'd', 'root.md')), ...screenshotRefs(GUIDE)];
        expect(refs.filter(ref => ref.endsWith('.mp4')).length).toBeGreaterThan(4);
        // Each MP4 clip has a WebM (AV1) twin for browsers without H.264.
        const files = [...refs, ...refs.filter(ref => ref.endsWith('.mp4')).map(ref => ref.replace(/\.mp4$/, '.webm'))];
        const missing = files.filter(ref => !existsSync(join(ROOT_FILES, ref)));
        expect(missing, 'Run PowerShell/screenshots.ps1 (clips need ffmpeg), or fix the path').toEqual([]);
    });
});

test.describe('guide', () => {
    test('the Guide page shows the studio guide', async ({ page }) => {
        await openPage(page, '/guide');
        await expect(page.getByRole('heading', { name: 'Getting started' })).toBeVisible();
        await expect(page.getByRole('heading', { name: 'Keyboard shortcuts' })).toBeVisible();
        // Every picture in the guide's file, however many it has now.
        const pictures = readText(GUIDE).match(/<app-feature /g).length;
        expect(pictures).toBeGreaterThan(0);
        await expect(page.locator('app-feature')).toHaveCount(pictures);
    });

    test('the studio has a Help bubble with the same guide', async ({ page }) => {
        await signIn(page, 1);
        await openPage(page, '/studio');
        await expectSignedIn(page, 1);
        // The studio's own Help bubble; the site-wide Search bubble is built on webui-page-help too.
        const help = page.locator('webui-page-help[storage-key="bluecherub-studio-help"]');
        await expect(help).toHaveCount(1);
        await help.evaluate(el => el.open());
        await expect.poll(() => help.evaluate(el => el.isOpen())).toBe(true);
        await expect(help.getByRole('heading', { name: 'Getting started' })).toBeVisible();
        await expect(help.getByRole('link', { name: 'Guide' })).toHaveAttribute('href', '/guide');
    });
});

test.describe('page metadata', () => {
    test('describes the animation studio and shares a real image', () => {
        const html = readText(join(WEBAPP, 'index.html'));
        expect(html).toContain('<title>Blue Cherub: Free Animation Studio</title>');
        expect(html).not.toMatch(/early development|Online dating|#FF2E46/i);
        expect(html).toMatch(/<meta property="og:image" content="https:\/\/www\.bluecherub\.com\/blue-cherub-share\.jpg">/);
        expect(html).toContain('<meta name="twitter:card" content="summary_large_image">');
        // Social sites need a 1200 by 630 JPEG or PNG, not SVG.
        const image = readFileSync(join(ROOT_FILES, 'blue-cherub-share.jpg'));
        expect([image[0], image[1]]).toEqual([0xff, 0xd8]);
        const manifest = JSON.parse(readText(join(ROOT_FILES, 'app.webmanifest')));
        expect(manifest.description).toMatch(/free animation studio/i);
    });
});
