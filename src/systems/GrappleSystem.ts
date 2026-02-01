import * as THREE from 'three';
import { Portal } from '../entities/Portal';

const GRAPPLE_BASE_DISTANCE = 25;   // Shorter default range
const GRAPPLE_REEL_SPEED = 0.3;     // How fast rope shortens per frame
const GRAPPLE_STOP_DISTANCE = 3.0;  // Stop reeling when this close (prevents pulling into walls)
const GRAPPLE_MAX_PORTALS = 3; // Max portals to traverse in one grapple

// Hand offset from camera (right hand holding grapple gun)
const HAND_OFFSET = new THREE.Vector3(0.3, -0.4, -0.5); // Right, down, forward

interface GrappleSegment {
  start: THREE.Vector3;
  end: THREE.Vector3;
  portal?: Portal; // Portal traversed to reach next segment (if any)
}

interface GrappleTarget {
  segments: GrappleSegment[];
  hitPoint: THREE.Vector3; // Final hit point in world space
  hitNormal: THREE.Vector3;
  totalDistance: number;
}

/**
 * GrappleSystem - Handles grappling hook mechanics that work through portals
 */
export class GrappleSystem {
  private scene: THREE.Scene;
  private isGrappling = false;
  private target: GrappleTarget | null = null;
  private ropeLength = 0;  // Current rope length (shortens as you reel)
  
  // Visual elements
  private ropeLine: THREE.Line | null = null;
  private hookMesh: THREE.Mesh | null = null;
  
  // Raycaster for finding targets
  private raycaster = new THREE.Raycaster();
  
  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.createVisuals();
  }
  
  private createVisuals(): void {
    // Rope line (will be updated each frame when grappling)
    const ropeGeo = new THREE.BufferGeometry();
    const ropeMat = new THREE.LineBasicMaterial({ 
      color: 0x88ff88,
      linewidth: 2,
    });
    this.ropeLine = new THREE.Line(ropeGeo, ropeMat);
    this.ropeLine.visible = false;
    this.ropeLine.frustumCulled = false;
    this.ropeLine.userData.isGrappleVisual = true; // Skip in raycasts
    this.scene.add(this.ropeLine);
    
    // Hook at the end
    const hookGeo = new THREE.SphereGeometry(0.1, 8, 8);
    const hookMat = new THREE.MeshBasicMaterial({ color: 0x00ff00 });
    this.hookMesh = new THREE.Mesh(hookGeo, hookMat);
    this.hookMesh.visible = false;
    this.hookMesh.userData.isGrappleVisual = true; // Skip in raycasts
    this.scene.add(this.hookMesh);
  }
  
  /**
   * Try to fire grapple from camera position/direction
   * Returns true if grapple attached to something
   */
  fire(camera: THREE.PerspectiveCamera, portals: Portal[], rangeMultiplier: number = 1.0): boolean {
    // Cast ray from camera center
    this.raycaster.setFromCamera(new THREE.Vector2(0, 0), camera);
    
    const maxDistance = GRAPPLE_BASE_DISTANCE * rangeMultiplier;
    
    // Find target with portal-aware raycast
    this.target = this.portalAwareRaycast(
      camera.position.clone(),
      this.raycaster.ray.direction.clone(),
      portals,
      maxDistance,
      camera
    );
    
    if (this.target) {
      this.isGrappling = true;
      this.ropeLength = this.target.totalDistance; // Initial rope length
      this.ropeLine!.visible = true;
      this.hookMesh!.visible = true;
      return true;
    }
    
    return false;
  }
  
  /**
   * Release the grapple
   */
  release(): void {
    this.isGrappling = false;
    this.target = null;
    this.ropeLength = 0;
    this.ropeLine!.visible = false;
    this.hookMesh!.visible = false;
  }
  
  /**
   * Get current rope length
   */
  getRopeLength(): number {
    return this.ropeLength;
  }

  /**
   * Transform the grapple through a portal when the player teleports
   * Called when player crosses a portal while grappling
   */
  onPlayerTeleport(entryPortal: Portal): void {
    if (!this.isGrappling || !this.target || !entryPortal.destination) {
      return;
    }

    // Check if the first segment goes through this portal
    const firstSegment = this.target.segments[0];
    
    if (firstSegment.portal === entryPortal) {
      // Player went through the same portal as the grapple line
      // Pop the first segment since player is now on the other side
      this.target.segments.shift();
      
      if (this.target.segments.length === 0) {
        // No more segments - player reached the grapple point
        this.release();
        return;
      }
    } else {
      // Player went through a different portal
      // Transform all grapple points through this portal
      for (const segment of this.target.segments) {
        segment.start = entryPortal.transformPosition(segment.start);
        segment.end = entryPortal.transformPosition(segment.end);
      }
      this.target.hitPoint = entryPortal.transformPosition(this.target.hitPoint);
      this.target.hitNormal = entryPortal.transformDirection(this.target.hitNormal);
    }
  }
  
  /**
   * Check if currently grappling
   */
  isActive(): boolean {
    return this.isGrappling && this.target !== null;
  }
  
  /**
   * Check if there's a valid grapple target in range (without firing)
   */
  hasTargetInRange(camera: THREE.PerspectiveCamera, portals: Portal[], rangeMultiplier: number = 1.0): boolean {
    // Don't show indicator while already grappling
    if (this.isGrappling) return false;
    
    // Cast ray from camera center
    this.raycaster.setFromCamera(new THREE.Vector2(0, 0), camera);
    
    const maxDistance = GRAPPLE_BASE_DISTANCE * rangeMultiplier;
    
    // Check if we'd hit something
    const potentialTarget = this.portalAwareRaycast(
      camera.position.clone(),
      this.raycaster.ray.direction.clone(),
      portals,
      maxDistance,
      camera
    );
    
    return potentialTarget !== null;
  }
  
  /**
   * Shorten the rope (reel in)
   * Call this each frame while grappling
   */
  reelIn(): void {
    if (!this.isGrappling) return;
    this.ropeLength = Math.max(GRAPPLE_STOP_DISTANCE, this.ropeLength - GRAPPLE_REEL_SPEED);
  }
  
  /**
   * Get the anchor point (end of first segment)
   */
  getAnchorPoint(): THREE.Vector3 | null {
    if (!this.target || this.target.segments.length === 0) {
      return null;
    }
    return this.target.segments[0].end.clone();
  }
  
  /**
   * Get the direction toward the grapple point (for constraint calculations)
   */
  getDirectionToTarget(playerPos: THREE.Vector3): THREE.Vector3 | null {
    if (!this.target || this.target.segments.length === 0) {
      return null;
    }
    return this.target.segments[0].end.clone().sub(playerPos).normalize();
  }
  
  /**
   * Get rope constraint correction
   * If player is beyond rope length, returns vector to pull them back
   * Returns null if within rope length (no constraint needed)
   */
  getRopeConstraint(playerPos: THREE.Vector3): THREE.Vector3 | null {
    if (!this.isGrappling || !this.target || this.target.segments.length === 0) {
      return null;
    }
    
    const targetPoint = this.target.segments[0].end;
    const toTarget = targetPoint.clone().sub(playerPos);
    const currentDistance = toTarget.length();
    
    // If within rope length, no constraint needed
    if (currentDistance <= this.ropeLength) {
      return null;
    }
    
    // Beyond rope length - return correction to bring back to rope surface
    const excess = currentDistance - this.ropeLength;
    return toTarget.normalize().multiplyScalar(excess);
  }
  
  /**
   * Check if grapple has reached the target (rope fully reeled)
   */
  hasReachedTarget(): boolean {
    return this.ropeLength <= GRAPPLE_STOP_DISTANCE;
  }
  
  /**
   * Get distance to grapple point
   */
  getDistanceToTarget(playerPos: THREE.Vector3): number {
    if (!this.target) return Infinity;
    
    // Calculate actual rope distance through all segments
    let totalDist = 0;
    const segments = this.target.segments;
    
    if (segments.length > 0) {
      // First segment: from player to first endpoint
      totalDist += playerPos.distanceTo(segments[0].end);
      
      // Additional segments
      for (let i = 1; i < segments.length; i++) {
        totalDist += segments[i].start.distanceTo(segments[i].end);
      }
    }
    
    return totalDist;
  }
  
  /**
   * Update visuals (call each frame when grappling)
   */
  update(_playerPos: THREE.Vector3, camera: THREE.PerspectiveCamera): void {
    if (!this.isGrappling || !this.target || !this.ropeLine || !this.hookMesh) {
      return;
    }
    
    // Calculate hand position (offset from camera in camera's local space)
    const handPos = HAND_OFFSET.clone().applyQuaternion(camera.quaternion).add(camera.position);
    
    // Update segments - first segment starts from hand position
    if (this.target.segments.length > 0) {
      this.target.segments[0].start = handPos.clone();
    }
    
    // Build rope geometry from all segments
    const points: THREE.Vector3[] = [];
    for (const segment of this.target.segments) {
      points.push(segment.start.clone());
    }
    // Add final endpoint
    if (this.target.segments.length > 0) {
      points.push(this.target.segments[this.target.segments.length - 1].end.clone());
    }
    
    // Update line geometry
    this.ropeLine.geometry.dispose();
    this.ropeLine.geometry = new THREE.BufferGeometry().setFromPoints(points);
    
    // Position hook at final point
    this.hookMesh.position.copy(this.target.hitPoint);
  }
  
  /**
   * Portal-aware raycast
   * Casts a ray and follows it through portals if encountered
   */
  private portalAwareRaycast(
    origin: THREE.Vector3,
    direction: THREE.Vector3,
    portals: Portal[],
    maxDistance: number,
    camera: THREE.PerspectiveCamera,
    depth: number = 0
  ): GrappleTarget | null {
    if (depth > GRAPPLE_MAX_PORTALS) {
      return null;
    }
    
    const ray = new THREE.Raycaster(origin, direction.normalize(), 0.1, maxDistance);
    // Set camera for LineSegments2 raycasting (required when worldUnits is false)
    ray.camera = camera;
    
    // Get all intersections with scene objects
    const intersections = ray.intersectObjects(this.scene.children, true);
    
    // Find portals in path
    let closestPortal: { portal: Portal; distance: number; point: THREE.Vector3 } | null = null;
    
    for (const portal of portals) {
      if (!portal.destination) continue;
      
      // Check ray intersection with portal plane
      const portalIntersect = this.rayPortalIntersection(origin, direction, portal, maxDistance);
      if (portalIntersect) {
        if (!closestPortal || portalIntersect.distance < closestPortal.distance) {
          closestPortal = { portal, ...portalIntersect };
        }
      }
    }
    
    // Find closest non-portal intersection
    let closestHit: THREE.Intersection | null = null;
    for (const hit of intersections) {
      // Skip portal meshes, particles, and grapple visuals
      if (hit.object.userData.isPortal) continue;
      if (hit.object.userData.isGrappleVisual) continue;
      if (hit.object instanceof THREE.Points) continue;
      
      closestHit = hit;
      break;
    }
    
    // Determine what to do based on what's closer
    const hitDistance = closestHit?.distance ?? Infinity;
    const portalDistance = closestPortal?.distance ?? Infinity;
    
    // If portal is closer, go through it
    if (closestPortal && portalDistance < hitDistance) {
      const portal = closestPortal.portal;
      const entryPoint = closestPortal.point;
      
      // Transform ray through portal
      const exitPoint = portal.transformPosition(entryPoint);
      const exitDirection = portal.transformDirection(direction);
      const remainingDistance = maxDistance - portalDistance;
      
      // Continue raycast on the other side
      const continuedResult = this.portalAwareRaycast(
        exitPoint,
        exitDirection,
        portals,
        remainingDistance,
        camera,
        depth + 1
      );
      
      if (continuedResult) {
        // Build segment list: our segment + continued segments
        const segment: GrappleSegment = {
          start: origin.clone(),
          end: entryPoint.clone(),
          portal: portal,
        };
        
        // Update continued result's first segment start to exit point
        if (continuedResult.segments.length > 0) {
          continuedResult.segments[0].start = exitPoint.clone();
        }
        
        return {
          segments: [segment, ...continuedResult.segments],
          hitPoint: continuedResult.hitPoint,
          hitNormal: continuedResult.hitNormal,
          totalDistance: portalDistance + continuedResult.totalDistance,
        };
      }
      
      return null;
    }
    
    // Hit a surface (or nothing)
    if (closestHit) {
      // Check if object is tagged as non-grappable (walls, ceilings, etc.)
      // Check the hit object and its ancestors
      let obj: THREE.Object3D | null = closestHit.object;
      while (obj) {
        if (obj.userData.noGrapple) {
          return null;
        }
        obj = obj.parent;
      }
      
      const worldNormal = closestHit.face?.normal.clone() ?? new THREE.Vector3(0, 1, 0);
      
      const segment: GrappleSegment = {
        start: origin.clone(),
        end: closestHit.point.clone(),
      };
      
      return {
        segments: [segment],
        hitPoint: closestHit.point.clone(),
        hitNormal: worldNormal,
        totalDistance: closestHit.distance,
      };
    }
    
    return null;
  }
  
  /**
   * Check if ray intersects a portal's surface
   */
  private rayPortalIntersection(
    origin: THREE.Vector3,
    direction: THREE.Vector3,
    portal: Portal,
    maxDistance: number
  ): { distance: number; point: THREE.Vector3 } | null {
    const portalPos = portal.mesh.position;
    const portalNormal = portal.getNormal();
    
    // Ray-plane intersection
    const denom = direction.dot(portalNormal);
    if (Math.abs(denom) < 0.0001) {
      return null; // Ray parallel to portal
    }
    
    const t = portalPos.clone().sub(origin).dot(portalNormal) / denom;
    
    if (t < 0.1 || t > maxDistance) {
      return null; // Behind ray or too far
    }
    
    // Calculate intersection point
    const point = origin.clone().add(direction.clone().multiplyScalar(t));
    
    // Check if point is within portal radius
    const toPoint = point.clone().sub(portalPos);
    const lateralDist = toPoint.sub(portalNormal.clone().multiplyScalar(toPoint.dot(portalNormal))).length();
    
    const PORTAL_RADIUS = 2; // Should match Portal.ts
    if (lateralDist > PORTAL_RADIUS - 0.1) {
      return null; // Outside portal circle
    }
    
    // Only hit portal from the front
    if (denom > 0) {
      return null; // Hitting from behind
    }
    
    return { distance: t, point };
  }
  
  /**
   * Cleanup
   */
  dispose(): void {
    if (this.ropeLine) {
      this.scene.remove(this.ropeLine);
      this.ropeLine.geometry.dispose();
      (this.ropeLine.material as THREE.Material).dispose();
    }
    if (this.hookMesh) {
      this.scene.remove(this.hookMesh);
      this.hookMesh.geometry.dispose();
      (this.hookMesh.material as THREE.Material).dispose();
    }
  }
}
