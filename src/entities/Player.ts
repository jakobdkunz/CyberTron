import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { InputManager } from '../core/InputManager';
import { PLAYER_HEIGHT, PLAYER_RADIUS, JUMP_FORCE, GRAVITY } from '../types';

// Roll correction speed (higher = faster correction)
const ROLL_CORRECTION_SPEED = 8; // Corrects in ~0.2-0.3 seconds

/**
 * Player - First-person character with physics and portal-compatible momentum
 */
export class Player {
  body: RAPIER.RigidBody;
  camera: THREE.PerspectiveCamera;

  private controller: RAPIER.KinematicCharacterController;
  private input: InputManager;

  // Velocity tracking for momentum preservation through portals
  private velocity = new THREE.Vector3();
  private verticalVelocity = 0;
  private horizontalMomentum = new THREE.Vector3(); // Carried momentum (e.g., from portal exit)
  private momentumDecay = 0.98; // How quickly momentum decays each frame (higher = lasts longer)

  private isGrounded = true;
  private prevPosition = new THREE.Vector3();

  // Roll correction for portal exits (Portal-style "landing on your feet")
  private currentRoll = 0; // Current camera roll (radians)

  currentLevelId = 0;

  constructor(
    world: RAPIER.World,
    camera: THREE.PerspectiveCamera,
    input: InputManager,
    startPos: THREE.Vector3
  ) {
    this.camera = camera;
    this.input = input;

    // Create kinematic body
    const bodyDesc = RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(
      startPos.x,
      startPos.y,
      startPos.z
    );
    this.body = world.createRigidBody(bodyDesc);

    // Capsule collider
    const colliderDesc = RAPIER.ColliderDesc.capsule(
      PLAYER_HEIGHT / 2 - PLAYER_RADIUS,
      PLAYER_RADIUS
    );
    world.createCollider(colliderDesc, this.body);

    // Character controller for smooth movement
    this.controller = world.createCharacterController(0.01);
    this.controller.enableAutostep(0.5, 0.2, true);
    this.controller.enableSnapToGround(0.5);

    // Initialize camera position
    this.updateCameraFromBody();
    this.prevPosition.copy(this.camera.position);
  }

  get position(): THREE.Vector3 {
    // Return camera position (always up-to-date, unlike body which lags by one frame)
    return this.camera.position.clone();
  }

  get previousPosition(): THREE.Vector3 {
    return this.prevPosition.clone();
  }

  /**
   * Get current velocity (for portal momentum transfer)
   */
  getVelocity(): THREE.Vector3 {
    return this.velocity.clone();
  }

  update(dt: number): void {
    // Store previous position BEFORE we update (camera position is always current)
    this.prevPosition.copy(this.camera.position);

    // Smoothly correct roll toward 0 (Portal-style "landing on feet")
    if (Math.abs(this.currentRoll) > 0.001) {
      const correction = ROLL_CORRECTION_SPEED * dt;
      if (Math.abs(this.currentRoll) < correction) {
        this.currentRoll = 0;
      } else {
        this.currentRoll -= Math.sign(this.currentRoll) * correction;
      }
    }

    // Movement input (relative to player facing)
    const inputMove = new THREE.Vector3();
    if (this.input.isKeyDown('KeyW')) inputMove.z -= 1;
    if (this.input.isKeyDown('KeyS')) inputMove.z += 1;
    if (this.input.isKeyDown('KeyA')) inputMove.x -= 1;
    if (this.input.isKeyDown('KeyD')) inputMove.x += 1;
    inputMove.normalize().multiplyScalar(0.2);
    inputMove.applyEuler(new THREE.Euler(0, this.input.rotation.x, 0));

    // Jump
    if (this.input.isKeyDown('Space') && this.isGrounded) {
      this.verticalVelocity = JUMP_FORCE;
      this.isGrounded = false;
    }

    // Apply gravity
    this.verticalVelocity -= GRAVITY * dt;

    // Decay horizontal momentum from portal exits
    this.horizontalMomentum.multiplyScalar(this.momentumDecay);
    if (this.horizontalMomentum.length() < 0.01) {
      this.horizontalMomentum.set(0, 0, 0);
    }

    // Combine input movement with carried momentum
    const totalHorizontal = inputMove.clone().add(this.horizontalMomentum);

    // Build velocity vector
    this.velocity.set(totalHorizontal.x, this.verticalVelocity * dt, totalHorizontal.z);

    // Compute movement with collision
    this.controller.computeColliderMovement(this.body.collider(0), {
      x: this.velocity.x,
      y: this.velocity.y,
      z: this.velocity.z,
    });
    const corrected = this.controller.computedMovement();

    // Check if grounded
    if (this.controller.computedGrounded()) {
      this.isGrounded = true;
      if (this.verticalVelocity < 0) this.verticalVelocity = 0;
      // Clear vertical momentum when grounded
      this.horizontalMomentum.y = 0;
    }

    // Update velocity to reflect actual movement (for accurate portal transfer)
    this.velocity.set(corrected.x, corrected.y, corrected.z);

    // Apply movement
    const pos = this.body.translation();
    this.body.setNextKinematicTranslation({
      x: pos.x + corrected.x,
      y: pos.y + corrected.y,
      z: pos.z + corrected.z,
    });

    this.updateCameraFromBody();
  }

  private updateCameraFromBody(): void {
    const pos = this.body.translation();
    this.camera.position.set(pos.x, pos.y + PLAYER_HEIGHT / 2, pos.z);
    
    // Apply yaw, pitch, and roll (roll decays to 0 after portal exits)
    this.camera.quaternion.setFromEuler(
      new THREE.Euler(this.input.rotation.y, this.input.rotation.x, this.currentRoll, 'YXZ')
    );
  }

  /**
   * Teleport player through a portal with full momentum preservation
   */
  teleportThroughPortal(
    newPos: THREE.Vector3,
    newQuat: THREE.Quaternion,
    newVelocity: THREE.Vector3
  ): void {
    // Set physics body position (account for eye height)
    this.body.setTranslation(
      { x: newPos.x, y: newPos.y - PLAYER_HEIGHT / 2, z: newPos.z },
      true
    );

    // Extract yaw, pitch, and roll from quaternion
    // The camera will start with this roll and smoothly correct to 0
    // (Portal-style "landing on your feet")
    const euler = new THREE.Euler().setFromQuaternion(newQuat, 'YXZ');
    const pitch = euler.x;
    const yaw = euler.y;
    const roll = euler.z;
    
    this.input.setRotation(yaw, pitch);
    this.currentRoll = roll; // Will smoothly decay to 0

    // Only preserve momentum if there's significant velocity (jumping/falling/launched)
    // Normal walking velocity (~0.2) shouldn't carry momentum
    const horizontalSpeed = Math.sqrt(newVelocity.x ** 2 + newVelocity.z ** 2);
    const MOMENTUM_THRESHOLD = 0.3; // Only carry momentum above this speed

    if (horizontalSpeed > MOMENTUM_THRESHOLD) {
      this.horizontalMomentum.set(newVelocity.x, 0, newVelocity.z);
    } else {
      this.horizontalMomentum.set(0, 0, 0);
    }

    // Always preserve vertical velocity (for jumps/falls through portals)
    this.verticalVelocity = newVelocity.y / (1 / 60); // Convert back from per-frame to per-second

    // Update stored velocity
    this.velocity.copy(newVelocity);

    // Update camera immediately
    this.updateCameraFromBody();

    // Don't update prevPosition here - let it be updated next frame
    // This prevents immediate re-triggering of portal crossing
  }

  /**
   * Simple teleport (legacy, without velocity)
   */
  teleport(newPos: THREE.Vector3, newQuat: THREE.Quaternion): void {
    this.teleportThroughPortal(newPos, newQuat, new THREE.Vector3());
  }
}
