import type { FactoryScene } from '../render/scene';

/** Hält die aktive Szene, damit Werkzeugleiste und Tastatur Zoom/Ausschnitt steuern können. */
let current: FactoryScene | undefined;

export const sceneRegistry = {
  get: (): FactoryScene | undefined => current,
  set: (scene: FactoryScene | undefined): void => {
    current = scene;
  },
};
