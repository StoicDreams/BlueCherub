import { test, expect, openPage, signIn } from '../support/site.mjs';

// app-cherub-player needs webapp/pkg (the Rust scene evaluator), built by RunLocal.ps1 or wasm-pack.
test.describe('app-cherub-player', () => {
    test('loads the Blue Cherub scene on the home page and animates its parts', async ({ page }) => {
        await openPage(page, '/');
        const player = page.locator('app-cherub-player');
        await expect(player).toHaveAttribute('loaded', '');
        await expect(player.locator('.stage > svg')).toBeVisible();
        const wing = player.locator('[id="wing-back"]');
        await expect(wing).toHaveAttribute('transform', /^matrix\(/);
        // The frame keeps moving while it plays.
        const first = await player.evaluate(el => el.currentFrame);
        await expect.poll(() => player.evaluate(el => el.currentFrame)).not.toBe(first);
        await expect(player.getByRole('img', { name: /Blue Cherub standing with his bow drawn/ })).toBeVisible();
    });

    test('hovering the drawing shows no tooltip, while its play button keeps one', async ({ page }) => {
        await openPage(page, '/');
        const player = page.locator('app-cherub-player');
        await expect(player).toHaveAttribute('loaded', '');
        const tooltip = page.locator('body > .tooltip');
        // The button's tooltip opening shows the framework's tooltips are working on this page.
        await player.getByRole('button', { name: 'Pause animation' }).hover();
        await expect(tooltip).toHaveClass(/\bopen\b/);
        await expect(tooltip).toHaveText('Pause animation');
        // Over the drawing, the framework finds no label to show, so it closes the tooltip.
        await player.locator('.stage').hover();
        await expect(tooltip).toHaveClass(/\bclosed\b/);
    });

    test('the pause button stops the animation and play resumes it', async ({ page }) => {
        // The test moves the clock itself, to show that time passing does not move a paused animation.
        await page.clock.install();
        await openPage(page, '/');
        const player = page.locator('app-cherub-player');
        await expect(player).toHaveAttribute('loaded', '');
        await player.getByRole('button', { name: 'Pause animation' }).click();
        await expect.poll(() => player.evaluate(el => el.playing)).toBe(false);
        await expect(player.getByRole('button', { name: 'Play animation' })).toBeVisible();
        const paused = await player.evaluate(el => el.currentFrame);
        await page.clock.runFor(2000);
        await expect.poll(() => player.evaluate(el => el.currentFrame)).toBe(paused);
        await player.getByRole('button', { name: 'Play animation' }).click();
        await expect.poll(() => player.evaluate(el => el.currentFrame)).not.toBe(paused);
    });

    test('does not autoplay when the visitor prefers reduced motion', async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await openPage(page, '/');
        const player = page.locator('app-cherub-player');
        await expect(player).toHaveAttribute('loaded', '');
        await expect.poll(() => player.evaluate(el => el.playing)).toBe(false);
        await expect.poll(() => player.evaluate(el => el.currentFrame)).toBe(0);
        await expect(player.getByRole('button', { name: 'Play animation' })).toBeVisible();
    });

    test('removes scripts, event handlers, and outside links from SVG', async ({ page }) => {
        await openPage(page, '/');
        await expect(page.locator('app-cherub-player')).toHaveAttribute('loaded', '');
        const clean = await page.evaluate(() => window.appCherub.sanitizeSvg(`
<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 10 10" onload="alert(1)">
  <script>alert(2)</script>
  <foreignObject><div xmlns="http://www.w3.org/1999/xhtml">hi</div></foreignObject>
  <g id="part" onclick="alert(3)" fill="url(https://example.com/x)"><rect width="5" height="5" style="fill:red"/></g>
  <use href="https://example.com/a.svg#x"/>
  <use xlink:href="#part"/>
  <image href="https://example.com/track.png"/>
  <a href="javascript:alert(4)"><circle r="1"/></a>
  <linearGradient id="grad"><stop offset="0" stop-color="#fff"/></linearGradient>
  <rect fill="url(#grad)" width="1" height="1"/>
</svg>`).outerHTML);
        expect(clean).not.toMatch(/script|onload|onclick|foreignObject|example\.com|image|javascript|<a/i);
        expect(clean).toContain('id="part"');
        expect(clean).toContain('fill="url(#grad)"');
        expect(clean).toContain('linearGradient');
        expect(clean).toContain('xlink:href="#part"');
    });

    test('the Rust scene evaluator rejects bad scenes with a message', async ({ page }) => {
        await openPage(page, '/');
        await expect(page.locator('app-cherub-player')).toHaveAttribute('loaded', '');
        const message = await page.evaluate(async () => {
            try {
                await webui.worker.evaluate_scene(JSON.stringify({
                    rig: { formatVersion: 1, parts: { a: {} } },
                    scene: { formatVersion: 1, fps: 24, frameCount: 1, tracks: [{ part: 'b', property: 'x', keys: [{ frame: 0, value: 1 }] }] },
                }));
                return 'no error';
            } catch (ex) {
                return String(ex);
            }
        });
        expect(message).toContain('unknown part b');
    });
});

test.describe('app-cherub-player in moved groups', () => {
    test('turns a part inside a transformed group around its root-space pivot', async ({ page }) => {
        await openPage(page, '/');
        const player = page.locator('app-cherub-player');
        await expect(player).toHaveAttribute('loaded', '');
        const point = await player.evaluate(async el => {
            el.pause();
            const result = await el.loadData({
                svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200"><g transform="translate(100 0)"><rect id="arm" width="10" height="10"/></g></svg>',
                rig: { formatVersion: 1, parts: { arm: { pivot: [100, 0] } } },
                scene: { formatVersion: 1, fps: 24, frameCount: 1, tracks: [{ part: 'arm', property: 'rotate', keys: [{ frame: 0, value: 90 }] }] },
            });
            if (!result.ok) return result.error;
            const svg = el.shadowRoot.querySelector('.stage > svg');
            const arm = svg.querySelector('#arm');
            const m = window.appCherub.parentMatrix(arm, svg).multiply(window.appCherub.ownMatrix(arm));
            const p = m.transformPoint(new DOMPoint(10, 0));
            return [Math.round(p.x), Math.round(p.y)];
        });
        // The rect's far corner (110, 0) swings a quarter turn around (100, 0).
        expect(point).toEqual([100, 10]);
    });
});

test.describe('app-cherub-player swaps', () => {
    test('shows only the chosen swap drawing, so Blue Cherub blinks', async ({ page }) => {
        await openPage(page, '/');
        const player = page.locator('app-cherub-player');
        await expect(player).toHaveAttribute('loaded', '');
        const shown = frame => player.evaluate((el, frame) => {
            el.pause();
            el.showFrame(frame);
            const svg = el.svgElement;
            return ['eyes-open', 'eyes-closed'].map(id => svg.querySelector(`#${id}`).getAttribute('display') !== 'none');
        }, frame);
        await expect.poll(() => shown(0)).toEqual([true, false]);
        await expect.poll(() => shown(38)).toEqual([false, true]);
        await expect.poll(() => shown(40)).toEqual([true, false]);
    });
});

test('changed animation files show on the next load, on the home page and in the studio', async ({ page }) => {
    // A browser may use its saved copy of a file without asking for a newer one, unless the request says to check.
    await page.addInitScript(() => {
        window.animationRequests = [];
        const send = window.fetch;
        window.fetch = (url, options) => {
            if (`${url?.url || url}`.includes('/animations/')) window.animationRequests.push(options?.cache);
            return send(url, options);
        };
    });
    const requests = () => page.evaluate(() => window.animationRequests);
    await openPage(page, '/');
    await expect(page.locator('app-cherub-player')).toHaveAttribute('loaded', '');
    expect(await requests()).toEqual(Array(3).fill('no-cache'));

    await signIn(page, 1);
    await openPage(page, '/studio');
    const studio = page.locator('app-cherub-studio');
    // The Scene tab only fetches the sample for a project that doesn't have it yet, so it goes first.
    await studio.getByRole('tab', { name: 'Scene' }).click();
    await studio.locator('app-cherub-stage').getByRole('button', { name: 'Add Blue Cherub', exact: true }).last().click();
    await expect(studio.locator('app-cherub-stage .cast button')).toHaveText(['Blue Cherub']);
    await studio.getByRole('tab', { name: 'Rig' }).click();
    await studio.locator('app-cherub-rigger').getByRole('button', { name: 'Blue Cherub sample' }).click();
    await expect(studio.locator('app-cherub-rigger .status')).toContainText('Loaded blue-cherub.svg');
    await studio.getByRole('tab', { name: 'Animate' }).click();
    await studio.locator('app-cherub-animator').getByRole('button', { name: 'Blue Cherub sample' }).click();
    await expect(studio.locator('app-cherub-animator .status')).toContainText('Loaded the Blue Cherub idle scene');
    await expect.poll(async () => (await requests()).length).toBe(8);
    expect(await requests()).toEqual(Array(8).fill('no-cache'));
});
