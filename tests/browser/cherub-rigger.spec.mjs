import { test, expect, openPage, signIn, expectSignedIn } from '../support/site.mjs';

// A poorly rigged SVG: no ids, shapes inside a moved group, a script, and a gradient referenced by id.
const messySvg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" width="200" height="100">
  <script>window.ranImportedScript = true</script>
  <defs><linearGradient id="shine"><stop offset="0" stop-color="#fff"/></linearGradient></defs>
  <g transform="translate(20,10)" fill="#2f7fe8">
    <rect x="0" y="0" width="40" height="40"/>
    <rect x="60" y="0" width="40" height="40" inkscape:label="Right arm"/>
    <circle cx="140" cy="20" r="15" fill="url(#shine)"/>
  </g>
  <g><g><ellipse cx="30" cy="80" rx="10" ry="5"/></g></g>
</svg>`;

async function openStudio(page) {
    await signIn(page, 1);
    await openPage(page, '/studio');
    await expectSignedIn(page, 1);
    const rigger = page.locator('app-cherub-rigger');
    await expect(rigger.getByRole('button', { name: 'Import SVG' })).toBeVisible();
    return rigger;
}

async function importSvg(rigger, text, name = 'messy.svg') {
    await rigger.locator('input[name="svg-file"]').setInputFiles({ name, mimeType: 'image/svg+xml', buffer: Buffer.from(text) });
    await expect(rigger.locator('.status')).toContainText(`Loaded ${name}`);
}

/**
 * Where each element is drawn on the page, to check that edits keep the drawing the same. The drawing is what this tool
 * makes, so its positions are its output, not styling, and tests check them.
 */
function boxes(rigger, ids) {
    return rigger.evaluate((el, ids) => ids.map(id => {
        const box = el.shadowRoot.querySelector(`.stage [id="${id}"]`).getBoundingClientRect();
        return [box.x, box.y, box.width, box.height].map(v => Math.round(v));
    }), ids);
}

// How a shape on the stage looks once every style applies.
const look = (rigger, id, property) => rigger.evaluate((el, [id, property]) => getComputedStyle(el.shadowRoot.querySelector(`.stage [id="${id}"]`))[property], [id, property]);

test.describe('app-cherub-rigger with drawings from other tools', () => {
    test('keeps the colors a drawing sets in a style element, as Illustrator does', async ({ page }) => {
        const rigger = await openStudio(page);
        await importSvg(rigger, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
  <defs><style>.cls-1, .cls-2 { fill: #ff0000 } .cls-2 { stroke: #00ff00; opacity: .5 } rect { fill: #0000ff } .bad { fill: url(https://example.com/x.svg#a) } #forced { fill: #123456 !important }</style></defs>
  <rect id="one" class="cls-1" width="20" height="20"/><rect id="two" class="cls-2" width="20" height="20"/>
  <rect id="plain" width="20" height="20"/><circle id="own" class="cls-1" style="fill:#ffff00" r="9"/>
  <circle id="forced" style="fill:#ffff00" r="9"/><circle id="outside" class="bad" r="9"/>
</svg>`, 'illustrator.svg');
        expect(await look(rigger, 'one', 'fill')).toBe('rgb(255, 0, 0)');
        expect(await look(rigger, 'two', 'stroke')).toBe('rgb(0, 255, 0)');
        expect(await look(rigger, 'two', 'opacity')).toBe('0.5');
        expect(await look(rigger, 'plain', 'fill')).toBe('rgb(0, 0, 255)');
        expect(await look(rigger, 'own', 'fill')).toBe('rgb(255, 255, 0)');
        expect(await look(rigger, 'forced', 'fill')).toBe('rgb(18, 52, 86)');
        const saved = await rigger.evaluate(el => el.svgText);
        expect(saved).not.toContain('<style');
        expect(saved).not.toContain('example.com');
    });

    test('swaps and opacity work on drawings with inline styles, as Inkscape writes', async ({ page }) => {
        const rigger = await openStudio(page);
        await importSvg(rigger, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
  <g id="mouth"><g id="smile" style="display:inline"><circle r="9"/></g><g id="scream" style="display:inline"><circle r="5"/></g><g id="frown" style="display:none"><circle r="7"/></g></g>
  <g id="ghost" style="opacity:1;fill:#ff0000"><circle r="4"/></g>
</svg>`, 'inkscape.svg');
        await rigger.evaluate(el => { el.makePart('mouth'); el.setSwaps('mouth', ['smile', 'scream', 'frown']); el.makePart('ghost'); });
        expect(await look(rigger, 'scream', 'display')).toBe('none');
        expect(await look(rigger, 'ghost', 'fill')).toBe('rgb(255, 0, 0)');
        await page.getByRole('tab', { name: 'Animate' }).click();
        const animator = page.locator('app-cherub-animator');
        await expect(animator.locator('.status')).toContainText('Using inkscape with 2 parts');
        await animator.evaluate(async el => { await el.setValue('ghost', 'opacity', 0.2); await el.setValue('mouth', 'swap', 2); });
        const played = (id, property) => animator.evaluate((el, [id, property]) => getComputedStyle(el.shadowRoot.querySelector('app-cherub-player').svgElement.querySelector(`#${id}`))[property], [id, property]);
        expect(await played('ghost', 'opacity')).toBe('0.2');
        expect(await played('smile', 'display')).toBe('none');
        expect(await played('scream', 'display')).toBe('none');
        // The one the artist hid shows when it's chosen.
        expect(await played('frown', 'display')).not.toBe('none');
    });
});

test.describe('app-cherub-rigger', () => {
    test('keeps a drawing\'s labels in what it saves, without showing them as tooltips on the stage', async ({ page }) => {
        const rigger = await openStudio(page);
        await importSvg(rigger, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" aria-label="My art">
  <title>A box</title>
  <rect id="box" title="The box" aria-label="Box" width="60" height="60"/>
</svg>`, 'labels.svg');
        // Saved and copied text has every label, in place.
        await expect.poll(() => rigger.evaluate(el => el.svgText)).toContain('aria-label="My art"');
        const saved = await rigger.evaluate(el => el.svgText);
        expect(saved).toContain('<title>A box</title>');
        expect(saved).toContain('title="The box"');
        expect(saved).toContain('aria-label="Box"');
        expect(saved).not.toContain('data-cherub');
        // Over the stage, the framework finds no label to show. The header's feedback button opening a tooltip first shows
        // the framework's tooltips are working on this page.
        const tooltip = page.locator('body > .tooltip');
        await page.getByRole('button', { name: 'Provide us your feedback' }).hover();
        await expect(tooltip).toHaveClass(/\bopen\b/);
        await rigger.locator('.stage [id="box"]').hover();
        await expect(tooltip).toHaveClass(/\bclosed\b/);
        // Undo restores the drawing with its labels too.
        await rigger.locator('app-cherub-layers').getByRole('button', { name: /^box/ }).click();
        await rigger.getByRole('button', { name: 'Make this a part' }).click();
        await rigger.getByRole('button', { name: 'Undo' }).click();
        await expect.poll(() => rigger.evaluate(el => Object.keys(el.rigData.parts))).toEqual([]);
        expect(await rigger.evaluate(el => el.svgText)).toContain('title="The box"');
    });


    test('groups and ungroups shapes without moving them, and undoes it', async ({ page }) => {
        const rigger = await openStudio(page);
        await importSvg(rigger, messySvg);
        const layers = rigger.locator('app-cherub-layers');
        const before = await boxes(rigger, ['bc-1-0', 'bc-1-1', 'bc-2-0-0']);
        await layers.getByRole('button', { name: /bc-1-0/ }).click();
        await layers.getByRole('button', { name: /bc-2-0-0/ }).click({ modifiers: ['Shift'] });
        await rigger.getByRole('button', { name: 'Group', exact: true }).click();
        await expect(rigger.locator('.status')).toContainText('Grouped 2 elements as group');
        await expect.poll(() => rigger.evaluate(el => el.selection)).toEqual(['group']);
        // Both shapes now sit in the new group, drawn where they were. Saving the project doesn't move them either.
        await expect(page.locator('app-cherub-project .state')).toHaveText('Saved in this browser');
        await expect.poll(() => rigger.evaluate(el => [...el.shadowRoot.querySelectorAll('.stage #group > *')].map(e => e.id))).toEqual(['bc-1-0', 'bc-2-0-0']);
        await expect.poll(() => boxes(rigger, ['bc-1-0', 'bc-1-1', 'bc-2-0-0'])).toEqual(before);

        await rigger.getByRole('button', { name: 'Ungroup' }).click();
        await expect.poll(() => rigger.evaluate(el => !!el.shadowRoot.querySelector('.stage #group'))).toBe(false);
        await expect.poll(() => boxes(rigger, ['bc-1-0', 'bc-2-0-0'])).toEqual([before[0], before[2]]);

        await rigger.getByRole('button', { name: 'Undo' }).click();
        await expect.poll(() => rigger.evaluate(el => !!el.shadowRoot.querySelector('.stage #group'))).toBe(true);
        await rigger.getByRole('button', { name: 'Undo' }).click();
        await expect.poll(() => rigger.evaluate(el => !!el.shadowRoot.querySelector('.stage #group'))).toBe(false);
        await expect.poll(() => rigger.evaluate(el => el.shadowRoot.querySelector('.stage [id="bc-1-0"]').parentElement.id)).toBe('bc-1');
        await rigger.getByRole('button', { name: 'Redo' }).click();
        await expect.poll(() => rigger.evaluate(el => !!el.shadowRoot.querySelector('.stage #group'))).toBe(true);
    });

    test('ungrouping keeps the group\'s fill on its children', async ({ page }) => {
        const rigger = await openStudio(page);
        await importSvg(rigger, messySvg);
        await rigger.locator('app-cherub-layers').getByRole('button', { name: /^bc-1\s*Group/ }).click();
        await rigger.getByRole('button', { name: 'Ungroup' }).click();
        await expect.poll(() => rigger.evaluate(el => ['bc-1-0', 'bc-1-2'].map(id => el.shadowRoot.querySelector(`.stage [id="${id}"]`).getAttribute('fill'))))
            .toEqual(['#2f7fe8', 'url(#shine)']);
    });

    test('clean up removes groups that do nothing', async ({ page }) => {
        const rigger = await openStudio(page);
        await importSvg(rigger, messySvg);
        const before = await boxes(rigger, ['bc-2-0-0']);
        await rigger.getByRole('button', { name: 'Clean up groups' }).click();
        await expect(rigger.locator('.status')).toContainText('Removed 2 groups');
        await expect.poll(() => rigger.evaluate(el => el.shadowRoot.querySelector('.stage [id="bc-2-0-0"]').parentElement.localName)).toBe('svg');
        await expect.poll(() => boxes(rigger, ['bc-2-0-0'])).toEqual(before);
    });

    test('makes parts with pivots and parents, and never allows a parent loop', async ({ page }) => {
        const rigger = await openStudio(page);
        await importSvg(rigger, messySvg);
        const layers = rigger.locator('app-cherub-layers');
        await layers.getByRole('button', { name: /^bc-1\s*Group/ }).click();
        await rigger.getByRole('button', { name: 'Make this a part' }).click();
        await layers.getByRole('button', { name: /Right arm/ }).click();
        await rigger.getByRole('button', { name: 'Make this a part' }).click();
        // The suggested pivot is the middle of the shape, in root coordinates (the group is moved by 20, 10).
        await expect.poll(() => rigger.evaluate(el => el.rigData.parts['bc-1-1'].pivot)).toEqual([100, 30]);
        await rigger.getByLabel('Attached to').selectOption('bc-1');
        await rigger.getByLabel('X').fill('82');
        await rigger.getByLabel('X').press('Tab');
        await expect.poll(() => rigger.evaluate(el => el.rigData.parts['bc-1-1'])).toEqual({ pivot: [82, 30], parent: 'bc-1' });
        await layers.getByRole('button', { name: /Part/ }).first().click();
        // bc-1 can't be attached to its own child.
        await expect(rigger.getByLabel('Attached to').locator('option')).toHaveText(['None']);
        await expect(layers.getByRole('button', { name: /Part/ })).toHaveCount(2);
    });

    test('tests a part in the preview with the scene evaluator', async ({ page }) => {
        const rigger = await openStudio(page);
        await importSvg(rigger, messySvg);
        await rigger.locator('app-cherub-layers').getByRole('button', { name: /Right arm/ }).click();
        await rigger.getByRole('button', { name: 'Make this a part' }).click();
        await rigger.getByRole('button', { name: 'Test', exact: true }).click();
        await expect(rigger.locator('.status')).toContainText('Testing bc-1-1');
        await expect(rigger.locator('.preview app-cherub-player')).toHaveAttribute('loaded', '');
        await rigger.getByRole('button', { name: 'Stop test' }).click();
        await expect(rigger.locator('.preview')).toBeHidden();
    });

    test('downloads the rigged SVG and rig, and opens them again', async ({ page }) => {
        const rigger = await openStudio(page);
        await importSvg(rigger, messySvg, 'My Character.svg');
        await rigger.locator('app-cherub-layers').getByRole('button', { name: /Right arm/ }).click();
        await rigger.getByRole('button', { name: 'Make this a part' }).click();
        const downloads = [];
        page.on('download', download => downloads.push(download));
        await rigger.getByRole('button', { name: 'Download rig' }).click();
        await expect.poll(() => downloads.length).toBe(2);
        const files = {};
        for (const download of downloads) {
            const stream = await download.createReadStream();
            const chunks = [];
            for await (const chunk of stream) chunks.push(chunk);
            files[download.suggestedFilename()] = Buffer.concat(chunks).toString('utf8');
        }
        expect(Object.keys(files).sort()).toEqual(['my-character.rig.json', 'my-character.svg']);
        const rig = JSON.parse(files['my-character.rig.json']);
        expect(rig).toEqual({ formatVersion: 1, svg: 'my-character.svg', parts: { 'bc-1-1': { pivot: [100, 30] } } });

        // Open them in a fresh page, with one part the SVG doesn't have.
        rig.parts.ghost = { pivot: [0, 0], parent: 'bc-1-1' };
        await expect(page.locator('app-cherub-project .state')).toHaveText('Saved in this browser');
        await openPage(page, '/studio');
        await expectSignedIn(page, 1);
        await page.locator('app-cherub-project').getByRole('button', { name: 'New project' }).click();
        await expect(rigger.getByRole('button', { name: 'Open rig' })).toBeVisible();
        await rigger.locator('input[name="rig-files"]').setInputFiles([
            { name: 'my-character.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(files['my-character.svg']) },
            { name: 'my-character.rig.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(rig)) },
        ]);
        await expect(rigger.locator('.status')).toContainText("ghost isn't in the SVG");
        await expect.poll(() => rigger.evaluate(el => Object.keys(el.rigData.parts))).toEqual(['bc-1-1']);
    });

});

