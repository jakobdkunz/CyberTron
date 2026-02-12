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
export const PLAYER_RADIUS = 0.5;
export const JUMP_FORCE = 8;
export const GRAVITY = 20;
export const PORTAL_RES = 512;
export const LEVEL_SPACING = 1000;

/**
 * Death plane configuration for a level
 * When player falls below fadeStartY, screen starts fading to black.
 * When player hits fadeEndY, they're teleported to respawn position.
 */
export interface DeathPlaneConfig {
  fadeStartY: number;           // Y position where fade begins
  fadeEndY: number;             // Y position where teleport occurs (100% black)
  respawnLevelId: number;       // Level ID to respawn in (updates currentLevelId)
  respawnLocalPosition: { x: number; y: number; z: number };  // Local position within respawn level
  respawnYaw: number;           // Yaw rotation (radians) for player facing direction
}
