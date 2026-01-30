import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { InputManager } from '../core/InputManager';
import { PLAYER_HEIGHT, PLAYER_RADIUS, JUMP_FORCE, GRAVITY } from '../types';

// Roll correction speed (higher = faster correction)
const ROLL_CORRECTION_SPEED = 8; // Corrects in ~0.2-0.3 seconds

// Friction constants
const GROUND_FRICTION = 0.85; // Horizontal momentum decay when grounded (lower = more friction)
const AIR_FRICTION = 0.92;    // Horizontal momentum decay in air (original value)
const MOMENTUM_MIN = 0.01;    // Below this, momentum is zeroed
const MOMENTUM_MAX = 0.5;     // Cap on horizontal momentum magnitude

// Running acceleration curve (exponential decay - fast to 0.25, slow after)
const RUN_MAX_SPEED = 0.80;     // Max speed cap
const RUN_ACCEL_RATE = 2.0;     // Base acceleration (per second)
const RUN_ACCEL_DECAY = 8.0;    // How fast acceleration drops off with speed
const RUN_DECEL_RATE = 3.0;     // Deceleration when not moving (per second)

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
  private horizontalMomentum = new THREE.Vector3(); // Carried momentum (e.g., from grapple, portal exit)

  private isGrounded = true;
  private prevPosition = new THREE.Vector3();

  // Roll correction for portal exits (Portal-style "landing on your feet")
  private currentRoll = 0; // Current camera roll (radians)

  // External forces (e.g., grapple pull)
  private externalForce = new THREE.Vector3();
  
  // Swing physics (separate from normal movement to avoid fighting the character controller)
  private swingVelocity = new THREE.Vector3();
  
  // Double jump
  private hasDoubleJump = true;
  private wasSpaceDown = false; // Track for edge detection
  
  // Running acceleration
  private runSpeed = 0; // Current running speed (builds up over time)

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

  /**
   * Check if player is on the ground
   */
  get grounded(): boolean {
    return this.isGrounded;
  }
  
  /**
   * Check if double jump is available
   */
  get canDoubleJump(): boolean {
    return this.hasDoubleJump;
  }
  
  /**
   * Reset double jump (called when grapple connects)
   */
  resetDoubleJump(): void {
    this.hasDoubleJump = true;
  }

  /**
   * Apply an external force (e.g., from grapple hook)
   * Adds to momentum which persists with friction
   */
  applyForce(force: THREE.Vector3): void {
    this.externalForce.add(force);
  }
  
  /**
   * Set momentum directly (e.g., for grapple release)
   */
  setMomentum(momentum: THREE.Vector3): void {
    this.horizontalMomentum.set(momentum.x, 0, momentum.z);
    this.verticalVelocity = momentum.y / (1 / 60); // Convert to per-second
  }

  /**
   * Apply rope constraint - proper pendulum physics
   * Constrains position to rope length, converts velocity to tangential
   */
  applyRopeConstraint(anchorPoint: THREE.Vector3, ropeLength: number): void {
    const currentPos = this.camera.position.clone();
    const toAnchor = anchorPoint.clone().sub(currentPos);
    const currentDistance = toAnchor.length();
    
    // Avoid division by zero
    if (currentDistance < 0.001) return;
    
    // Direction from player toward anchor (along rope)
    const ropeDir = toAnchor.clone().normalize();
    
    // If rope is taut (at or beyond rope length), enforce constraints
    if (currentDistance >= ropeLength) {
      // 1. POSITION CONSTRAINT: Snap to rope length
      const targetPos = anchorPoint.clone().sub(ropeDir.clone().multiplyScalar(ropeLength));
      this.body.setTranslation({
        x: targetPos.x,
        y: targetPos.y - PLAYER_HEIGHT / 2,
        z: targetPos.z,
      }, true);
      this.updateCameraFromBody();
      
      // 2. VELOCITY CONSTRAINT: Remove outward radial component from swingVelocity
      // radialSpeed > 0 means moving toward anchor, < 0 means moving away
      const radialSpeed = this.swingVelocity.dot(ropeDir);
      
      // Only remove velocity if it would stretch the rope (moving away from anchor)
      if (radialSpeed < 0) {
        // Remove the radial component, keeping only tangential velocity
        const radialVel = ropeDir.clone().multiplyScalar(radialSpeed);
        this.swingVelocity.sub(radialVel);
      }
    }
    // If slack (within rope length), allow free movement - rope doesn't constrain
  }

  update(dt: number, timeScale: number = 1.0): void {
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

    // Movement input (relative to player facing) - scaled by timeScale for slowdown
    const inputMove = new THREE.Vector3();
    if (this.input.isKeyDown('KeyW')) inputMove.z -= 1;
    if (this.input.isKeyDown('KeyS')) inputMove.z += 1;
    if (this.input.isKeyDown('KeyA')) inputMove.x -= 1;
    if (this.input.isKeyDown('KeyD')) inputMove.x += 1;
    
    // Update run speed using exponential decay acceleration
    // accel = rate * e^(-decay * speed) - fast at 0, drops off exponentially
    const isMoving = inputMove.lengthSq() > 0;
    if (isMoving && this.runSpeed < RUN_MAX_SPEED) {
      // Exponential decay: acceleration drops off based on current speed
      // At 0: full rate. At 0.25: ~14% of rate. At 0.5: ~2% of rate.
      const accel = RUN_ACCEL_RATE * Math.exp(-RUN_ACCEL_DECAY * this.runSpeed);
      this.runSpeed = Math.min(RUN_MAX_SPEED, this.runSpeed + accel * dt);
    } else if (!isMoving) {
      // Decelerate when not moving
      this.runSpeed = Math.max(0, this.runSpeed - RUN_DECEL_RATE * dt);
    }
    
    inputMove.normalize().multiplyScalar(this.runSpeed * timeScale);
    inputMove.applyEuler(new THREE.Euler(0, this.input.rotation.x, 0));

    // NORMAL MOVEMENT: Use character controller
    // Jump (with double jump support)
    const isSpaceDown = this.input.isKeyDown('Space');
    const spaceJustPressed = isSpaceDown && !this.wasSpaceDown;
    
    if (spaceJustPressed) {
      if (this.isGrounded) {
        // Normal jump from ground
        this.verticalVelocity = JUMP_FORCE;
        this.isGrounded = false;
      } else if (this.hasDoubleJump) {
        // Double jump in air
        this.verticalVelocity = JUMP_FORCE;
        this.hasDoubleJump = false;
      }
    }
    this.wasSpaceDown = isSpaceDown;

    // Apply gravity
    this.verticalVelocity -= GRAVITY * dt;

    // Apply external forces to momentum (accumulates)
    this.horizontalMomentum.x += this.externalForce.x;
    this.horizontalMomentum.z += this.externalForce.z;
    this.verticalVelocity += this.externalForce.y;
    
    // Clear external force
    this.externalForce.set(0, 0, 0);

    // Input movement also builds momentum (so you coast when releasing keys)
    const inputContribution = 0.08;
    this.horizontalMomentum.x += inputMove.x * inputContribution;
    this.horizontalMomentum.z += inputMove.z * inputContribution;

    // Apply friction to horizontal momentum
    const friction = this.isGrounded ? GROUND_FRICTION : AIR_FRICTION;
    this.horizontalMomentum.multiplyScalar(friction);
    
    // Cap momentum to prevent crazy speeds
    const momentumMag = this.horizontalMomentum.length();
    if (momentumMag > MOMENTUM_MAX) {
      this.horizontalMomentum.multiplyScalar(MOMENTUM_MAX / momentumMag);
    }
    
    // Zero out tiny momentum values
    if (momentumMag < MOMENTUM_MIN) {
      this.horizontalMomentum.set(0, 0, 0);
    }

    // Total movement = direct input + momentum (momentum also scaled by timeScale)
    const scaledMomentum = this.horizontalMomentum.clone().multiplyScalar(timeScale);
    const totalHorizontal = inputMove.clone().multiplyScalar(0.7).add(scaledMomentum);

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
      const wasInAir = !this.isGrounded;
      this.isGrounded = true;
      if (this.verticalVelocity < 0) this.verticalVelocity = 0;
      // Clear vertical momentum when grounded
      this.horizontalMomentum.y = 0;
      // Reset double jump when landing
      this.hasDoubleJump = true;
      
      // Sync runSpeed from current horizontal velocity when landing
      // corrected is per-frame movement, runSpeed is used as inputMove multiplier (* 0.7)
      // So: runSpeed ≈ horizontalMovement / 0.7
      if (wasInAir) {
        const horizontalMove = Math.sqrt(corrected.x ** 2 + corrected.z ** 2);
        const estimatedRunSpeed = horizontalMove / 0.7;
        this.runSpeed = Math.max(this.runSpeed, Math.min(estimatedRunSpeed, RUN_MAX_SPEED));
      }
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

  /**
   * Update while swinging on grapple - uses direct physics instead of character controller
   * Note: ropeLength and anchorPoint are passed so we can check if rope is slack
   */
  updateSwinging(dt: number, anchorPoint: THREE.Vector3 | null, ropeLength: number): void {
    // Store previous position for portal crossing detection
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
    inputMove.normalize();
    inputMove.applyEuler(new THREE.Euler(0, this.input.rotation.x, 0));
    
    // Check if rope is slack (player is within rope length)
    const currentPos = this.camera.position;
    const distanceToAnchor = anchorPoint ? currentPos.distanceTo(anchorPoint) : 0;
    const ropeIsSlack = !anchorPoint || distanceToAnchor < ropeLength * 0.98;
    
    // Apply gravity to swing velocity
    this.swingVelocity.y -= GRAVITY * dt;
    
    // Input influence - allows player to pump the swing and control direction
    // Slightly less control when taut (constrained to arc) but still responsive
    const inputInfluence = ropeIsSlack ? 15.0 : 12.0;
    this.swingVelocity.x += inputMove.x * inputInfluence * dt;
    this.swingVelocity.z += inputMove.z * inputInfluence * dt;
    
    // Compute movement
    const proposedMove = this.swingVelocity.clone().multiplyScalar(dt);
    
    // Apply movement directly (constraint will fix position afterward if needed)
    const bodyPos = this.body.translation();
    this.body.setTranslation({
      x: bodyPos.x + proposedMove.x,
      y: bodyPos.y + proposedMove.y,
      z: bodyPos.z + proposedMove.z,
    }, true);
    
    this.updateCameraFromBody();
    
    // Update velocity tracker for portal transfers
    this.velocity.copy(proposedMove);
    
    // Not grounded while swinging
    this.isGrounded = false;
  }
  
  /**
   * Start swinging - capture current velocity into swing system
   * Called with the current input state to compute true velocity
   */
  startSwinging(): void {
    // Get current input for velocity calculation
    const inputMove = new THREE.Vector3();
    if (this.input.isKeyDown('KeyW')) inputMove.z -= 1;
    if (this.input.isKeyDown('KeyS')) inputMove.z += 1;
    if (this.input.isKeyDown('KeyA')) inputMove.x -= 1;
    if (this.input.isKeyDown('KeyD')) inputMove.x += 1;
    inputMove.normalize().multiplyScalar(0.2);
    inputMove.applyEuler(new THREE.Euler(0, this.input.rotation.x, 0));
    
    // Calculate total horizontal velocity (same formula as update())
    // totalHorizontal = inputMove * 0.7 + horizontalMomentum
    const totalHorizontal = inputMove.clone().multiplyScalar(0.7).add(this.horizontalMomentum);
    
    // Convert to per-second velocity for swing system
    // horizontalMomentum and inputMove contribution are per-frame, so multiply by 60
    this.swingVelocity.set(
      totalHorizontal.x * 60,
      this.verticalVelocity, // Already per-second
      totalHorizontal.z * 60
    );
  }
  
  /**
   * Stop swinging - transfer swing velocity back to normal momentum
   */
  stopSwinging(): void {
    // Transfer swing velocity back to momentum system
    const dt = 1/60;
    this.horizontalMomentum.set(
      this.swingVelocity.x * dt,
      0,
      this.swingVelocity.z * dt
    );
    this.verticalVelocity = this.swingVelocity.y;
    
    // Sync runSpeed from swing horizontal velocity
    // swingVelocity is per-second, convert to per-frame then estimate runSpeed
    const horizontalSwingMove = Math.sqrt(this.swingVelocity.x ** 2 + this.swingVelocity.z ** 2) * dt;
    const estimatedRunSpeed = horizontalSwingMove / 0.7;
    this.runSpeed = Math.max(this.runSpeed, Math.min(estimatedRunSpeed, RUN_MAX_SPEED));
    
    // Clear swing velocity
    this.swingVelocity.set(0, 0, 0);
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
