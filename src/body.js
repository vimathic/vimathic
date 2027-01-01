// body.js — which body is on the stage.

/**
 * What the formulas move and WIRE and PTS draw: an imported model while one is
 * up, the shape otherwise. The shape waits out of sight and is left as it was.
 */
export const bodyOf = r => r.modelMeshes?.[0] ?? r.gpuMesh;
