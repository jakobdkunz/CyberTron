import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { InputManager } from '../core/InputManager';
import { PLAYER_HEIGHT, PLAYER_RADIUS, JUMP_FORCE, GRAVITY } from '../types';

// =============================================================================
// PHYSICS CONSTANTS - All velocities are in units per SECOND for consistency
// =============================================================================

// Roll correction speed (higher = faster correction)
const ROLL_CORRECTION_SPEED = 8;

// Ground movement - instant base speed, cube root buildup to max
const GROUND_BASE_SPEED = 12.0;       // Speed reached almost instantly (units/sec)
const GROUND_MAX_SPEED = 30.0;        // Ultimate max speed with sustained running (units/sec)
const GROUND_INSTANT_ACCEL = 200.0;   // Very fast acceleration to reach base speed (units/sec²)
const GROUND_TURNAROUND_ACCEL = 55.0; // Acceleration when fighting backward momentum (units/sec²)
const GROUND_BUILDUP_ACCEL = 20.0;    // Base acceleration for cube root buildup above base (units/sec²)
const GROUND_STEERING_ACCEL = 80.0;   // Responsive direction changes while running (units/sec²)
const GROUND_DECEL = 60.0;            // How fast we stop when no input (units/sec²)

// Air movement - preserve momentum, moderate steering
const AIR_MAX_SPEED = 12.0;         // Max speed achievable from air input (units/sec)
const AIR_ACCEL = 25.0;             // Air steering acceleration (units/sec²)
const AIR_FRICTION = 0.5;           // Air friction (units/sec² equivalent)

// Minimum speed threshold
const SPEED_MIN = 0.1;              // Below this, velocity is zeroed (units/sec)
const FREE_FLY_SPEED = 24.0;        // No-clip movement speed (units/sec)
const LANDING_JUMP_GRACE_SECONDS = 0.14;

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
  private movementSpeedCap: number | null = null;
  private jumpLaunchAssistSpeed: number | null = null;
  private rhythmAirStepAvailable = false;
  
  // Frame movement (computed each frame for collision detection)
  private frameMovement = new THREE.Vector3();
  // Free-fly movement scratch vectors
  private freeFlyMove = new THREE.Vector3();
  private freeFlyForward = new THREE.Vector3();
  private freeFlyRight = new THREE.Vector3();
  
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
  private bufferedLandingJumpSeconds = 0;

  // Portal centering mode - when true, rope constraint uses direct positioning
  private isPortalCentering = false;
  
  /** Check if currently being magnetically guided through a portal */
  get portalCentering(): boolean {
    return this.isPortalCentering;
  }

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
   * Get current swing velocity (used during grappling)
   */
  getSwingVelocity(): THREE.Vector3 {
    return this.swingVelocity.clone();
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

  setMovementSpeedCap(maxSpeed: number | null): void {
    this.movementSpeedCap = maxSpeed === null ? null : Math.max(GROUND_BASE_SPEED, maxSpeed);
  }

  setJumpLaunchAssistSpeed(minSpeed: number | null): void {
    this.jumpLaunchAssistSpeed = minSpeed === null ? null : Math.max(0, minSpeed);
  }

  setRhythmAirStepAvailable(available: boolean): void {
    this.rhythmAirStepAvailable = available;
  }

  private applyJumpLaunchAssist(inputDirection: THREE.Vector3, hasInput: boolean): void {
    const minimumSpeed = this.jumpLaunchAssistSpeed;
    if (minimumSpeed === null || !hasInput) return;

    const currentSpeed = this.horizontalVelocity.length();
    if (currentSpeed >= minimumSpeed) return;

    // Restore the total launch speed assumed by the rhythm course. Preserve
    // the heading of near-full-speed movement so legitimate turns do not snap;
    // blend increasingly toward held input as momentum is lost, reaching the
    // input direction exactly from a complete stop.
    const assistedSpeed = this.movementSpeedCap === null
      ? minimumSpeed
      : Math.min(minimumSpeed, this.movementSpeedCap);
    if (currentSpeed <= 0.001) {
      this.horizontalVelocity.copy(inputDirection).multiplyScalar(assistedSpeed);
      return;
    }

    const recoveryWeight = THREE.MathUtils.clamp(
      1 - currentSpeed / minimumSpeed,
      0,
      1,
    );
    const assistedDirection = this.horizontalVelocity.clone()
      .multiplyScalar(1 / currentSpeed)
      .lerp(inputDirection, recoveryWeight)
      .normalize();
    this.horizontalVelocity.copy(assistedDirection).multiplyScalar(assistedSpeed);
  }

  /**
   * Rhythm platforms are one-way: ignore them while rising or while the
   * player's feet are still below their top face, then land normally.
   */
  private readonly shouldCollideWith = (collider: RAPIER.Collider): boolean => {
    const userData = collider.parent()?.userData as { oneWayPlatformTopY?: unknown } | undefined;
    const topY = userData?.oneWayPlatformTopY;
    if (typeof topY !== 'number') return true;
    if (this.verticalVelocity > 0) return false;

    const playerFeetY = this.body.translation().y - PLAYER_HEIGHT / 2;
    return playerFeetY >= topY - 0.2;
  };

  private willLandWithinJumpGrace(): boolean {
    if (this.verticalVelocity >= 0) return false;
    const collider = this.body.collider(0);
    const fallDistance = Math.max(
      0.12,
      -this.verticalVelocity * LANDING_JUMP_GRACE_SECONDS
        + 0.5 * GRAVITY * LANDING_JUMP_GRACE_SECONDS ** 2,
    );
    const hit = this.world.castShape(
      this.body.translation(),
      collider.rotation(),
      {
        x: this.horizontalVelocity.x * LANDING_JUMP_GRACE_SECONDS,
        y: -fallDistance,
        z: this.horizontalVelocity.z * LANDING_JUMP_GRACE_SECONDS,
      },
      collider.shape,
      0,
      1,
      false,
      undefined,
      undefined,
      collider,
      undefined,
      this.shouldCollideWith,
    );
    return hit !== null && hit.time_of_impact <= 1;
  }

  private performDoubleJump(): void {
    this.verticalVelocity = this.verticalVelocity > 0
      ? this.verticalVelocity + JUMP_FORCE
      : JUMP_FORCE;
    this.hasDoubleJump = false;
  }

  /**
   * Apply rope constraint - proper pendulum physics
   * Constrains position to rope length, converts velocity to tangential
   * RESPECTS COLLISION - slides along surfaces instead of going through them
   */
  applyRopeConstraint(
    anchorPoint: THREE.Vector3,
    ropeLength: number,
    _dt: number,
  ): void {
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
        }, undefined, undefined, this.shouldCollideWith);
        const corrected = this.controller.computedMovement();
        
        // Apply the collision-corrected movement
        this.body.setTranslation({
          x: bodyPos.x + corrected.x,
          y: bodyPos.y + corrected.y,
          z: bodyPos.z + corrected.z,
        }, true);
        this.updateCameraFromBody();

        // Intentionally do not inject velocity from positional rope correction.
        // Converting correction displacement directly into velocity double-counts
        // energy and causes snap-to-taut momentum exploits.

        // If the rope constraint was blocked by a surface (ceiling/wall), cancel velocity in that direction
        // This prevents getting stuck pushing against surfaces
        const correctedLen = Math.sqrt(corrected.x ** 2 + corrected.y ** 2 + corrected.z ** 2);
        const requestedLen = correction.length();
        
        if (correctedLen < requestedLen * 0.9) {
          // Movement was blocked - figure out which component was blocked
          // and cancel swingVelocity in that direction
          
          // If vertical movement was significantly reduced, cancel vertical velocity
          if (correction.y > 0.001 && corrected.y < correction.y * 0.5) {
            // Trying to move up but was blocked (ceiling) - cancel upward velocity
            if (this.swingVelocity.y > 0) {
              this.swingVelocity.y = 0;
            }
          }
          if (correction.y < -0.001 && corrected.y > correction.y * 0.5) {
            // Trying to move down but was blocked (floor) - cancel downward velocity
            if (this.swingVelocity.y < 0) {
              this.swingVelocity.y = 0;
            }
          }
          
          // Handle horizontal blocking too
          const horizCorrectionLen = Math.sqrt(correction.x ** 2 + correction.z ** 2);
          const horizCorrectedLen = Math.sqrt(corrected.x ** 2 + corrected.z ** 2);
          if (horizCorrectionLen > 0.001 && horizCorrectedLen < horizCorrectionLen * 0.5) {
            // Horizontal movement was blocked - scale down horizontal swing velocity
            const horizSwingSpeed = Math.sqrt(this.swingVelocity.x ** 2 + this.swingVelocity.z ** 2);
            if (horizSwingSpeed > 0.1) {
              const ratio = horizCorrectedLen / horizCorrectionLen;
              this.swingVelocity.x *= ratio;
              this.swingVelocity.z *= ratio;
            }
          }
        }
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
    let landingJumpBufferExpired = false;

    if (this.bufferedLandingJumpSeconds > 0) {
      this.bufferedLandingJumpSeconds = Math.max(0, this.bufferedLandingJumpSeconds - dt);
      landingJumpBufferExpired = this.bufferedLandingJumpSeconds === 0;
    }
    
    if (spaceJustPressed) {
      if (this.isGrounded) {
        this.applyJumpLaunchAssist(inputDir, hasInput);
        this.verticalVelocity = JUMP_FORCE;
        this.isGrounded = false;
        this.bufferedLandingJumpSeconds = 0;
      } else if (this.rhythmAirStepAvailable) {
        // Dense vocal-chart semisolids are timing targets while the player is
        // still rising. An on-time press near one starts a fresh regular jump
        // and preserves the ordinary mid-air jump for recovery.
        this.applyJumpLaunchAssist(inputDir, hasInput);
        this.verticalVelocity = JUMP_FORCE;
        this.hasDoubleJump = true;
        this.bufferedLandingJumpSeconds = 0;
      } else if (this.willLandWithinJumpGrace()) {
        this.bufferedLandingJumpSeconds = LANDING_JUMP_GRACE_SECONDS;
      } else if (this.hasDoubleJump) {
        this.performDoubleJump();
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
      // Almost instant acceleration to base speed (12), then cube root buildup to max (30)
      // Steering (direction changes) stays responsive at all speeds
      // Turning around still requires fighting through backward momentum
      
      if (hasInput) {
        // Speed component in the direction we want to go
        const speedAlongInput = this.horizontalVelocity.dot(inputDir);
        
        // Check if we should preserve momentum (above max with agreeing input)
        const preserveMomentum = currentSpeed > GROUND_MAX_SPEED && speedAlongInput > 0;
        
        // Determine acceleration for SPEED BUILDUP based on current momentum state
        let speedAccel: number;
        
        if (speedAlongInput < -1.0) {
          // Moving opposite to input direction - fighting backward momentum
          // Use moderate acceleration so turning around feels natural
          speedAccel = GROUND_TURNAROUND_ACCEL;
        } else if (speedAlongInput < GROUND_BASE_SPEED * 0.95) {
          // Below base speed - accelerate almost instantly to reach 12
          speedAccel = GROUND_INSTANT_ACCEL;
        } else if (speedAlongInput < GROUND_MAX_SPEED) {
          // Between base and max - use cube root curve for buildup
          // Acceleration proportional to (max - current)^(2/3) gives cube root shape:
          // Fast initial buildup that gradually slows as we approach max
          const remainingToMax = GROUND_MAX_SPEED - speedAlongInput;
          const maxAboveBase = GROUND_MAX_SPEED - GROUND_BASE_SPEED;
          
          // Cube root factor with minimum to ensure we can reach max
          const normalizedRemaining = remainingToMax / maxAboveBase;
          const cubeRootFactor = Math.max(0.1, Math.pow(normalizedRemaining, 2/3));
          speedAccel = GROUND_BUILDUP_ACCEL * cubeRootFactor;
        } else {
          // At or above max - no speed buildup needed
          speedAccel = 0;
        }
        
        // Calculate target speed
        let targetSpeed: number;
        if (preserveMomentum) {
          // Above max with agreeing input - preserve current speed exactly
          targetSpeed = currentSpeed;
        } else if (currentSpeed <= GROUND_MAX_SPEED) {
          // Normal case - build up toward max
          targetSpeed = Math.min(GROUND_MAX_SPEED, 
            Math.max(GROUND_BASE_SPEED, speedAlongInput + speedAccel * scaledDt));
        } else {
          // Above max but input doesn't agree (turning) - allow physics to work normally
          targetSpeed = Math.max(GROUND_BASE_SPEED, speedAlongInput + speedAccel * scaledDt);
        }
        
        // Target velocity is input direction at target speed
        const targetVelocity = inputDir.clone().multiplyScalar(targetSpeed);
        
        // Separate STEERING (direction) from SPEED BUILDUP
        const toTarget = targetVelocity.clone().sub(this.horizontalVelocity);
        
        if (this.horizontalVelocity.lengthSq() > SPEED_MIN * SPEED_MIN) {
          // Have velocity - decompose into parallel (speed) and perpendicular (steering) components
          const currentDir = this.horizontalVelocity.clone().normalize();
          
          // Parallel component = speed change (uses cube root buildup)
          const parallelMag = toTarget.dot(currentDir);
          
          // Perpendicular component = steering (always responsive)
          const perpComponent = toTarget.clone().sub(currentDir.clone().multiplyScalar(parallelMag));
          
          // Build final acceleration vector
          const accelVector = new THREE.Vector3();
          
          // Parallel (speed) changes
          if (Math.abs(parallelMag) > SPEED_MIN) {
            if (preserveMomentum) {
              // Above max with agreeing input - only allow speed INCREASES, never decreases
              if (parallelMag > 0) {
                const parallelAccelAmount = Math.min(speedAccel * scaledDt, parallelMag);
                accelVector.add(currentDir.clone().multiplyScalar(parallelAccelAmount));
              }
              // Skip if parallelMag < 0 (would slow down)
            } else {
              // Normal case - apply speed changes
              const parallelAccelAmount = Math.min(
                speedAccel > 0 ? speedAccel * scaledDt : GROUND_STEERING_ACCEL * scaledDt,
                Math.abs(parallelMag)
              );
              accelVector.add(currentDir.clone().multiplyScalar(parallelAccelAmount * Math.sign(parallelMag)));
            }
          }
          
          // Perpendicular (steering) - always responsive
          if (perpComponent.length() > SPEED_MIN) {
            const perpAccelAmount = Math.min(GROUND_STEERING_ACCEL * scaledDt, perpComponent.length());
            accelVector.add(perpComponent.normalize().multiplyScalar(perpAccelAmount));
          }
          
          this.horizontalVelocity.add(accelVector);
          
          // When preserving momentum, ensure we don't lose speed from steering
          if (preserveMomentum) {
            const newSpeed = this.horizontalVelocity.length();
            if (newSpeed < currentSpeed && newSpeed > SPEED_MIN) {
              // Steering reduced our speed - restore it
              this.horizontalVelocity.multiplyScalar(currentSpeed / newSpeed);
            }
          }
        } else {
          // No/little velocity - just accelerate toward target
          const distToTarget = toTarget.length();
          if (distToTarget > SPEED_MIN) {
            const accelAmount = Math.min(speedAccel > 0 ? speedAccel * scaledDt : GROUND_INSTANT_ACCEL * scaledDt, distToTarget);
            this.horizontalVelocity.add(toTarget.normalize().multiplyScalar(accelAmount));
          } else {
            this.horizontalVelocity.copy(targetVelocity);
          }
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
        // Target: input direction at current speed (preserve momentum, minimum AIR_MAX_SPEED)
        const targetSpeed = Math.max(currentSpeed, AIR_MAX_SPEED);
        const targetVelocity = inputDir.clone().multiplyScalar(targetSpeed);
        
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
    
    if (this.movementSpeedCap !== null) {
      const speed = this.horizontalVelocity.length();
      if (speed > this.movementSpeedCap) {
        this.horizontalVelocity.multiplyScalar(this.movementSpeedCap / speed);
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
    }, undefined, undefined, this.shouldCollideWith);
    const corrected = this.controller.computedMovement();

    // CRITICAL: Sync velocity to actual movement achieved
    // This ensures hitting walls/ceilings properly affects velocity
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
      
      // Handle ceiling collision - if moving upward but achieved less vertical movement
      if (this.verticalVelocity > SPEED_MIN) {
        const requestedVerticalMove = this.verticalVelocity * scaledDt;
        // If we achieved significantly less upward movement than requested, we hit a ceiling
        if (corrected.y < requestedVerticalMove * 0.9) {
          // Cancel upward velocity (hit ceiling)
          this.verticalVelocity = 0;
        }
      }
    }

    // Check if grounded
    const landedThisFrame = this.controller.computedGrounded();
    if (landedThisFrame) {
      this.isGrounded = true;
      if (this.verticalVelocity < 0) this.verticalVelocity = 0;
      this.hasDoubleJump = true;
      if (this.bufferedLandingJumpSeconds > 0 || landingJumpBufferExpired) {
        // Land and immediately launch on the queued beat input. This is a
        // regular jump, so the mid-air jump remains available.
        this.applyJumpLaunchAssist(inputDir, hasInput);
        this.verticalVelocity = JUMP_FORCE;
        this.isGrounded = false;
        this.bufferedLandingJumpSeconds = 0;
      }
    }
    if (landingJumpBufferExpired && !landedThisFrame && this.hasDoubleJump) {
      // The predicted landing did not happen. Fall back to the double jump
      // instead of silently dropping the input.
      this.performDoubleJump();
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
   * No-clip free-fly mode. Ignores character collision and gravity.
   * Controls: WASD move relative to view, E up, Q down.
   */
  updateFreeFly(dt: number, timeScale: number = 1.0): void {
    // Store previous position for portal crossing detection
    this.prevPosition.copy(this.camera.position);

    // Keep camera orientation in sync with current mouse input before movement.
    this.updateCameraFromBody();

    // Smoothly correct roll toward 0 (Portal-style "landing on feet")
    if (Math.abs(this.currentRoll) > 0.001) {
      const correction = ROLL_CORRECTION_SPEED * dt;
      if (Math.abs(this.currentRoll) < correction) {
        this.currentRoll = 0;
      } else {
        this.currentRoll -= Math.sign(this.currentRoll) * correction;
      }
    }

    // Build movement basis from current view direction.
    this.freeFlyForward.set(0, 0, -1).applyQuaternion(this.camera.quaternion);
    this.freeFlyRight.set(1, 0, 0).applyQuaternion(this.camera.quaternion);
    this.freeFlyMove.set(0, 0, 0);

    if (this.input.isKeyDown('KeyW')) this.freeFlyMove.add(this.freeFlyForward);
    if (this.input.isKeyDown('KeyS')) this.freeFlyMove.sub(this.freeFlyForward);
    if (this.input.isKeyDown('KeyD')) this.freeFlyMove.add(this.freeFlyRight);
    if (this.input.isKeyDown('KeyA')) this.freeFlyMove.sub(this.freeFlyRight);
    if (this.input.isKeyDown('KeyE')) this.freeFlyMove.y += 1;
    if (this.input.isKeyDown('KeyQ')) this.freeFlyMove.y -= 1;

    if (this.freeFlyMove.lengthSq() > 0) {
      this.freeFlyMove
        .normalize()
        .multiplyScalar(FREE_FLY_SPEED * dt * timeScale);
    }

    const newCamPos = this.camera.position.clone().add(this.freeFlyMove);
    const bodyPos = {
      x: newCamPos.x,
      y: newCamPos.y - PLAYER_HEIGHT / 2,
      z: newCamPos.z,
    };

    // Keep physics body synced to camera while bypassing collision response.
    this.body.setNextKinematicTranslation(bodyPos);
    this.body.setTranslation(bodyPos, true);

    // Keep physics velocities inert while free-flying.
    this.horizontalVelocity.set(0, 0, 0);
    this.verticalVelocity = 0;
    this.swingVelocity.set(0, 0, 0);
    this.isGrounded = false;

    this.updateCameraFromBody();
  }

  /**
   * Update while swinging on grapple - uses shape casting for collision
   * with pendulum physics applied via rope constraint
   * Note: ropeLength and anchorPoint are passed so we can check if rope is slack
   * 
   * @param centeringAssist Optional centering force and gravity disable for portal traversal
   */
  updateSwinging(
    dt: number, 
    anchorPoint: THREE.Vector3 | null, 
    ropeLength: number,
    centeringAssist?: { 
      force: THREE.Vector3; 
      disableGravity: boolean;
      centeringForce?: THREE.Vector3;
      portalNormal?: THREE.Vector3;
      distanceToPortal?: number;
    } | null
  ): void {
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
    
    const currentPos = this.camera.position;
    const bodyPos = this.body.translation();
    
    // Portal centering: apply magnetic centering force but keep normal physics
    // This feels like rope physics with magnets on the portal edge pushing toward center
    const hasCenteringForce = centeringAssist && 'centeringForce' in centeringAssist;
    let liftingTowardPortal = false;
    
    if (hasCenteringForce) {
      this.isPortalCentering = true;
      
      // Get distance to portal plane - magnetic effects are stronger when close
      const distToPortal = (centeringAssist as { distanceToPortal: number }).distanceToPortal;
      const nearPortalThreshold = 6.0; // Magnetic effect starts from further away
      const proximityFactor = Math.max(0, 1.0 - distToPortal / nearPortalThreshold);
      
      // Apply the centering force (pushes toward portal center when near edges)
      const centerForce = (centeringAssist as { centeringForce: THREE.Vector3 }).centeringForce;
      this.swingVelocity.add(centerForce.clone().multiplyScalar(dt));
      
      // When grappling through a portal, help lift the player to clear the portal edge
      if (anchorPoint) {
        const toAnchor = anchorPoint.clone().sub(currentPos);
        const distToAnchor = toAnchor.length();
        const upwardComponent = toAnchor.y;
        
        // Get portal normal to understand portal orientation
        const portalNormal = (centeringAssist as { portalNormal?: THREE.Vector3 }).portalNormal;
        const isVerticalPortal = portalNormal && Math.abs(portalNormal.y) < 0.5; // Wall portal
        
        // Apply lift if:
        // 1. Anchor is above us (upwardComponent > 0.1), OR
        // 2. It's a vertical (wall) portal and we might need to clear the bottom edge
        const needsLift = upwardComponent > 0.1 || (isVerticalPortal && upwardComponent > -0.5);
        
        if (needsLift) {
          liftingTowardPortal = true;
          
          // Cancel any downward velocity - the rope catches you and starts pulling up
          if (this.swingVelocity.y < 0) {
            this.swingVelocity.y = 0;
          }
          
          // Lift strength: helps clear portal edge
          // For vertical portals, always provide some lift to clear bottom of portal frame
          const upwardRatio = Math.max(0, Math.min(1.0, upwardComponent / Math.max(distToAnchor, 0.1)));
          const baseLift = isVerticalPortal ? 25.0 : 28.0 * Math.max(0.3, upwardRatio);
          const angleLift = 15.0 * upwardRatio;
          const magneticLift = 25.0 * proximityFactor;
          
          this.swingVelocity.y += (baseLift + angleLift + magneticLift) * dt;
        }
      }
    } else {
      this.isPortalCentering = false;
    }
    
    // Standard pendulum physics
    const distanceToAnchor = anchorPoint ? currentPos.distanceTo(anchorPoint) : 0;
    const ropeIsSlack = !anchorPoint || distanceToAnchor < ropeLength * 0.98;
    
    // Apply gravity to swing velocity
    this.swingVelocity.y -= GRAVITY * dt;
    
    // Input influence - allows player to pump the swing and control direction
    const inputInfluence = ropeIsSlack ? 15.0 : 12.0;
    this.swingVelocity.x += inputMove.x * inputInfluence * dt;
    this.swingVelocity.z += inputMove.z * inputInfluence * dt;
    
    // Compute proposed movement from swing velocity
    const proposedMove = this.swingVelocity.clone().multiplyScalar(dt);
    
    // Use shape casting for collision detection
    const collider = this.body.collider(0);
    const shape = collider.shape;
    const shapeRot = collider.rotation();
    
    let actualMove = new THREE.Vector3();
    
    // When lifting toward portal, handle vertical and horizontal separately
    // This allows lifting off ground while still checking wall collisions
    if (liftingTowardPortal && proposedMove.y > 0) {
      // Vertical: apply directly (ignore ground collision to allow lift-off)
      actualMove.y = proposedMove.y;
      
      // Horizontal: still check for wall collisions
      const horizMove = new THREE.Vector3(proposedMove.x, 0, proposedMove.z);
      if (horizMove.length() > 0.001) {
        const hit = this.world.castShape(
          bodyPos,
          shapeRot,
          { x: horizMove.x, y: 0, z: horizMove.z },
          shape,
          0.0, 1.0, false,
          undefined, undefined, collider, undefined, this.shouldCollideWith
        );
        
        if (hit && hit.time_of_impact < 0.95) {
          const safeT = Math.max(0, hit.time_of_impact - 0.02);
          actualMove.x = horizMove.x * safeT;
          actualMove.z = horizMove.z * safeT;
        } else {
          actualMove.x = horizMove.x;
          actualMove.z = horizMove.z;
        }
      }
    } else {
      // Normal collision detection with sliding
      const maxIterations = 3;
      let remainingMove = proposedMove.clone();
      actualMove.set(0, 0, 0);
      
      for (let i = 0; i < maxIterations && remainingMove.length() > 0.0001; i++) {
        const shapeVel = { x: remainingMove.x, y: remainingMove.y, z: remainingMove.z };
        const castPos = {
          x: bodyPos.x + actualMove.x,
          y: bodyPos.y + actualMove.y,
          z: bodyPos.z + actualMove.z
        };
        
        const hit = this.world.castShape(
          castPos,
          shapeRot,
          shapeVel,
          shape,
          0.0, 1.0, false,
          undefined, undefined, collider, undefined, this.shouldCollideWith
        );
        
        if (hit && hit.time_of_impact < 0.999) {
          const safeT = Math.max(0, hit.time_of_impact - 0.01);
          const moveBeforeHit = remainingMove.clone().multiplyScalar(safeT);
          actualMove.add(moveBeforeHit);
          
          const normal = new THREE.Vector3(hit.normal2.x, hit.normal2.y, hit.normal2.z).normalize();
          
          const velAlongNormal = this.swingVelocity.dot(normal);
          if (velAlongNormal < 0) {
            this.swingVelocity.sub(normal.clone().multiplyScalar(velAlongNormal));
          }
          
          const moveAfterHit = remainingMove.clone().multiplyScalar(1.0 - safeT);
          const moveAlongNormal = normal.clone().multiplyScalar(moveAfterHit.dot(normal));
          remainingMove = moveAfterHit.sub(moveAlongNormal);
        } else {
          actualMove.add(remainingMove);
          break;
        }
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
    this.isPortalCentering = false;
  }

  /**
   * Refresh camera transform from current body/input state.
   * Useful when rendering faster than simulation ticks.
   */
  refreshCameraTransform(): void {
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
    // Keep swing system in sync so grapple-through-portal preserves momentum correctly.
    this.swingVelocity.copy(newVelocity);
    this.isGrounded = false; // Re-evaluate grounded state after teleport at destination
    this.bufferedLandingJumpSeconds = 0;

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
    this.bufferedLandingJumpSeconds = 0;

    // Update camera immediately
    this.updateCameraFromBody();
    
    // Update previous position to prevent portal crossing detection
    this.prevPosition.copy(this.camera.position);
  }

  /**
   * Shift player runtime state by a world offset for floating-origin rebasing.
   */
  applyWorldOffset(offset: THREE.Vector3): void {
    const pos = this.body.translation();
    const shifted = {
      x: pos.x + offset.x,
      y: pos.y + offset.y,
      z: pos.z + offset.z,
    };

    this.body.setNextKinematicTranslation(shifted);
    this.body.setTranslation(shifted, true);
    this.camera.position.add(offset);
    this.prevPosition.add(offset);
  }
}
