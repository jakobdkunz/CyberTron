import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';

/**
 * Shared type definitions
 */

export interface PortalData {
  mesh: THREE.Mesh;
  border: THREE.Mesh;
  material: THREE.ShaderMaterial;
  camera: THREE.PerspectiveCamera;
  renderTarget: THREE.WebGLRenderTarget;
  destination: PortalData | null;
  color: number;
  levelId: number;
}

export interface GameContext {
  scene: THREE.Scene;
  world: RAPIER.World;
  camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer;
}

export const PLAYER_HEIGHT = 1.8;
export const PLAYER_RADIUS = 0.4;
export const JUMP_FORCE = 8;
export const GRAVITY = 20;
export const PORTAL_RES = 512;
export const LEVEL_SPACING = 1000;
