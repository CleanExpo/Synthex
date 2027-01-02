/** What counts as a usable video script (SYN-1458). */
import {
  parseVideoScript,
  UnusableScriptError,
} from '@/lib/video/parse-script';

const ASKED = {
  title: 'Drying tips',
  duration: '15-60s',
  style: 'Social Reel',
};
const SCENE = {
  sceneNumber: 1,
  duration: '5s',
  voiceover: 'Open the windows first.',
  visualDescription: 'A tradesperson opens a window',
  textOverlay: 'Step one',
};
const parse = (answer: unknown) =>
  parseVideoScript(
    typeof answer === 'string' ? answer : JSON.stringify(answer),
    ASKED
  );

describe('parseVideoScript', () => {
  it('keeps a complete script as the AI wrote it', () => {
    const script = {
      title: 'Dry it fast',
      hook: 'Wet carpet?',
      scenes: [SCENE, { ...SCENE, sceneNumber: 2, voiceover: 'Then call us.' }],
      callToAction: 'Call today',
      totalDuration: '30s',
      style: 'Social Reel',
      suggestedMusic: 'Upbeat',
      hashtags: ['drying', 'tips'],
    };
    expect(parse(script)).toEqual(script);
  });

  it.each(['```', '```json', '```JSON', '``` json'])(
    'reads an answer wrapped in a %s fence',
    fence => {
      const script = JSON.stringify({ scenes: [SCENE] });
      expect(parse([fence, script, '```'].join('\n')).scenes).toEqual([SCENE]);
    }
  );

  it.each([
    ['nothing', ''],
    ['an apology', 'Sorry, I cannot help with that.'],
    ['a cut-off answer', '{"title":"Dry it fast","scenes":[{"voiceover":"Op'],
    ['an empty object', {}],
    ['a list', []],
    ['an error', { error: 'try again' }],
    ['no scenes', { title: 'T', scenes: [] }],
    ['scenes that are not a list', { scenes: 'Scene one' }],
    ['a scene that is only text', { scenes: ['Scene one'] }],
    ['nothing to say in any scene', { scenes: [{ ...SCENE, voiceover: ' ' }] }],
    ['one broken scene among good ones', { scenes: [SCENE, null] }],
  ])('refuses %s', (_name, answer) => {
    expect(() => parse(answer)).toThrow(UnusableScriptError);
  });

  const BAD = [undefined, null, [], {}, true, 7];
  it.each([0, 1, 2])('refuses a script when scene %i is unusable', n => {
    const withScene = (scene: unknown) => ({
      scenes: [SCENE, SCENE, SCENE].map((s, i) => (i === n ? scene : s)),
    });
    for (const bad of [
      ...BAD,
      'Scene one',
      ...BAD.map(voiceover => ({ ...SCENE, voiceover })),
      ...[...BAD, '', ' '].map(visualDescription => ({
        ...SCENE,
        visualDescription,
      })),
    ]) {
      expect(() => parse(withScene(bad))).toThrow(UnusableScriptError);
    }
  });

  it('allows a silent scene beside a spoken one', () => {
    const out = parse({ scenes: [SCENE, { ...SCENE, voiceover: '' }] });
    expect(out.scenes.map(s => s.voiceover)).toEqual([SCENE.voiceover, '']);
  });

  it('fills in labels from what the person asked for, and numbers the scenes', () => {
    const { sceneNumber: _n, duration: _d, textOverlay: _t, ...bare } = SCENE;
    expect(parse({ scenes: [bare, bare] })).toEqual({
      title: ASKED.title,
      totalDuration: ASKED.duration,
      style: ASKED.style,
      scenes: [
        { ...bare, sceneNumber: 1, duration: '' },
        { ...bare, sceneNumber: 2, duration: '' },
      ],
    });
  });

  it('leaves out a detail the preview could not show', () => {
    const out = parse({
      scenes: [{ ...SCENE, textOverlay: { text: 'x' } }],
      title: { text: 'x' },
      hook: { line: 'x' },
      callToAction: 7,
      totalDuration: 30,
      suggestedMusic: ['Upbeat'],
      hashtags: 'drying',
    });
    const { textOverlay: _t, ...scene } = SCENE;
    expect(out).toEqual({
      title: ASKED.title,
      totalDuration: ASKED.duration,
      style: ASKED.style,
      scenes: [scene],
    });
  });
});
