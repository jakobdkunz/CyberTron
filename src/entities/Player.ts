import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { InputManager } from '../core/InputManager';
import { PLAYER_HEIGHT, PLAYER_RADIUS, JUMP_FORCE, GRAVITY } from '../types';

// =============================================================================
// PHYSICS CONSTANTS - All velocities are in units per SECOND for consistency
// =============================================================================

// Roll correction speed (higher = faster correction)
const ROLL_CORRECTION_SPEED = 8;

// Ground movement - responsive with quick direction changes
const GROUND_BASE_SPEED = 12.0;     // Speed reached quickly (units/sec)
const GROUND_MAX_SPEED = 18.0;      // Max speed with sustained running (units/sec)
const GROUND_ACCEL = 80.0;          // How fast we accelerate toward target (units/sec²)
const GROUND_DECEL = 60.0;          // How fast we stop when no input (units/sec²)
const GROUND_SPEED_BUILDUP = 3.0;   // How fast max speed increases from base to max (units/sec²)

// Air movement - preserve momentum, moderate steering
const AIR_MAX_SPEED = 12.0;         // Max speed achievable from air input (units/sec)
const AIR_ACCEL = 25.0;             // Air steering acceleration (units/sec²)
const AIR_FRICTION = 0.5;           // Air friction (units/sec² equivalent)

// Minimum speed threshold
const SPEED_MIN = 0.1;              // Below this, velocity is zeroed (units/sec)

/**
 * Player - First-person character with physics and portal-compatible momentum
 */
export class Player {
  body: RAPIER.RigidBody;
  camera: THREE.PerspectiveCamera;

  private world: RAPIER.World;
  private controller: RAPIER.KinematicCharacterController;
  private input: InputManager;

  // ==========================================================================
  // VELOCITY STATE - All velocities are in units per SECOND
  // ==========================================================================
  
  // Core velocity (units/sec) - this is the source of truth for movement
  private horizontalVelocity = new THREE.Vector3(); // X/Z velocity
  private verticalVelocity = 0;                     // Y velocity (gravity, jumps)
  
  // Frame movement (computed each frame for collision detection)
  private frameMovement = new THREE.Vector3();
  
  // Swing velocity (separate system for grapple physics)
  private swingVelocity = new THREE.Vector3();      // units/sec during swing
  
  // State
  private isGrounded = true;
  private prevPosition = new THREE.Vector3();
  
  // Roll correction for portal exits (Portal-style "landing on your feet")
  private currentRoll = 0;
  
  // Double jump
  private hasDoubleJump = true;
  private wasSpaceDown = false;

  currentLevelId = 0;

  constructor(
    world: RAPIER.World,
    camera: THREE.PerspectiveCamera,
    input: InputManager,
    startPos: THREE.Vector3
  ) {
    this.world = world;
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
    // Skin width (0.08) keeps player this far from surfaces - must be > camera near clip (0.01)
    this.controller = world.createCharacterController(0.08);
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
   * Get current velocity in units/sec (for portal momentum transfer)
   */
  getVelocity(): THREE.Vector3 {
    return new THREE.Vector3(
      this.horizontalVelocity.x,
      this.verticalVelocity,
      this.horizontalVelocity.z
    );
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
   * Set velocity directly (units/sec)
   */
  setVelocity(velocity: THREE.Vector3): void {
    this.horizontalVelocity.set(velocity.x, 0, velocity.z);
    this.verticalVelocity = velocity.y;
  }

  /**
   * Apply rope constraint - proper pendulum physics
   * Constrains position to rope length, converts velocity to tangential
   * RESPECTS COLLISION - slides along surfaces instead of going through them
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
      // 1. POSITION CONSTRAINT: Move toward rope length, sliding along surfaces
      const targetPos = anchorPoint.clone().sub(ropeDir.clone().multiplyScalar(ropeLength));
      const bodyPos = this.body.translation();
      const correction = new THREE.Vector3(
        targetPos.x - bodyPos.x,
        (targetPos.y - PLAYER_HEIGHT / 2) - bodyPos.y,
        targetPos.z - bodyPos.z
      );
      
      if (correction.length() > 0.001) {
        // Use character controller which handles collision + sliding properly
        this.controller.computeColliderMovement(this.body.collider(0), {
          x: correction.x,
          y: correction.y,
          z: correction.z,
        });
        const corrected = this.controller.computedMovement();
        
        // Apply the collision-corrected movement
        this.body.setTranslation({
          x: bodyPos.x + corrected.x,
          y: bodyPos.y + corrected.y,
          z: bodyPos.z + corrected.z,
        }, true);
        this.updateCameraFromBody();
      }
      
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

    // Get input direction (normalized, in world space based on camera yaw)
    const inputDir = new THREE.Vector3();
    if (this.input.isKeyDown('KeyW')) inputDir.z -= 1;
    if (this.input.isKeyDown('KeyS')) inputDir.z += 1;
    if (this.input.isKeyDown('KeyA')) inputDir.x -= 1;
    if (this.input.isKeyDown('KeyD')) inputDir.x += 1;
    const hasInput = inputDir.lengthSq() > 0;
    if (hasInput) inputDir.normalize();
    inputDir.applyEuler(new THREE.Euler(0, this.input.rotation.x, 0));

    // =========================================================================
    // JUMPING
    // =========================================================================
    const isSpaceDown = this.input.isKeyDown('Space');
    const spaceJustPressed = isSpaceDown && !this.wasSpaceDown;
    
    if (spaceJustPressed) {
      if (this.isGrounded) {
        this.verticalVelocity = JUMP_FORCE;
        this.isGrounded = false;
      } else if (this.hasDoubleJump) {
        this.verticalVelocity = this.verticalVelocity > 0 
          ? this.verticalVelocity + JUMP_FORCE 
          : JUMP_FORCE;
        this.hasDoubleJump = false;
      }
    }
    this.wasSpaceDown = isSpaceDown;

    // =========================================================================
    // GRAVITY (always applies)
    // =========================================================================
    this.verticalVelocity -= GRAVITY * dt;

    // =========================================================================
    // HORIZONTAL MOVEMENT - Different rules for ground vs air
    // =========================================================================
    const currentSpeed = this.horizontalVelocity.length();
    const scaledDt = dt * timeScale; // For slowdown effect

    if (this.isGrounded) {
      // === GROUND MOVEMENT ===
      // Responsive: accelerate TOWARD target velocity (handles direction changes)
      // Speed builds from BASE to MAX over time while running
      
      if (hasInput) {
        // Calculate target speed: starts at BASE, builds to MAX while running
        const speedAlongInput = this.horizontalVelocity.dot(inputDir);
        const currentTargetSpeed = Math.max(GROUND_BASE_SPEED, 
          Math.min(GROUND_MAX_SPEED, speedAlongInput + GROUND_SPEED_BUILDUP * scaledDt));
        
        // Target velocity is input direction at target speed
        const targetVelocity = inputDir.clone().multiplyScalar(currentTargetSpeed);
        
        // Accelerate toward target velocity
        const toTarget = targetVelocity.clone().sub(this.horizontalVelocity);
        const distToTarget = toTarget.length();
        
        if (distToTarget > SPEED_MIN) {
          // Accelerate toward target, but don't overshoot
          const accelAmount = Math.min(GROUND_ACCEL * scaledDt, distToTarget);
          this.horizontalVelocity.add(toTarget.normalize().multiplyScalar(accelAmount));
        } else {
          this.horizontalVelocity.copy(targetVelocity);
        }
        
      } else {
        // No input: decelerate to stop
        if (currentSpeed > SPEED_MIN) {
          const decelAmount = GROUND_DECEL * scaledDt;
          const newSpeed = Math.max(0, currentSpeed - decelAmount);
          if (newSpeed < SPEED_MIN) {
            this.horizontalVelocity.set(0, 0, 0);
          } else {
            this.horizontalVelocity.multiplyScalar(newSpeed / currentSpeed);
          }
        }
      }
      
    } else {
      // === AIR MOVEMENT ===
      // Can steer to redirect momentum, but can't build speed beyond AIR_MAX_SPEED
      
      if (hasInput) {
        // Target: input direction at current speed (or AIR_MAX_SPEED if slower)
        const targetSpeed = Math.max(Math.min(currentSpeed, GROUND_MAX_SPEED), AIR_MAX_SPEED);
        const targetVelocity = inputDir.clone().multiplyScalar(
          Math.min(targetSpeed, Math.max(currentSpeed, AIR_MAX_SPEED))
        );
        
        // Steer toward target - this redirects momentum rather than just adding
        const toTarget = targetVelocity.clone().sub(this.horizontalVelocity);
        const distToTarget = toTarget.length();
        
        if (distToTarget > SPEED_MIN) {
          const steerAmount = Math.min(AIR_ACCEL * scaledDt, distToTarget);
          this.horizontalVelocity.add(toTarget.normalize().multiplyScalar(steerAmount));
        }
        
        // Don't let air input BUILD speed beyond AIR_MAX_SPEED
        // But preserve higher speeds from jumps/grapples
        const newSpeed = this.horizontalVelocity.length();
        if (newSpeed > currentSpeed && newSpeed > AIR_MAX_SPEED) {
          // We gained speed and are above air max - cap at the higher of current or air max
          this.horizontalVelocity.multiplyScalar(Math.max(currentSpeed, AIR_MAX_SPEED) / newSpeed);
        }
      } else {
        // No input: slow friction decay
        if (currentSpeed > SPEED_MIN) {
          const newSpeed = Math.max(0, currentSpeed - AIR_FRICTION * scaledDt);
          if (newSpeed < SPEED_MIN) {
            this.horizontalVelocity.set(0, 0, 0);
          } else {
            this.horizontalVelocity.multiplyScalar(newSpeed / currentSpeed);
          }
        }
      }
    }
    
    // Clean up tiny velocities
    if (this.horizontalVelocity.length() < SPEED_MIN) {
      this.horizontalVelocity.set(0, 0, 0);
    }

    // =========================================================================
    // COLLISION DETECTION AND RESPONSE
    // =========================================================================
    
    // Convert velocity (units/sec) to frame movement (units/frame)
    this.frameMovement.set(
      this.horizontalVelocity.x * scaledDt,
      this.verticalVelocity * scaledDt,
      this.horizontalVelocity.z * scaledDt
    );

    // Use character controller for collision
    this.controller.computeColliderMovement(this.body.collider(0), {
      x: this.frameMovement.x,
      y: this.frameMovement.y,
      z: this.frameMovement.z,
    });
    const corrected = this.controller.computedMovement();

    // CRITICAL: Sync velocity to actual movement achieved
    // This ensures hitting walls properly affects velocity
    if (scaledDt > 0.0001) {
      // Calculate what velocity would produce this movement
      const achievedHorizSpeed = Math.sqrt(corrected.x ** 2 + corrected.z ** 2) / scaledDt;
      const requestedHorizSpeed = this.horizontalVelocity.length();
      
      // If we achieved significantly less than requested, reduce velocity
      if (requestedHorizSpeed > SPEED_MIN && achievedHorizSpeed < requestedHorizSpeed * 0.9) {
        // Scale velocity to match what we actually achieved
        const ratio = achievedHorizSpeed / requestedHorizSpeed;
        this.horizontalVelocity.multiplyScalar(ratio);
      }
    }

    // Check if grounded
    if (this.controller.computedGrounded()) {
      this.isGrounded = true;
      if (this.verticalVelocity < 0) this.verticalVelocity = 0;
      this.hasDoubleJump = true;
    }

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
   * Update while swinging on grapple - uses shape casting for collision
   * with pendulum physics applied via rope constraint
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
    
    // Compute proposed movement from swing velocity
    const proposedMove = this.swingVelocity.clone().multiplyScalar(dt);
    
    // Use shape casting for collision detection (no walking-specific behaviors)
    const bodyPos = this.body.translation();
    const collider = this.body.collider(0);
    const shape = collider.shape;
    const shapeRot = collider.rotation();
    
    let actualMove = new THREE.Vector3();
    
    // Collision detection and response with sliding
    const maxIterations = 3; // Handle corner cases with multiple surfaces
    let remainingMove = proposedMove.clone();
    actualMove.set(0, 0, 0);
    
    for (let i = 0; i < maxIterations && remainingMove.length() > 0.0001; i++) {
      const shapeVel = { x: remainingMove.x, y: remainingMove.y, z: remainingMove.z };
      const currentPos = {
        x: bodyPos.x + actualMove.x,
        y: bodyPos.y + actualMove.y,
        z: bodyPos.z + actualMove.z
      };
      
      // Cast the player's shape along the remaining movement direction
      const hit = this.world.castShape(
        currentPos,
        shapeRot,
        shapeVel,
        shape,
        0.0,   // targetDistance: hit when shapes touch
        1.0,   // maxToi: cast exactly the length of our velocity
        false, // Don't stop at penetration - may already be touching surfaces
        undefined, // filterFlags
        undefined, // filterGroups  
        collider,  // filterExcludeCollider: exclude self
        undefined  // filterExcludeRigidBody
      );
      
      if (hit && hit.time_of_impact < 0.999) {
        // Hit something - move up to just before collision
        const safeT = Math.max(0, hit.time_of_impact - 0.01);
        const moveBeforeHit = remainingMove.clone().multiplyScalar(safeT);
        actualMove.add(moveBeforeHit);
        
        // Get collision normal (normal2 points from obstacle toward player)
        // We want the surface normal pointing away from obstacle, so use normal2
        const normal = new THREE.Vector3(hit.normal2.x, hit.normal2.y, hit.normal2.z).normalize();
        
        // Remove velocity component going into the surface
        // velAlongNormal > 0 means velocity points same direction as normal (away from surface) - OK
        // velAlongNormal < 0 means velocity points into the surface - need to remove
        const velAlongNormal = this.swingVelocity.dot(normal);
        if (velAlongNormal < 0) {
          // Remove the component going into the surface
          this.swingVelocity.sub(normal.clone().multiplyScalar(velAlongNormal));
        }
        
        // Calculate remaining movement after removing the component into the surface
        const moveAfterHit = remainingMove.clone().multiplyScalar(1.0 - safeT);
        const moveAlongNormal = normal.clone().multiplyScalar(moveAfterHit.dot(normal));
        remainingMove = moveAfterHit.sub(moveAlongNormal); // Slide along surface
      } else {
        // No collision - use all remaining movement
        actualMove.add(remainingMove);
        break;
      }
    }
    
    // Apply movement
    this.body.setTranslation({
      x: bodyPos.x + actualMove.x,
      y: bodyPos.y + actualMove.y,
      z: bodyPos.z + actualMove.z,
    }, true);
    
    this.updateCameraFromBody();
    
    // Not grounded while swinging
    this.isGrounded = false;
  }
  
  /**
   * Start swinging - capture current velocity into swing system
   * Both systems now use units/sec, so this is a direct transfer
   */
  startSwinging(): void {
    this.swingVelocity.set(
      this.horizontalVelocity.x,
      this.verticalVelocity,
      this.horizontalVelocity.z
    );
  }
  
  /**
   * Stop swinging - transfer swing velocity back to normal movement
   * Both systems use units/sec, so this is a direct transfer
   */
  stopSwinging(): void {
    this.horizontalVelocity.set(this.swingVelocity.x, 0, this.swingVelocity.z);
    this.verticalVelocity = this.swingVelocity.y;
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
   * Teleport player through a portal with full velocity preservation
   * newVelocity should be in units/sec
   */
  teleportThroughPortal(
    newPos: THREE.Vector3,
    newQuat: THREE.Quaternion,
    newVelocity: THREE.Vector3
  ): void {
    const bodyPos = { x: newPos.x, y: newPos.y - PLAYER_HEIGHT / 2, z: newPos.z };
    
    // For kinematic position-based bodies, use setNextKinematicTranslation
    // This properly prepares the body for the next physics step
    this.body.setNextKinematicTranslation(bodyPos);
    
    // Also set the actual translation to match (for immediate camera update)
    this.body.setTranslation(bodyPos, true);

    // Extract yaw, pitch, and roll from quaternion
    const euler = new THREE.Euler().setFromQuaternion(newQuat, 'YXZ');
    this.input.setRotation(euler.y, euler.x);
    this.currentRoll = euler.z; // Will smoothly decay to 0

    // Transfer velocity (already in units/sec)
    this.horizontalVelocity.set(newVelocity.x, 0, newVelocity.z);
    this.verticalVelocity = newVelocity.y;

    // Update camera immediately
    this.updateCameraFromBody();
    
    // Update previous position to new location to prevent double-crossing detection
    this.prevPosition.copy(this.camera.position);
  }

  /**
   * Simple teleport (legacy, without velocity)
   */
  teleport(newPos: THREE.Vector3, newQuat: THREE.Quaternion): void {
    this.teleportThroughPortal(newPos, newQuat, new THREE.Vector3());
  }

  /**
   * Respawn teleport - used when player falls into death plane
   * Sets position and facing direction, zeroes velocity
   */
  respawnAt(position: { x: number; y: number; z: number }, yaw: number): void {
    const bodyPos = { 
      x: position.x, 
      y: position.y - PLAYER_HEIGHT / 2, 
      z: position.z 
    };
    
    // Set body position
    this.body.setNextKinematicTranslation(bodyPos);
    this.body.setTranslation(bodyPos, true);

    // Set facing direction (yaw only, no pitch)
    this.input.setRotation(yaw, 0);
    this.currentRoll = 0;

    // Zero out all velocity
    this.horizontalVelocity.set(0, 0, 0);
    this.verticalVelocity = 0;
    this.swingVelocity.set(0, 0, 0);

    // Reset grounded state
    this.isGrounded = false;

    // Update camera immediately
    this.updateCameraFromBody();
    
    // Update previous position to prevent portal crossing detection
    this.prevPosition.copy(this.camera.position);
  }
}
