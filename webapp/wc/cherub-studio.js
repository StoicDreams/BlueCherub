/*!
 * Blue Cherub studio: the editor, with a Rig tab (app-cherub-rigger) and an Animate tab (app-cherub-animator).
 * Opening the Animate tab hands it the rig from the Rig tab whenever the rig has changed. Above them, app-cherub-project
 * saves both tabs' work in this browser as it changes, and lists the projects kept there.
 * Copyright © 2026 Stoic Dreams - https://www.stoicdreams.com
 */
"use strict"
{
    // The studio leaves the page when someone opens another page of the site, or is signed out. Its work waits here, so it's
    // still there when they come back.
    let kept = null;
    const guard = ev => {
        // Everything is stored by now, or was never worth storing.
        if (!kept || !(kept.project.pending || kept.project.error)) return;
        ev.preventDefault();
        ev.returnValue = '';
    };

    function keep(work) {
        kept = work;
        window.removeEventListener('beforeunload', guard);
        // The tabs' own warnings leave the page with them, so closing the browser still warns about unsaved work.
        if (work) window.addEventListener('beforeunload', guard);
    }

    webui.define("app-cherub-studio", {
        preload: 'app:cherub-rigger app:cherub-animator app:cherub-stage app:cherub-project',
        constructor() {
            const t = this;
            t._tabs = [...t.template.querySelectorAll('[role="tab"]')];
            t._panels = [...t.template.querySelectorAll('[role="tabpanel"]')];
            t._rigger = t.template.querySelector('app-cherub-rigger');
            t._animator = t.template.querySelector('app-cherub-animator');
            t._project = t.template.querySelector('app-cherub-project');
            t._scene = t.template.querySelector('app-cherub-stage');
            t._member = t.template.querySelector('.member select');
            t._scene.project = t._project;
            t._editors = t.template.querySelector('.editors');
            t._lastRig = '';
            t._tab = 'rig';
            t._project.source = () => {
                const svg = t._rigger.svgText;
                if (!svg) return null;
                // A part renamed on the Rig tab is saved with its keys under the new name.
                t._animator.followRig(t._rigger.partKeys);
                return { svg, viewBox: t._rigger.viewBox, rig: t._rigger.rigData, partKeys: t._rigger.partKeys, name: t._rigger.fileName, scene: t._animator.workScene };
            };
            // With `stay`, the tab on screen stays, for changes made on the Scene tab.
            t._project.show = async (content, { stay } = {}) => {
                t._opening = true;
                try {
                    t._rigger.openProject(content?.svg ? content : null);
                    t._animator.openProject(content?.scene);
                    t._lastRig = '';
                    // The Animate tab gets the rig now, not when it's opened, so its keys follow parts renamed before then.
                    await t._handOver();
                    if (!stay) {
                        t._scene.reset();
                        const busy = (t._project.readStage().scene?.cast.length || 0) > 1;
                        await t.showTab(busy ? 'scene' : content?.scene?.tracks?.length ? 'animate' : 'rig');
                    }
                } finally {
                    t._opening = false;
                }
            };
            [t._rigger, t._animator].forEach(editor => {
                editor.addEventListener('edited', () => {
                    // Filling the editors isn't an edit, but someone can already make one while a project is still opening.
                    if (t._ready && !t._restoring && (!t._opening || editor.isDirty)) t._project.changed();
                });
            });
            t._project.addEventListener('saved', () => {
                t._rigger.markSaved();
                t._animator.markSaved();
            });
            t._project.addEventListener('listing', () => {
                t._editors.hidden = t._project.listing;
                if (t._project.listing) {
                    t._animator.pause();
                    t._scene.pause();
                }
            });
            t._animator.openRig = async ({ svg, rig, name }) => {
                t._rigger.loadSvg(svg, `${name}.svg`, rig);
                await t._handOver();
            };
            t._rigger.openSample = () => !t._animator.workScene.tracks.length && t._animator.loadSample();
            t._scene.addEventListener('edit-member', ev => t.showTab(ev.detail.tab));
            t._member.addEventListener('change', async () => {
                await t._scene.select(t._member.value);
                await t.showTab(t._tab);
            });
            t._tabs.forEach((tab, index) => {
                tab.addEventListener('click', () => t.showTab(tab.dataset.tab));
                tab.addEventListener('keydown', ev => {
                    const step = { ArrowRight: 1, ArrowLeft: -1 }[ev.key];
                    if (ev.key === 'Home' || ev.key === 'End' || step) {
                        ev.preventDefault();
                        const next = ev.key === 'Home' ? 0 : ev.key === 'End' ? t._tabs.length - 1 : (index + step + t._tabs.length) % t._tabs.length;
                        t.showTab(t._tabs[next].dataset.tab);
                        t._tabs[next].focus();
                    }
                });
            });
        },
        async connected() {
            const t = this;
            t._ready = true;
            // The scene's sounds play on the Animate tab too, for matching a mouth to a voice.
            Promise.all(['stage', 'sound', 'animator'].map(name => customElements.whenDefined(`app-cherub-${name}`))).then(() => t._scene.sound.accompany(t._animator.player));
            const work = kept;
            keep(null);
            if (!work) {
                await t._project.start();
                return;
            }
            // Putting the work back isn't an edit, and its project comes last.
            t._restoring = true;
            try {
                if (work.rigger) t._rigger.restoreWork(work.rigger);
                t._lastRig = work.lastRig;
                const restored = work.animator ? t._animator.restoreWork(work.animator) : null;
                await Promise.all([restored, t.showTab(work.tab)]);
            } finally {
                t._restoring = false;
            }
            t._project.restore(work.project);
            if (t._tab === 'scene') await t._scene.refresh();
            t._renderMembers();
        },
        disconnected() {
            const t = this;
            // Taken off the page before it was ready, so it has nothing of its own, and what waits is still wanted.
            if (!t._ready) return;
            const rigger = t._rigger.keepWork();
            const animator = t._animator.keepWork();
            keep(rigger || animator ? { rigger, animator, tab: t._tab, lastRig: t._lastRig, project: t._project.keep() } : null);
        },
        reconnected() {
            // The same studio is back, with its work still in it.
            keep(null);
        },
        /** Show the "rig" or "animate" tab. */
        async showTab(name) {
            const t = this;
            t._tab = name;
            t._tabs.forEach(tab => {
                const active = tab.dataset.tab === name;
                tab.setAttribute('aria-selected', active ? 'true' : 'false');
                tab.tabIndex = active ? 0 : -1;
            });
            t._panels.forEach(panel => { panel.hidden = panel.dataset.tab !== name; });
            if (name !== 'animate') t._animator.pause();
            if (name === 'scene') {
                t._renderMembers();
                await t._scene.refresh();
                return;
            }
            t._scene.pause();
            // The Scene tab's selection is who the other two tabs work on.
            await t._project.openMember(t._scene.selected);
            if (name === 'animate') await t._handOver();
            t._renderMembers();
        },
        /** Say whose rig and keys the Rig and Animate tabs have, once a scene has more than one member. */
        _renderMembers() {
            const t = this;
            const members = t._scene.members;
            const { project } = t._project;
            t._member.closest('.member').hidden = t._tab === 'scene' || members.length < 2 || !project.scenes.length;
            t._member.replaceChildren(...members.map(({ id, name }) => new Option(name, id)));
            t._member.value = t._scene.selected || '';
        },
        /** Give the Animate tab the Rig tab's rig, if it changed. */
        async _handOver() {
            const t = this;
            const svg = t._rigger.svgText;
            if (!svg) return;
            const rig = t._rigger.rigData;
            const current = svg + JSON.stringify(rig.parts);
            if (current === t._lastRig) return;
            t._lastRig = current;
            if (!Object.keys(rig.parts).length) return;
            await t._animator.setRig({ svg, rig, name: rig.svg.replace(/\.svg$/i, ''), partKeys: t._rigger.partKeys });
        },
        shadowTemplate: `
<app-cherub-project></app-cherub-project>
<div class="editors">
<div class="tabs" role="tablist" aria-label="Studio">
<button type="button" role="tab" id="tab-rig" data-tab="rig" aria-selected="true" aria-controls="panel-rig">Rig</button>
<button type="button" role="tab" id="tab-animate" data-tab="animate" aria-selected="false" aria-controls="panel-animate" tabindex="-1">Animate</button>
<button type="button" role="tab" id="tab-scene" data-tab="scene" aria-selected="false" aria-controls="panel-scene" tabindex="-1">Scene</button>
</div>
<p class="member" hidden><label>Working on <select name="member"></select></label></p>
<div role="tabpanel" id="panel-rig" data-tab="rig" aria-labelledby="tab-rig"><app-cherub-rigger></app-cherub-rigger></div>
<div role="tabpanel" id="panel-animate" data-tab="animate" aria-labelledby="tab-animate" hidden><app-cherub-animator></app-cherub-animator></div>
<div role="tabpanel" id="panel-scene" data-tab="scene" aria-labelledby="tab-scene" hidden><app-cherub-stage></app-cherub-stage></div>
</div>
<style type="text/css">
:host {
display:block;
}
[hidden] {
display:none !important;
}
.tabs {
display:flex;
gap:0.25rem;
margin-bottom:0.75rem;
border-bottom:2px solid color-mix(in srgb, currentColor 25%, transparent);
}
[role="tab"] {
font:inherit;
padding:0.45rem 1.25rem;
border:none;
border-radius:0.4rem 0.4rem 0 0;
background:transparent;
color:inherit;
cursor:pointer;
}
[role="tab"][aria-selected="true"] {
background:var(--color-primary, #0980a4);
color:var(--color-primary-offset, #fff);
}
.member {
margin:0 0 0.75rem;
}
.member select {
font:inherit;
padding:0.3rem 1.8em 0.3rem 0.4rem;
max-width:100%;
border:1px solid color-mix(in srgb, currentColor 25%, transparent);
border-radius:0.3rem;
color:var(--color-background-offset, #fff);
background:linear-gradient(45deg, transparent 50%, currentColor 50%) right calc(0.5em + 5px) center / 5px 5px no-repeat, linear-gradient(135deg, currentColor 50%, transparent 50%) right 0.5em center / 5px 5px no-repeat, var(--color-background, #333);
appearance:none;
-webkit-appearance:none;
cursor:pointer;
}
.member option {
color:#000;
background-color:#fff;
}
[role="tab"]:focus-visible, .member select:focus-visible {
outline:3px solid var(--color-active, #0b78ce);
outline-offset:2px;
}
</style>
`
    });
}
