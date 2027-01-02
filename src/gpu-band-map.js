/**
 * VIMATHIC — Mathematical Music Visualizer
 * Copyright (c) 2026 S. Melentyev
 * Licensed under the MIT License — see LICENSE.txt
 * https://github.com/vimathic/vimathic
 */

// gpu-band-map.js — the character map for the 38 GPU shader modes.
//
// The CPU formulas get their band layout from buildBandMap(): an estimator,
// box-smoothed, then equalised over the body. The shader modes used a pointwise
// ratio of two slopes instead. On a smooth field both slopes agree, so that
// ratio sits at the middle of its range: over the 38 modes it reached 9.7 bands
// of 24 on average, and the bass end almost never.
//
// Here the mode's own height field is rendered once to a small float target and
// handed to the same buildBandMap(). One law for both engines. The result is a
// per-vertex attribute, so the eight ladder evaluations per vertex per frame are
// not run while it is present.

import * as THREE from 'three';
import { VS } from './shaders.js';
import { buildBandMap, buildVertexAreas } from './band-map.js';
import { sideChart } from './six-sides.js';

/** 65 (the CPU lattice) aliases the finest modes: k = 25 is 2.3 samples per
 *  wave. At 193 the layout stops moving: 257 differs by under 1 band of 24. */
export const GPU_FIELD_GRID = 193;
const EXTENT = 3.5;

/** turb / ramu / h_sech / computeMode, taken from the shipped vertex program so
 *  there is no second copy of the ladder to drift. */
export const MODE_GLSL = VS.slice(VS.indexOf('float turb('), VS.indexOf('float bandMotion('));

export class GpuBandMap {
  constructor(renderer) {
    this._renderer = renderer;
    this._fields = new Map();   // mode → Float32Array, body-independent
    this._maps = new Map();     // mode → Float32Array, for the current body
    this._bodyKey = '';
    this._pairKey = '';
    this._failed = false;
  }

  /** The mode's heights at the reference instant, audio pinned at 0.5. */
  _field(mode) {
    const hit = this._fields.get(mode);
    if (hit) return hit;
    const g = GPU_FIELD_GRID, r = this._renderer;
    if (!this._scene) {
      this._target = new THREE.WebGLRenderTarget(g, g, {
        type: THREE.FloatType, format: THREE.RGBAFormat, depthBuffer: false,
        minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter,
      });
      this._mat = new THREE.RawShaderMaterial({
        glslVersion: THREE.GLSL3, depthTest: false, depthWrite: false,
        uniforms: { uFieldMode: { value: 0 } },
        vertexShader: 'in vec3 position;void main(){gl_Position=vec4(position.xy,0.,1.);}',
        fragmentShader: `precision highp float;precision highp int;
uniform int uFieldMode;out vec4 o;
${MODE_GLSL}
void main(){
  vec2 xz = -${EXTENT.toFixed(1)} + ${(2 * EXTENT).toFixed(1)} * (gl_FragCoord.xy - .5) / ${(g - 1).toFixed(1)};
  o = vec4(computeMode(uFieldMode, xz, .5, .5, .5, 0., .7, 1., 7.), 0., 0., 1.);
}`,
      });
      const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this._mat);
      quad.frustumCulled = false;
      this._scene = new THREE.Scene();
      this._scene.add(quad);
      this._cam = new THREE.Camera();
    }
    this._mat.uniforms.uFieldMode.value = mode;
    const px = new Float32Array(g * g * 4);
    const prev = r.getRenderTarget();
    try {
      r.setRenderTarget(this._target);
      r.render(this._scene, this._cam);
      r.readRenderTargetPixels(this._target, 0, 0, g, g, px);
    } finally {
      r.setRenderTarget(prev);
    }
    // Alpha is written as 1. A target this device cannot render or read back
    // leaves it at 0, and that must not be mistaken for a flat formula.
    if (px[3] !== 1) throw new Error('float readback unavailable');
    const out = new Float32Array(g * g);
    for (let i = 0; i < out.length; i++) out[i] = px[i * 4];
    this._fields.set(mode, out);
    return out;
  }

  _map(mode) {
    const hit = this._maps.get(mode);
    if (hit) return hit;
    const { u } = buildBandMap(this._field(mode), GPU_FIELD_GRID, EXTENT, this._verts);
    this._maps.set(mode, u);
    return u;
  }

  /**
   * Bring aBandG in line with the body and the mode pair about to be drawn.
   * Cheap when nothing changed: two string compares.
   *
   * aBandG is (current, next) + 1. The offset makes an ABSENT attribute, which
   * WebGL reads as 0, mean "no map": the shader then uses its own estimate.
   *
   * @param {?number[]} thin  under 6 SIDES the body's thin axes: each vertex then
   *   takes its band from where its own side reads the mode. Otherwise null.
   */
  sync(geometry, mode, next, R, thin = null) {
    const pos = geometry?.attributes?.position;
    if (this._failed || !pos) return;
    const bodyK = geometry.attributes.aBodyK;
    const dirs = thin ? geometry.attributes.aSideN?.array : null;
    const bodyKey = `${geometry.uuid}|${pos.count}|${R}|${bodyK?.version ?? -1}|${dirs ? 6 : 1}`;
    const pairKey = `${bodyKey}|${mode}|${next}`;
    if (pairKey === this._pairKey) return;
    try {
      if (bodyKey !== this._bodyKey) {
        const n = pos.count, x = new Float32Array(n), z = new Float32Array(n);
        for (let i = 0; i < n; i++) { x[i] = pos.getX(i); z[i] = pos.getZ(i); }
        this._verts = {
          x, z, R, k: bodyK ? bodyK.array : null,
          ...(dirs ? sideChart(pos.array, dirs, thin) : null),
          w: buildVertexAreas(pos.array, geometry.index ? geometry.index.array : null),
        };
        this._maps.clear();
        this._bodyKey = bodyKey;
      }
      const a = this._map(mode), b = this._map(next);
      let attr = geometry.attributes.aBandG;
      if (!attr || attr.count !== pos.count) {
        attr = new THREE.BufferAttribute(new Float32Array(pos.count * 2), 2);
        geometry.setAttribute('aBandG', attr);
      }
      for (let i = 0; i < pos.count; i++) {
        attr.array[i * 2] = a[i] + 1;
        attr.array[i * 2 + 1] = b[i] + 1;
      }
      attr.needsUpdate = true;
      this._pairKey = pairKey;
    } catch (e) {
      // No float targets, or a lost context: the shader's own estimate remains.
      this._failed = true;
      if (geometry.attributes.aBandG) geometry.deleteAttribute('aBandG');
      console.warn('[bands] shader modes keep the in-shader layout:', e.message);
    }
  }
}
