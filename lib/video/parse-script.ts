/**
 * Reads the AI's answer to "write me a video script" (SYN-1458).
 *
 * An answer with no usable scenes is refused. It is never padded out with stock
 * text, because the result is saved and shown as the finished script.
 */

import { z } from 'zod';

export interface VideoScriptScene {
  sceneNumber: number;
  duration: string;
  voiceover: string;
  visualDescription: string;
  textOverlay?: string;
}

export interface VideoScript {
  title: string;
  hook?: string;
  scenes: VideoScriptScene[];
  callToAction?: string;
  totalDuration: string;
  style: string;
  suggestedMusic?: string;
  hashtags?: string[];
}

/** The AI did not return a usable script. Callers must not save one. */
export class UnusableScriptError extends Error {
  constructor() {
    super('The AI did not return a usable script. Please try again.');
    this.name = 'UnusableScriptError';
  }
}

const text = z.string().trim().min(1);
/** A detail the script still works without: anything but text is left out. */
const detail = text.optional().catch(undefined);

const scriptSchema = z.object({
  title: detail,
  hook: detail,
  scenes: z
    .array(
      z.object({
        duration: detail,
        voiceover: z.string().trim(), // a silent scene is fine
        visualDescription: text,
        textOverlay: detail,
      })
    )
    .refine(scenes => scenes.some(scene => scene.voiceover)), // a silent script is not
  callToAction: detail,
  totalDuration: detail,
  suggestedMusic: detail,
  hashtags: z.array(text).optional().catch(undefined),
});

/** `asked` is what the person chose. It fills in labels only, never content. */
export function parseVideoScript(
  answer: string,
  asked: { title: string; duration: string; style: string }
): VideoScript {
  let json: unknown;
  try {
    json = JSON.parse(answer.replace(/```(?: *json)?\n?/gi, '').trim());
  } catch {
    throw new UnusableScriptError();
  }
  const parsed = scriptSchema.safeParse(json);
  if (!parsed.success) throw new UnusableScriptError();

  const { scenes, ...rest } = parsed.data;
  return {
    ...rest,
    title: rest.title ?? asked.title,
    totalDuration: rest.totalDuration ?? asked.duration,
    style: asked.style,
    scenes: scenes.map((scene, i) => ({
      ...scene,
      sceneNumber: i + 1,
      duration: scene.duration ?? '',
    })),
  };
}
