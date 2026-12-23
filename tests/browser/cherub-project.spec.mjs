import { test, expect, openPage, signIn, expectSignedIn, readText, ROOT_FILES } from '../support/site.mjs';
import { deflateRawSync, crc32 } from 'node:zlib';
import { join } from 'node:path';

// What needs a real browser: the Rust evaluator drawing a stage, compressed zips, page reloads, and two tabs.
const sample = name => readText(join(ROOT_FILES, 'animations', name));

async function openStudio(page) {
    await openPage(page, '/studio');
    await expectSignedIn(page, 1);
    const studio = page.locator('app-cherub-studio');
    return { studio, project: studio.locator('app-cherub-project'), rigger: studio.locator('app-cherub-rigger'), animator: studio.locator('app-cherub-animator') };
}
const saved = project => expect(project.locator('.state')).toHaveText('Saved in this browser');

/** A deflated zip, as other zip programs make. */
function deflatedZip(files) {
    const locals = [];
    const central = [];
    let offset = 0;
    for (const [name, text] of Object.entries(files)) {
        const data = Buffer.from(text);
        const packed = deflateRawSync(data);
        const fields = Buffer.alloc(26);
        fields.writeUInt16LE(20, 0);
        fields.writeUInt16LE(8, 4);
        fields.writeUInt32LE(crc32(data), 10);
        fields.writeUInt32LE(packed.length, 14);
        fields.writeUInt32LE(data.length, 18);
        fields.writeUInt16LE(Buffer.byteLength(name), 22);
        const local = Buffer.concat([Buffer.from('PK\x03\x04', 'latin1'), fields, Buffer.from(name), packed]);
        const tail = Buffer.alloc(14);
        tail.writeUInt32LE(offset, 10);
        central.push(Buffer.concat([Buffer.from('PK\x01\x02\x14\x00', 'latin1'), fields, tail, Buffer.from(name)]));
        locals.push(local);
        offset += local.length;
    }
    const index = Buffer.concat(central);
    const end = Buffer.alloc(22);
    end.write('PK\x05\x06', 'latin1');
    end.writeUInt16LE(central.length, 8);
    end.writeUInt16LE(central.length, 10);
    end.writeUInt32LE(index.length, 12);
    end.writeUInt32LE(offset, 16);
    return Buffer.concat([...locals, index, end]);
}

const box = color => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><defs><linearGradient id="shine"><stop offset="0" stop-color="${color}"/></linearGradient></defs><g id="head"><rect width="10" height="10" fill="url(#shine)"/></g></svg>`;
const boxRig = { formatVersion: 1, parts: { head: { pivot: [0, 0] } } };
const crowd = {
    formatVersion: 2, fps: 24, frameCount: 10, holdFrames: 1, stage: { width: 160, height: 90, background: '#112233' },
    cast: [{ id: 'red', drawing: 'red', x: 20, y: 30 }, { id: 'blue', drawing: 'blue', x: 20, y: 30, scale: 2 }],
    cameras: [{ id: 'wide', aspect: [16, 9], x: 80, y: 45 }, { id: 'close', aspect: [1, 1], x: 40, y: 45, zoom: 3 }],
    tracks: [
        { cast: 'red', part: 'head', property: 'x', keys: [{ frame: 0, value: 0, ease: 'linear' }, { frame: 5, value: 5 }] },
        { cast: 'red', part: 'gone', property: 'x', keys: [{ frame: 0, value: 3 }] },
        { cast: 'red', property: 'layer', keys: [{ frame: 0, value: 0 }, { frame: 5, value: 1 }] },
    ],
};

test.describe('app-cherub-player stages', () => {
    test('plays a cast from a compressed project file, each with its own ids, colors, and place', async ({ page }) => {
        const file = deflatedZip({
            'project.json': JSON.stringify({ formatVersion: 1, name: 'Crowd', drawings: [{ id: 'red' }, { id: 'blue' }], scenes: [{ id: 'one' }] }),
            'drawings/red/drawing.svg': box('red'), 'drawings/red/rig.json': JSON.stringify(boxRig),
            'drawings/blue/drawing.svg': box('blue'), 'drawings/blue/rig.json': JSON.stringify(boxRig),
            'scenes/one.json': JSON.stringify(crowd),
        });
        await page.route('**/animations/crowd.cherub', route => route.fulfill({ body: file, contentType: 'application/zip' }));
        await openPage(page, '/');
        await page.evaluate(() => {
            for (const camera of ['', 'close']) {
                const player = document.createElement('app-cherub-player');
                player.id = `crowd${camera}`;
                if (camera) player.setAttribute('camera', camera);
                player.setAttribute('src', '/animations/crowd.cherub');
                document.querySelector('app-cherub-player').after(player);
            }
        });
        await expect(page.locator('#crowd')).toHaveAttribute('loaded', '');
        await expect(page.locator('#crowdclose')).toHaveAttribute('loaded', '');
        const look = frame => page.locator('#crowd').evaluate((player, frame) => {
            player.showFrame(frame);
            const svg = player.svgElement;
            const places = [...svg.querySelectorAll('[data-cast]')];
            return {
                order: places.map(place => place.dataset.cast),
                // Where each head is on the stage, and the gradient its color really comes from.
                heads: Object.fromEntries(places.map(place => {
                    const rect = place.querySelector('rect');
                    const m = svg.getScreenCTM().inverse().multiply(rect.getScreenCTM());
                    const gradient = svg.querySelector(rect.getAttribute('fill').match(/#[^)]+/)[0]);
                    return [place.dataset.cast, [Math.round(m.e), Math.round(m.f), Math.round(m.a), gradient.querySelector('stop').getAttribute('stop-color')]];
                })),
                viewBox: svg.getAttribute('viewBox'),
            };
        }, frame);
        expect(await look(0)).toEqual({ order: ['red', 'blue'], heads: { red: [20, 30, 1, 'red'], blue: [20, 30, 2, 'blue'] }, viewBox: '0 0 160 90' });
        expect(await look(5)).toEqual({ order: ['blue', 'red'], heads: { red: [25, 30, 1, 'red'], blue: [20, 30, 2, 'blue'] }, viewBox: '0 0 160 90' });
        expect(await page.locator('#crowdclose').evaluate(player => player.svgElement.getAttribute('viewBox'))).toBe('25 30 30 30');
    });
});

test.describe('app-cherub-project in the studio', () => {
    test('older files become a project that plays the same and survives a reload', async ({ page }) => {
        await signIn(page, 1);
        let { project, animator } = await openStudio(page);
        await project.locator('input[name="project-files"]').setInputFiles([
            { name: 'blue-cherub.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(sample('blue-cherub.svg')) },
            { name: 'blue-cherub.rig.json', mimeType: 'application/json', buffer: Buffer.from(sample('blue-cherub.rig.json')) },
            { name: 'idle.scene.json', mimeType: 'application/json', buffer: Buffer.from(sample('blue-cherub-idle.scene.json')) },
        ]);
        await expect(animator.locator('app-cherub-player').first()).toHaveAttribute('loaded', '');
        await expect.poll(() => animator.evaluate(el => el.sceneData.tracks)).toMatchObject(JSON.parse(sample('blue-cherub-idle.scene.json')).tracks);
        await saved(project);
        await animator.evaluate(el => { el.selectPart('head'); return el.setFrame(7); });
        await animator.evaluate(el => el.setValue('head', 'rotate', 33));
        const before = await animator.evaluate(el => el.sceneData);
        await expect.poll(() => project.evaluate(el => el.isSaved)).toBe(true);

        await page.reload();
        ({ project, animator } = await openStudio(page));
        await project.getByRole('button', { name: 'Continue Blue Cherub' }).click();
        await expect.poll(() => animator.evaluate(el => el.sceneData)).toEqual(before);

        // The downloaded project plays on the stage just as the rig does in the editor.
        const downloading = page.waitForEvent('download');
        await project.getByRole('button', { name: 'Download project' }).click();
        const download = await downloading;
        expect(download.suggestedFilename()).toBe('blue-cherub.cherub');
        const chunks = [];
        for await (const chunk of await download.createReadStream()) chunks.push(chunk);
        const file = Buffer.concat(chunks);
        await page.route('**/animations/saved.cherub', route => route.fulfill({ body: file, contentType: 'application/zip' }));
        const places = await animator.evaluate(async el => {
            const staged = document.createElement('app-cherub-player');
            document.body.append(staged);
            await new Promise(resolve => { staged.addEventListener('loaded', resolve, { once: true }); staged.setAttribute('src', '/animations/saved.cherub'); });
            const own = el.shadowRoot.querySelector('app-cherub-player');
            const place = (player, id) => {
                player.showFrame(7);
                const svg = player.svgElement;
                const m = svg.getScreenCTM().inverse().multiply(svg.querySelector(`[id="${id}"]`).getScreenCTM());
                return [m.a, m.b, m.c, m.d, m.e, m.f].map(v => Math.round(v * 100) / 100);
            };
            return ['head', 'wing-back', 'arm-bow'].map(id => [place(own, id), place(staged, `c0-${id}`)]);
        });
        for (const [own, staged] of places) staged.forEach((value, i) => { expect(value).toBeCloseTo(own[i], 1); });
        await expect(project.locator('.backup')).toContainText('Project file last downloaded');
    });

    test('saved keys follow a part renamed on the Rig tab', async ({ page }) => {
        await signIn(page, 1);
        let { project, rigger, animator } = await openStudio(page);
        await rigger.evaluate((el, [svg, rig]) => el.loadSvg(svg, 'bob.svg', rig), [box('red'), boxRig]);
        await project.evaluate(el => el.save());
        await page.locator('app-cherub-studio').getByRole('tab', { name: 'Animate' }).click();
        await animator.evaluate(el => el.setValue('head', 'rotate', 20));
        await expect.poll(() => project.evaluate(el => el.isSaved)).toBe(true);
        await page.reload();
        ({ project, rigger, animator } = await openStudio(page));
        await project.getByRole('button', { name: 'Continue Bob' }).click();
        await expect.poll(() => animator.evaluate(el => el.sceneData.tracks.length)).toBe(1);
        await rigger.evaluate(el => el.rename('head', 'noggin'));
        await expect.poll(() => project.evaluate(el => el.isSaved)).toBe(true);
        await page.reload();
        ({ project, animator } = await openStudio(page));
        await project.getByRole('button', { name: 'Continue Bob' }).click();
        await expect.poll(() => animator.evaluate(el => el.sceneData.tracks.map(track => track.part))).toEqual(['noggin']);
    });

    test('a part renamed while its project is still opening is saved, in every scene', async ({ page }) => {
        await signIn(page, 1);
        let { project, rigger, animator } = await openStudio(page);
        await rigger.evaluate((el, [svg, rig]) => el.loadSvg(svg, 'bob.svg', rig), [box('red'), boxRig]);
        await project.evaluate(el => el.save());
        await page.locator('app-cherub-studio').getByRole('tab', { name: 'Animate' }).click();
        await animator.evaluate(el => el.setValue('head', 'rotate', 20));
        await project.evaluate(el => el.editProject((project, files) => {
            project.scenes.push({ id: 'scene-2', name: 'Scene 2' });
            files.set('scenes/scene-2.json', files.get('scenes/scene-1.json'));
        }));
        await project.evaluate(el => el.save());
        await page.reload();
        ({ project, rigger, animator } = await openStudio(page));
        // Hold the rig's loading, so the project is still opening when the part is renamed.
        await animator.evaluate(async el => {
            const { player } = el;
            const load = player.loadData;
            el.holding = false;
            player.loadData = async function (...args) {
                el.holding = true;
                await new Promise(resolve => { el.letGo = resolve; });
                player.loadData = load;
                return load.apply(this, args);
            };
        });
        await project.getByRole('button', { name: 'Continue Bob' }).click();
        await expect.poll(() => animator.evaluate(el => el.holding)).toBe(true);
        expect(await rigger.evaluate(el => el.rename('head', 'noggin'))).toBe(true);
        expect(await project.evaluate(el => el.isSaved)).toBe(false);
        await animator.evaluate(el => el.letGo());
        await expect(project.getByRole('button', { name: 'Download project' })).toBeVisible();
        await expect.poll(() => project.evaluate(el => el.isSaved)).toBe(true);
        await page.reload();
        ({ project, animator } = await openStudio(page));
        await project.getByRole('button', { name: 'Continue Bob' }).click();
        await expect.poll(() => animator.evaluate(el => el.sceneData.tracks.map(track => track.part))).toEqual(['noggin']);
        const other = await project.evaluate(el => {
            let text;
            el.editProject((project, files) => { text = files.get('scenes/scene-2.json'); });
            return JSON.parse(text).tracks.map(track => track.part);
        });
        expect(other).toEqual(['noggin']);
    });

    test('a project open in one tab cannot be edited in another', async ({ page, context }) => {
        await signIn(page, 1);
        const first = await openStudio(page);
        await first.rigger.evaluate((el, svg) => el.loadSvg(svg, 'bob.svg'), box('red'));
        await saved(first.project);
        const page2 = await context.newPage();
        await page2.route('**/*', route => route.fulfill({ contentType: 'text/html', body: '<title>Second tab</title>' }));
        await page2.goto('/studio');
        const id = await first.project.evaluate(el => el.project.id);
        const free = () => page2.evaluate(id => navigator.locks.request(`bluecherub-project-${id}`, { ifAvailable: true }, lock => !!lock), id);
        expect(await free()).toBe(false);
        await first.project.getByRole('button', { name: 'Projects' }).click();
        await first.project.getByRole('button', { name: 'New project' }).click();
        await expect.poll(free).toBe(true);
        // Now the second tab holds it, so this one says so and keeps its own project.
        await page2.evaluate(id => new Promise(resolve => { navigator.locks.request(`bluecherub-project-${id}`, () => { resolve(); return new Promise(() => { }); }); }), id);
        await first.project.getByRole('button', { name: 'Projects' }).click();
        await first.project.getByRole('button', { name: 'Continue Bob' }).click();
        await expect(first.project.locator('webui-alert')).toContainText('open in another tab');
        expect(await first.project.evaluate(el => el.listing)).toBe(true);
    });
});
