import { test, expect, openPage, signIn, expectSignedIn } from '../support/site.mjs';

// What needs a real browser: the Rust evaluator placing the cast, dragging, and drawings on screen.
const box = (color, id = 'body') => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><g id="${id}"><rect width="100" height="100" fill="${color}"/></g></svg>`;
const rig = (id = 'body') => ({ formatVersion: 1, svg: 'drawing.svg', parts: { [id]: { pivot: [50, 50] } } });

async function openStudio(page) {
    await openPage(page, '/studio');
    await expectSignedIn(page, 1);
    const studio = page.locator('app-cherub-studio');
    const tab = name => studio.getByRole('tab', { name }).click();
    return { studio, tab, project: studio.locator('app-cherub-project'), stage: studio.locator('app-cherub-stage'), rigger: studio.locator('app-cherub-rigger'), animator: studio.locator('app-cherub-animator') };
}
const saved = project => expect(project.locator('.state')).toHaveText('Saved in this browser');
const scene = stage => stage.evaluate(el => el.sceneData);
const names = stage => stage.locator('.cast button').allInnerTexts();
/** Where the stage shows a member at a frame: its corner and its width. */
const shown = (stage, id, frame) => stage.evaluate(async (el, { id, frame }) => {
    el.setFrame(frame);
    const table = el.shadowRoot.querySelector('app-cherub-player').stageTable;
    const at = (frame * table.cast.length + table.cast.indexOf(id)) * table.valuesPerCast;
    const [a, , , , x, y] = table.values.slice(at, at + 6);
    return { width: Math.round(a * 100), x: Math.round(x), y: Math.round(y) };
}, { id, frame });

/** A project with a red box and a blue box on one stage, 1000 by 500. */
async function openPair(page) {
    await signIn(page, 1);
    const parts = await openStudio(page);
    const { stage, tab, project } = parts;
    await tab('Scene');
    await stage.evaluate((el, d) => el.addDrawing(d), { svg: box('red'), rig: rig(), name: 'red' });
    await stage.evaluate((el, d) => el.addDrawing(d), { svg: box('blue'), rig: rig(), name: 'blue' });
    await expect.poll(() => names(stage)).toEqual(['Blue', 'Red']);
    await saved(project);
    return parts;
}
const field = (stage, name) => stage.getByRole('spinbutton', { name, exact: true });
async function set(stage, name, value) {
    await field(stage, name).fill(`${value}`);
    await field(stage, name).press('Tab');
    await expect(field(stage, name)).toHaveValue(`${value}`);
}

test.describe('app-cherub-stage', () => {
    test('a drawing alone in its own frame gets a full stage when someone joins it, and both survive a reload', async ({ page }) => {
        await signIn(page, 1);
        let { stage, tab, project, rigger } = await openStudio(page);
        await rigger.evaluate((el, svg) => el.loadSvg(svg, 'red.svg'), box('red'));
        await saved(project);
        await tab('Scene');
        expect((await scene(stage)).stage).toMatchObject({ width: 100, height: 100 });
        await stage.evaluate((el, d) => el.addDrawing(d), { svg: box('blue'), rig: null, name: 'blue' });
        await expect.poll(() => names(stage)).toEqual(['Blue', 'Red']);
        const wanted = await scene(stage);
        expect(wanted.stage).toMatchObject({ width: 1920, height: 1080 });
        expect(wanted.cameras).toEqual([{ id: 'main', name: 'Main', aspect: [1920, 1080], x: 960, y: 540, zoom: 1 }]);
        expect(await shown(stage, 'red', 0)).toEqual({ width: 1080, x: 420, y: 0 });
        await saved(project);
        await page.reload();
        ({ stage, project } = await openStudio(page));
        await project.getByRole('button', { name: 'Continue Red' }).click();
        await expect.poll(() => names(stage)).toEqual(['Blue', 'Red']);
        expect(await scene(stage)).toEqual(wanted);
    });

    test('dragging places a member, and once it moves, each frame has its own place', async ({ page }) => {
        const { stage } = await openPair(page);
        await stage.locator('.cast').getByRole('button', { name: 'Blue' }).click();
        const before = await shown(stage, 'blue', 0);
        const area = await stage.locator('.stage-wrap').boundingBox();
        const scale = area.width / 1920;
        const middle = [area.x + (before.x + before.width / 2) * scale, area.y + (before.y + before.width / 2) * scale];
        await page.mouse.move(...middle);
        await page.mouse.down();
        await page.mouse.move(middle[0] - 100 * scale, middle[1], { steps: 4 });
        await page.mouse.up();
        await expect.poll(async () => Math.abs((await shown(stage, 'blue', 0)).x - before.x + 100)).toBeLessThan(5);
        expect((await scene(stage)).tracks).toEqual([]);

        await set(stage, 'Feet X', 500);
        await stage.getByRole('button', { name: 'Start moving here' }).click();
        await stage.evaluate(el => el.setFrame(40));
        await set(stage, 'Feet X', 1500);
        await expect(stage.getByRole('button', { name: 'Blue key at frame 40' })).toBeVisible();
        await expect.poll(async () => (await shown(stage, 'blue', 40)).x).toBeGreaterThan(1000);
        const start = (await shown(stage, 'blue', 0)).x;
        await expect.poll(async () => (await shown(stage, 'blue', 40)).x - start).toBe(1000);
        await expect(stage.getByRole('button', { name: 'Blue key at frame 40' })).toBeVisible();
        await stage.getByRole('button', { name: 'Stop moving' }).click();
        await expect.poll(async () => (await scene(stage)).tracks).toEqual([]);
        expect((await shown(stage, 'blue', 0)).x - start).toBe(1000);
        await stage.getByRole('button', { name: 'Undo' }).click();
        await expect.poll(async () => (await shown(stage, 'blue', 0)).x).toBe(start);
    });

    test('flipping someone partway through turns them on the spot, and they go on where they were going', async ({ page }) => {
        const { stage } = await openPair(page);
        await stage.locator('.cast').getByRole('button', { name: 'Blue' }).click();
        await set(stage, 'Feet X', 400);
        await stage.getByRole('button', { name: 'Start moving here' }).click();
        await stage.evaluate(el => el.setFrame(40));
        await set(stage, 'Feet X', 1200);
        const feet = async frame => {
            const { x, width } = await shown(stage, 'blue', frame);
            return { x: x + width / 2, facing: Math.sign(width), size: Math.abs(width) };
        };
        await expect.poll(async () => (await feet(40)).x).toBeGreaterThan(1100);
        const [size, before, end] = [(await feet(0)).size, await feet(19), await feet(40)];
        await stage.evaluate(el => el.setFrame(20));
        await stage.getByRole('button', { name: 'Flip' }).click();
        await expect.poll(async () => (await feet(20)).facing).toBe(-1);
        const after = await feet(19);
        expect(after.facing).toBe(1);
        expect(Math.abs(after.x - before.x)).toBeLessThan(2);
        const last = await feet(40);
        expect(last.facing).toBe(-1);
        expect(Math.abs(last.x - end.x)).toBeLessThan(2);
        for (const frame of [5, 19, 20, 30]) expect((await feet(frame)).size).toBe(size);
    });

    test('changing the stage size keeps everyone in the same place on it, moving or not', async ({ page }) => {
        const { stage } = await openPair(page);
        await stage.locator('.cast').getByRole('button', { name: 'Blue' }).click();
        await stage.getByRole('button', { name: 'Start moving here' }).click();
        await stage.evaluate(el => el.setFrame(40));
        await set(stage, 'Size (%)', 200);
        await expect.poll(async () => (await shown(stage, 'blue', 40)).width).toBe(200);
        const before = [await shown(stage, 'red', 0), await shown(stage, 'blue', 0), await shown(stage, 'blue', 40)];
        await stage.locator('select[name="stage-size"]').selectOption('1080x1080');
        await expect.poll(async () => (await scene(stage)).stage.width).toBe(1080);
        const factor = 1080 / 1920;
        const wanted = before.map(({ width, x, y }) => ({ width: width * factor, x: x * factor, y: y * factor + (1080 - 1080 * factor) / 2 }));
        await expect.poll(async () => Math.abs((await shown(stage, 'red', 0)).width - wanted[0].width)).toBeLessThan(2);
        const after = [await shown(stage, 'red', 0), await shown(stage, 'blue', 0), await shown(stage, 'blue', 40)];
        after.forEach((place, i) => { for (const key of ['width', 'x', 'y']) expect(Math.abs(place[key] - wanted[i][key])).toBeLessThan(2); });
        await stage.getByRole('button', { name: 'Undo' }).click();
        await expect.poll(async () => shown(stage, 'blue', 40)).toEqual(before[2]);
    });

    test('who is in front follows the list, and a layer changes it partway through', async ({ page }) => {
        const { stage } = await openPair(page);
        const front = frame => stage.evaluate((el, frame) => {
            el.setFrame(frame);
            return [...el.shadowRoot.querySelector('app-cherub-player').svgElement.querySelectorAll('[data-cast]')].at(-1).dataset.cast;
        }, frame);
        expect(await front(0)).toBe('blue');
        await stage.locator('.cast').getByRole('button', { name: 'Blue' }).click();
        await stage.getByRole('button', { name: 'Backward' }).click();
        await expect.poll(() => names(stage)).toEqual(['Red', 'Blue']);
        await expect.poll(() => front(0)).toBe('red');
        await stage.getByRole('button', { name: 'Start moving here' }).click();
        await stage.evaluate(el => el.setFrame(10));
        await set(stage, 'Layer', 1);
        await expect.poll(() => front(10)).toBe('blue');
        expect(await front(9)).toBe('red');
    });

    test('the other tabs work on the selected member, and its copies and other scenes follow a renamed part', async ({ page }) => {
        const { stage, studio, tab, rigger, animator, project } = await openPair(page);
        await stage.locator('.cast').getByRole('button', { name: 'Red' }).click();
        await tab('Animate');
        await expect(studio.getByLabel('Working on')).toHaveValue('red');
        await expect.poll(() => animator.evaluate(el => el.selectPart('body'))).not.toBeNull();
        await animator.getByRole('button', { name: 'Key pose' }).click();
        await tab('Scene');
        await stage.getByRole('button', { name: 'Duplicate' }).click();
        await expect.poll(() => names(stage)).toEqual(['Blue', 'Red 2', 'Red']);
        await stage.getByRole('button', { name: 'Copy' }).click();
        await expect(stage.locator('.scenes button')).toHaveText(['Scene 1', 'Scene 1 copy']);
        await stage.locator('.cast').getByRole('button', { name: 'Red', exact: true }).click();
        await stage.getByRole('button', { name: 'Edit rig' }).click();
        await expect.poll(() => rigger.evaluate(el => el.svgText)).toContain('red');
        await rigger.evaluate(el => el.select?.('body') ?? el._select('body'));
        await rigger.getByLabel('Name').fill('trunk');
        await rigger.getByLabel('Name').press('Tab');
        await saved(project);
        const parts = await project.evaluate(el => {
            const { project, files } = el.keep();
            return project.scenes.map(({ id }) => [...new Set(JSON.parse(files.get(`scenes/${id}.json`)).tracks.map(track => `${track.cast} ${track.part}`))].sort());
        });
        expect(parts).toEqual([['red trunk', 'red-2 trunk'], ['red trunk', 'red-2 trunk']]);
    });

    test('scenes are added, switched, ordered, and deleted, and a deleted one is gone from the browser', async ({ page }) => {
        const { stage, project } = await openPair(page);
        await stage.getByRole('button', { name: 'New scene' }).click();
        await expect(stage.locator('.scenes button')).toHaveText(['Scene 1', 'Scene 2']);
        await expect(stage.locator('.empty')).toBeVisible();
        await stage.getByRole('button', { name: 'Add Red' }).click();
        await expect.poll(() => names(stage)).toEqual(['Red']);
        await stage.getByRole('button', { name: 'Earlier' }).click();
        await expect(stage.locator('.scenes button')).toHaveText(['Scene 2', 'Scene 1']);
        await stage.locator('.scenes').getByRole('button', { name: 'Scene 1' }).click();
        await expect.poll(() => names(stage)).toEqual(['Blue', 'Red']);
        await stage.locator('.toolbar').getByRole('button', { name: 'Undo' }).click();
        await expect(stage.locator('.scenes button')).toHaveText(['Scene 1', 'Scene 2']);
        await expect.poll(() => names(stage)).toEqual(['Red']);
        await saved(project);
        await stage.locator('section').filter({ has: page.locator('.scenes') }).getByRole('button', { name: 'Delete' }).click();
        await expect(stage.locator('.scenes button')).toHaveText(['Scene 1']);
        await saved(project);
        const stored = await page.evaluate(() => new Promise(resolve => {
            indexedDB.open('bluecherub-studio').onsuccess = ev => {
                ev.target.result.transaction('files').objectStore('files').getAllKeys().onsuccess = e => resolve(e.target.result.map(key => key[1]));
            };
        }));
        expect(stored.filter(path => path.startsWith('scenes/'))).toEqual(['scenes/scene-1.json']);
        await stage.locator('.toolbar').getByRole('button', { name: 'Undo' }).click();
        await expect.poll(() => names(stage)).toEqual(['Red']);
    });

    test('exports everyone on the stage', async ({ page }) => {
        const { stage } = await openPair(page);
        await stage.evaluate(el => el.setFrame(0));
        await stage.getByLabel('Length (frames)').fill('2');
        await stage.getByLabel('Length (frames)').press('Tab');
        await expect.poll(async () => (await scene(stage)).frameCount).toBe(2);
        await stage.getByText('Export the scene').click();
        const exporter = stage.locator('app-cherub-export');
        await exporter.getByLabel('Format').selectOption('png');
        await exporter.getByLabel('Size').selectOption('360');
        const download = page.waitForEvent('download');
        await exporter.getByRole('button', { name: 'Export' }).click();
        expect((await download).suggestedFilename()).toBe('scene-1-frames.zip');
        await expect(exporter.locator('.export-status')).toHaveText('Exported scene-1-frames.zip (640 × 360, 2 frames).');
        expect(await exporter.evaluate(el => el.shadowRoot.querySelector('app-cherub-player').svgElement.querySelectorAll('[data-cast]').length)).toBe(2);
    });
});

/** A 16-bit mono WAV: silence, with a loud tone from one time to another. */
function beep({ seconds, from, to, rate = 48000 }) {
    const samples = Math.round(seconds * rate);
    const wav = Buffer.alloc(44 + samples * 2);
    wav.write('RIFF', 0);
    wav.writeUInt32LE(36 + samples * 2, 4);
    wav.write('WAVEfmt ', 8);
    wav.writeUInt32LE(16, 16);
    wav.writeUInt16LE(1, 20);
    wav.writeUInt16LE(1, 22);
    wav.writeUInt32LE(rate, 24);
    wav.writeUInt32LE(rate * 2, 28);
    wav.writeUInt16LE(2, 32);
    wav.writeUInt16LE(16, 34);
    wav.write('data', 36);
    wav.writeUInt32LE(samples * 2, 40);
    for (let i = Math.round(from * rate); i < to * rate; i++) wav.writeInt16LE(Math.round(Math.sin(i * 2 * Math.PI * 440 / rate) * 20000), 44 + i * 2);
    return wav;
}
/** The view box of the picture at a frame, as [x, y, width, height]. */
const view = (stage, frame) => stage.evaluate((el, frame) => {
    el.setFrame(frame);
    return el.shadowRoot.querySelector('app-cherub-player').svgElement.getAttribute('viewBox').split(' ').map(Number);
}, frame);

test.describe('app-cherub-stage playing', () => {
    test('every Blue Cherub added moves when the scene plays', async ({ page }) => {
        await signIn(page, 1);
        const { stage, tab, rigger } = await openStudio(page);
        await rigger.getByRole('button', { name: 'Blue Cherub sample' }).click();
        await expect(rigger.locator('.status')).toContainText('Loaded blue-cherub.svg');
        await tab('Scene');
        await expect.poll(() => names(stage)).toEqual(['Blue Cherub']);
        await stage.getByRole('button', { name: 'Add Blue Cherub', exact: true }).last().click();
        await expect.poll(() => names(stage)).toEqual(['Blue Cherub 2', 'Blue Cherub']);
        const wings = frame => stage.evaluate((el, frame) => {
            el.setFrame(frame);
            return [...el.shadowRoot.querySelector('app-cherub-player').svgElement.querySelectorAll('[id$="wing-back"]')].map(wing => wing.getAttribute('transform'));
        }, frame);
        const start = await wings(0);
        const later = await wings(6);
        expect(start).toHaveLength(2);
        start.forEach((place, i) => { expect(later[i]).not.toBe(place); });
    });

    test('playing a scene where nothing moves says so', async ({ page }) => {
        const { stage } = await openPair(page);
        await stage.getByRole('button', { name: 'Play', exact: true }).click();
        await expect(stage.getByText('Nothing in this scene moves yet.')).toBeVisible();
        await stage.getByRole('button', { name: 'Pause', exact: true }).click();
        await stage.getByRole('button', { name: 'Start moving here' }).click();
        await stage.getByRole('button', { name: 'Play', exact: true }).click();
        await expect(stage.getByText('Nothing in this scene moves yet.')).toBeHidden();
    });
});

test.describe('app-cherub-stage cameras', () => {
    test('a camera pans and zooms between its keys, and the view shows what it sees', async ({ page }) => {
        const { stage } = await openPair(page);
        await stage.getByRole('button', { name: 'Add camera' }).click();
        await expect(stage.locator('.cameras button')).toHaveText(['Main', 'Wide']);
        await stage.getByRole('button', { name: 'Start moving here' }).click();
        await stage.evaluate(el => el.setFrame(40));
        await set(stage, 'Zoom', 2);
        await set(stage, 'Middle X', 1400);
        await stage.getByLabel('View').selectOption('wide');
        await expect.poll(() => view(stage, 0)).toEqual([0, 0, 1920, 1080]);
        await expect.poll(() => view(stage, 40)).toEqual([920, 270, 960, 540]);
        const [, , width] = await view(stage, 20);
        expect(width).toBeGreaterThan(960);
        expect(width).toBeLessThan(1920);
        await stage.getByRole('button', { name: 'Stop moving' }).click();
        await expect.poll(async () => (await scene(stage)).tracks).toEqual([]);
        await stage.getByRole('button', { name: 'Undo' }).click();
        await expect.poll(async () => (await scene(stage)).tracks.length).toBe(3);
        await stage.getByLabel('View').selectOption('');
        await expect.poll(() => view(stage, 40)).toEqual([0, 0, 1920, 1080]);
    });

    test('dragging aims the selected camera, and leaves the cast alone', async ({ page }) => {
        const { stage } = await openPair(page);
        await stage.getByLabel('Shape').selectOption('tall');
        await stage.getByRole('button', { name: 'Add camera' }).click();
        await expect(stage.getByRole('spinbutton', { name: 'Middle X' })).toHaveValue('960');
        const cast = (await scene(stage)).cast;
        const area = await stage.locator('.stage-wrap').boundingBox();
        const [x, y] = [area.x + area.width / 2, area.y + area.height / 2];
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x + 300 * area.width / 1920, y, { steps: 4 });
        await page.mouse.up();
        await expect.poll(async () => Math.abs((await scene(stage)).cameras[1].x - 1260)).toBeLessThan(5);
        expect((await scene(stage)).cast).toEqual(cast);
    });

    test('one scene exports in the shape of each camera', async ({ page }) => {
        const { stage } = await openPair(page);
        await stage.getByLabel('Length (frames)').fill('2');
        await stage.getByLabel('Length (frames)').press('Tab');
        await stage.getByLabel('Shape').selectOption('tall');
        await stage.getByRole('button', { name: 'Add camera' }).click();
        await expect(stage.locator('.cameras button')).toHaveText(['Main', 'Tall']);
        await stage.getByText('Export the scene').click();
        const exporter = stage.locator('app-cherub-export');
        await exporter.getByLabel('Format').selectOption('png');
        await exporter.getByLabel('Size').selectOption('360');
        for (const [camera, size] of [['main', '640 × 360'], ['tall', '360 × 640']]) {
            await exporter.getByLabel('Camera').selectOption(camera);
            const download = page.waitForEvent('download');
            await exporter.getByRole('button', { name: 'Export' }).click();
            expect((await download).suggestedFilename()).toBe(`scene-1-${camera}-frames.zip`);
            await expect(exporter.locator('.export-status')).toContainText(`(${size}, 2 frames)`);
        }
    });
});

test.describe('app-cherub-sound', () => {
    /** Import a sound that is quiet but for a tone from 0.25 to 0.5 seconds in. */
    async function openWithSound(page) {
        const parts = await openPair(page);
        const sound = parts.stage.locator('app-cherub-sound');
        await parts.stage.evaluate(el => el.setFrame(12));
        await sound.locator('input[type="file"]').setInputFiles({ name: 'Boing!.wav', mimeType: 'audio/wav', buffer: beep({ seconds: 1, from: 0.25, to: 0.5 }) });
        await expect(sound.getByRole('heading', { name: 'Boing' })).toBeVisible();
        return { ...parts, sound };
    }
    const setSound = async (sound, name, value) => {
        await sound.getByLabel(name).fill(`${value}`);
        await sound.getByLabel(name).press('Tab');
    };
    /** When the tone is heard, in seconds, and how loud its middle is. */
    const heard = sound => sound.evaluate(async el => {
        const buffer = await el.mix();
        const data = buffer.getChannelData(0);
        const loud = Array.from(data.keys()).filter(i => Math.abs(data[i]) > 0.02);
        const [from, to] = [loud[0], loud.at(-1)];
        const middle = data.slice((from + to) / 2 - 500, (from + to) / 2 + 500);
        return { from: from / buffer.sampleRate, to: to / buffer.sampleRate, peak: Math.max(...middle), length: buffer.duration };
    });

    test('a sound plays from its frame, trimmed, faded, and as loud as set, and is saved with the project', async ({ page }) => {
        const { stage, sound, project } = await openWithSound(page);
        // Frame 12 of 24 a second is half a second in, so the tone is heard from 0.75 to 1.
        let tone = await heard(sound);
        expect(tone.length).toBeCloseTo(2, 3);
        expect(tone.from).toBeCloseTo(0.75, 2);
        expect(tone.to).toBeCloseTo(1, 2);
        const { peak } = tone;
        await setSound(sound, 'Skip (s)', 0.25);
        await expect.poll(async () => (await scene(stage)).sounds[0].from).toBe(0.25);
        await setSound(sound, 'Volume (%)', 50);
        await expect.poll(async () => (await scene(stage)).sounds[0].volume).toBe(0.5);
        await setSound(sound, 'Length (s)', 0.1);
        await expect.poll(async () => (await scene(stage)).sounds[0].length).toBe(0.1);
        tone = await heard(sound);
        expect(tone.from).toBeCloseTo(0.5, 2);
        expect(tone.to).toBeCloseTo(0.6, 2);
        expect(tone.peak / peak).toBeCloseTo(0.5, 1);
        await setSound(sound, 'Fade in (s)', 0.1);
        await expect.poll(async () => (await scene(stage)).sounds[0].fadeIn).toBe(0.1);
        expect((await heard(sound)).peak / peak).toBeLessThan(0.35);

        const wanted = (await scene(stage)).sounds;
        await saved(project);
        await page.reload();
        const again = await openStudio(page);
        await again.project.getByRole('button', { name: /^Continue/ }).click();
        await expect.poll(async () => (await scene(again.stage))?.sounds).toEqual(wanted);
        await expect(again.stage.getByRole('button', { name: 'Boing from frame 12' })).toBeVisible();
    });

    test('its bar on the timeline drags to another frame', async ({ page }) => {
        const { stage } = await openWithSound(page);
        const bar = stage.getByRole('button', { name: 'Boing from frame 12' });
        await bar.scrollIntoViewIfNeeded();
        const lane = await bar.locator('..').boundingBox();
        const { x, y, height } = await bar.boundingBox();
        await page.mouse.move(x + 10, y + height / 2);
        await page.mouse.down();
        await page.mouse.move(x + 10 + 12 * lane.width / 47, y + height / 2, { steps: 4 });
        await page.mouse.up();
        await expect.poll(async () => (await scene(stage)).sounds[0].frame).toBe(24);
    });

    test('sounds play with the scene and stop with it', async ({ page }) => {
        const { stage, sound } = await openWithSound(page);
        const sounding = () => sound.evaluate(el => el.sounding);
        expect(await sounding()).toBe(false);
        await stage.getByRole('button', { name: 'Play', exact: true }).click();
        await expect.poll(sounding).toBe(true);
        await stage.getByRole('button', { name: 'Pause', exact: true }).click();
        await expect.poll(sounding).toBe(false);
    });

    test('a video has the sound at the same moment as the scene, and frames come with it as a WAV', async ({ page }) => {
        const { stage } = await openWithSound(page);
        await stage.getByText('Export the scene').click();
        const exporter = stage.locator('app-cherub-export');
        await exporter.getByLabel('Size').selectOption('360');
        const able = await page.evaluate(async () => typeof VideoEncoder === 'function' && typeof AudioEncoder === 'function'
            && (await VideoEncoder.isConfigSupported({ codec: 'avc1.640028', width: 640, height: 360, bitrate: 1e6, framerate: 24 })).supported
            && (await AudioEncoder.isConfigSupported({ codec: 'opus', sampleRate: 48000, numberOfChannels: 2 })).supported);
        /** Export, then read the tone's place from the file as a browser hears it. */
        const place = async pick => {
            const download = page.waitForEvent('download');
            await exporter.getByRole('button', { name: 'Export' }).click();
            const chunks = [];
            for await (const chunk of await (await download).createReadStream()) chunks.push(chunk);
            const bytes = pick(Buffer.concat(chunks));
            return page.evaluate(async base64 => {
                const data = Uint8Array.from(atob(base64), c => c.charCodeAt(0));
                const buffer = await new OfflineAudioContext(2, 1, 48000).decodeAudioData(data.buffer);
                const loud = buffer.getChannelData(0).findIndex(v => Math.abs(v) > 0.1);
                return loud / buffer.sampleRate;
            }, bytes.toString('base64'));
        };
        // Some browser builds can't make videos, and the export's own tests cover what it says then.
        if (able) expect(Math.abs(await place(bytes => bytes) - 0.75)).toBeLessThan(0.04);
        await exporter.getByLabel('Format').selectOption('png');
        const wav = await place(bytes => bytes.subarray(bytes.indexOf('RIFF'), bytes.indexOf('RIFF') + 44 + 96000 * 4));
        expect(wav).toBeCloseTo(0.75, 2);
        await expect(exporter.locator('.export-status')).toContainText('The sound is scene-1.wav in the zip.');
    });
});
