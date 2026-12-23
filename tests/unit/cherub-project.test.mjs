import { test, expect, openPage, signIn, expectSignedIn } from './support/site.mjs';

const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="10 20 200 100"><g id="arm"><rect width="10" height="10"/></g></svg>';
const rig = { formatVersion: 1, svg: 'bob.svg', parts: { arm: { pivot: [0, 0] } } };
const scene = {
    formatVersion: 1, rig: 'bob.rig.json', fps: 12, frameCount: 30, holdFrames: 2,
    tracks: [{ part: 'arm', property: 'rotate', keys: [{ frame: 0, value: 0, ease: 'out' }, { frame: 9, value: 45, ease: 'step' }] }],
    library: { poses: { Wave: { arm: { rotate: 45 } } }, actions: {} },
};

async function openStudio(page) {
    await signIn(page, 1);
    await openPage(page, '/studio');
    await expectSignedIn(page, 1);
    const project = page.locator('app-cherub-project');
    await expect(project.getByLabel('Project name')).toBeVisible();
    return { project, rigger: page.locator('app-cherub-rigger') };
}

const saved = project => expect(project.locator('.state')).toHaveText('Saved in this browser');

/** Run a function in the page with a project of one drawing and one scene, given as `parts`. */
const withProject = (page, run, change) => page.evaluate(async ({ svg, rig, scene, run, change }) => {
    const core = window.appCherub;
    const stage = core.mergeScene(null, scene, { castId: 'bob', drawingId: 'bob', box: [10, 20, 200, 100] });
    const parts = {
        project: { formatVersion: 1, id: '0b6f6c0e-5f0c-4b6e-9a53-0d2f3b8f1c11', name: 'Bob', drawings: [{ id: 'bob', name: 'Bob', kind: 'character' }], scenes: [{ id: 'one', name: 'One' }], sounds: [] },
        files: new Map([['drawings/bob/drawing.svg', svg], ['drawings/bob/rig.json', JSON.stringify(rig)], ['scenes/one.json', JSON.stringify(stage)]]),
    };
    if (change) new Function('parts', change)(parts);
    return new Function('core', 'parts', `return (async () => { ${run} })()`)(core, parts);
}, { svg, rig, scene, run, change });

test('the studio opens and saves on a page without https, where browsers leave out some features', async ({ page }) => {
    await page.addInitScript(() => {
        Object.defineProperty(crypto, 'randomUUID', { value: undefined, configurable: true });
        Object.defineProperty(navigator, 'locks', { value: undefined, configurable: true });
    });
    const { project, rigger } = await openStudio(page);
    await rigger.evaluate((el, svg) => el.loadSvg(svg, 'bob.svg'), svg);
    await saved(project);
    expect(await project.evaluate(el => el.project.id)).toMatch(/^[0-9a-f-]{36}$/);
});

test.describe('app-cherub-project files', () => {
    test('a scene for one rig becomes a stage that shows the same thing, and gives the same scene back', async ({ page }) => {
        await openStudio(page);
        const { stage, back } = await page.evaluate(scene => {
            const stage = window.appCherub.mergeScene(null, scene, { castId: 'bob', drawingId: 'bob', box: [10, 20, 200, 100] });
            return { stage, back: window.appCherub.memberScene(stage, 'bob') };
        }, scene);
        expect(stage.stage).toEqual({ width: 200, height: 100, background: null });
        expect(stage.cast).toEqual([{ id: 'bob', drawing: 'bob', x: -10, y: -20, scale: 1 }]);
        expect(stage.cameras).toEqual([{ id: 'main', name: 'Main', aspect: [200, 100], x: 100, y: 50, zoom: 1 }]);
        expect({ fps: back.fps, frameCount: back.frameCount, holdFrames: back.holdFrames, tracks: back.tracks })
            .toEqual({ fps: 12, frameCount: 30, holdFrames: 2, tracks: scene.tracks });
    });

    test('resizing the stage keeps aimed cameras on the same picture, and unaimed ones on all they can see', async ({ page }) => {
        await openStudio(page);
        const { stage, cameras, tracks } = await page.evaluate(() => {
            const scene = {
                stage: { width: 1920, height: 1080, background: null }, cast: [],
                cameras: [
                    { id: 'main', name: 'Main', aspect: [16, 9], x: 960, y: 540, zoom: 1 },
                    { id: 'close', name: 'Close', aspect: [16, 9], x: 480, y: 270, zoom: 2 },
                    { id: 'pan', name: 'Pan', aspect: [9, 16], x: 960, y: 540, zoom: 1 },
                ],
                tracks: [{ camera: 'pan', property: 'x', keys: [{ frame: 0, value: 400 }] }, { camera: 'pan', property: 'zoom', keys: [{ frame: 0, value: 2 }] }],
            };
            window.appCherub.resizeStage(scene, 1080, 1920);
            return scene;
        });
        expect(stage).toEqual({ width: 1080, height: 1920, background: null });
        // The old stage is now 1080 by 607.5, in the middle of the new one.
        expect(cameras[0]).toMatchObject({ aspect: [16, 9], x: 540, y: 960, zoom: 1 });
        expect(cameras[1]).toMatchObject({ x: 270, y: 808.13, zoom: 2 });
        expect(tracks[0].keys[0].value).toBe(225);
        // A tall camera sees far more of the tall stage, so it has to zoom in to keep its picture.
        expect(tracks[1].keys[0].value).toBeCloseTo(2 * 1080 / (1080 * 9 / 16 * 1080 / 1920), 1);
    });

    test('editing one character leaves the rest of the scene alone', async ({ page }) => {
        await openStudio(page);
        const others = {
            cast: [{ id: 'park', drawing: 'park' }, { id: 'bob', drawing: 'bob', x: 5 }], cameras: [], sounds: [{ id: 's1', sound: 'boing', frame: 3 }],
            stage: { width: 1920, height: 1080, background: '#ffffff' },
        };
        const kept = [{ cast: 'park', part: 'tree', property: 'x', keys: [{ frame: 0, value: 1 }] }, { cast: 'bob', property: 'x', keys: [{ frame: 0, value: 9 }] }];
        const result = await page.evaluate(({ others, kept, scene }) => window.appCherub.mergeScene(
            { formatVersion: 2, fps: 24, frameCount: 5, ...others, tracks: [...kept, { cast: 'bob', part: 'old', property: 'x', keys: [] }] },
            scene, { castId: 'bob', drawingId: 'bob', box: [10, 20, 200, 100], oldBox: [10, 20, 200, 100] }), { others, kept, scene });
        expect(result).toMatchObject(others);
        expect(result.tracks).toEqual([...kept, { cast: 'bob', ...scene.tracks[0] }]);
    });

    test('a project file opens as it was saved, with its drawings cleaned', async ({ page }) => {
        await openStudio(page);
        const result = await withProject(page, `
            const { project, files } = await core.readProjectFile(core.writeProjectFile(parts));
            return { project, wanted: parts.project, svg: files.get('drawings/bob/drawing.svg'), sound: [...files.get('sounds/boing.wav')], scene: JSON.parse(files.get('scenes/one.json')), wantedScene: JSON.parse(parts.files.get('scenes/one.json')), paths: [...files.keys()] };`, `
            parts.files.set('drawings/bob/drawing.svg', parts.files.get('drawings/bob/drawing.svg').replace('<g ', '<script>alert(1)</script><g onclick="alert(2)" '));
            parts.project.sounds.push({ id: 'boing', name: 'Boing', file: 'boing.wav' });
            parts.files.set('sounds/boing.wav', new Uint8Array([1, 2, 250]));
            parts.files.set('extra/not-listed.txt', 'left out');`);
        expect(result.project).toEqual(result.wanted);
        expect(result.scene).toEqual(result.wantedScene);
        expect(result.sound).toEqual([1, 2, 250]);
        expect(result.svg).toContain('id="arm"');
        expect(result.svg).not.toMatch(/script|onclick/);
        expect(result.paths).not.toContain('extra/not-listed.txt');
    });

    test('newer, damaged, and incomplete project files are refused with a reason', async ({ page }) => {
        await openStudio(page);
        const refused = change => withProject(page, `
            try { await core.readProjectFile(core.writeProjectFile(parts)); return 'opened'; } catch (ex) { return ex.message; }`, change);
        expect(await refused('')).toBe('opened');
        expect(await refused('parts.project.formatVersion = 2')).toContain('newer version');
        expect(await refused(`parts.files.set('scenes/one.json', '{"formatVersion":3}')`)).toContain('newer version');
        expect(await refused(`parts.files.delete('drawings/bob/rig.json')`)).toContain('it has no drawings/bob/rig.json');
        expect(await refused(`parts.project.drawings[0].id = '../bob'`)).toContain('list of drawings is damaged');
        expect(await refused(`parts.project.sounds.push({ id: 'a', file: '../../a.wav' })`)).toContain('list of sounds is damaged');
        expect(await refused(`parts.files.set('scenes/one.json', parts.files.get('scenes/one.json').replace('"drawing":"bob"', '"drawing":"eve"'))`)).toContain("drawing the project doesn't have");
        const damaged = await withProject(page, `
            const bytes = new Uint8Array(await core.writeProjectFile(parts).arrayBuffer());
            bytes[60] ^= 1;
            const read = data => core.readProjectFile(new Blob([data])).then(() => 'opened', ex => ex.message);
            return [await read(bytes), await read('not a zip')];`);
        expect(damaged[0]).toContain('damaged');
        expect(damaged[1]).toContain('not a Blue Cherub project');
    });
});

test.describe('app-cherub-project saving', () => {
    test('saves an imported drawing by itself, and lists it on the next visit', async ({ page }) => {
        const { project, rigger } = await openStudio(page);
        await expect(project.locator('.state')).toHaveText('Nothing to save yet');
        await rigger.locator('input[name="svg-file"]').setInputFiles({ name: 'Angry Bob.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(svg) });
        await saved(project);
        await expect(project.getByLabel('Project name')).toHaveValue('Angry Bob');
        await expect(project.locator('.backup')).toContainText('has never been downloaded');
        await project.getByRole('button', { name: 'Projects' }).click();
        await expect(project.getByRole('button', { name: 'Continue Angry Bob' })).toBeVisible();
        await expect(rigger).toBeHidden();
        await project.getByRole('button', { name: 'New project' }).click();
        await expect(rigger).toBeVisible();
        expect(await rigger.evaluate(el => el.svgText)).toBe('');
        await project.getByRole('button', { name: 'Projects' }).click();
        await project.getByRole('button', { name: 'Continue Angry Bob' }).click();
        await expect.poll(() => rigger.evaluate(el => el.svgText)).toContain('id="arm"');
    });

    test('never saves over a version that another tab stored', async ({ page }) => {
        const { project, rigger } = await openStudio(page);
        await rigger.evaluate((el, svg) => el.loadSvg(svg, 'bob.svg'), svg);
        await saved(project);
        // Whether closing the page would warn that work is lost.
        const warns = () => page.evaluate(() => !window.dispatchEvent(new Event('beforeunload', { cancelable: true })));
        expect(await warns()).toBe(false);
        // Another tab's save, as the database sees it.
        const theirs = await project.evaluate(async el => {
            const db = await new Promise(resolve => { const open = indexedDB.open('bluecherub-studio'); open.onsuccess = () => resolve(open.result); });
            const store = db.transaction('projects', 'readwrite').objectStore('projects');
            const get = () => new Promise(resolve => { const request = store.get(el.project.id); request.onsuccess = () => resolve(request.result); });
            const record = await get();
            await new Promise(resolve => { store.put({ ...record, revision: record.revision + 1 }).onsuccess = resolve; });
            db.close();
            return record.revision + 1;
        });
        expect(theirs).toBeGreaterThan(1);
        await rigger.evaluate(el => el.makePart('arm'));
        await expect(project.locator('.state')).toContainText('Not saved: it was changed in another tab');
        expect(await project.evaluate(el => el.isSaved)).toBe(false);
        expect(await warns()).toBe(true);
    });

    test('deletes a project only after asking', async ({ page }) => {
        const { project, rigger } = await openStudio(page);
        await rigger.evaluate((el, svg) => el.loadSvg(svg, 'bob.svg'), svg);
        await saved(project);
        await project.getByRole('button', { name: 'Projects' }).click();
        await project.getByRole('button', { name: 'Delete Bob' }).click();
        const dialog = page.getByRole('dialog');
        await expect(dialog).toContainText('Its project file was never downloaded');
        await dialog.getByRole('button', { name: 'Cancel' }).click();
        await expect(project.getByRole('button', { name: 'Continue Bob' })).toBeVisible();
        await project.getByRole('button', { name: 'Delete Bob' }).click();
        await dialog.getByRole('button', { name: 'Delete' }).click();
        await expect(rigger).toBeVisible();
        expect(await rigger.evaluate(el => el.svgText)).toBe('');
    });
});
