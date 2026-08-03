import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { bindLineMaterialToRenderContext } from '../rendering/LineRenderContext';
import { GRAVITY, JUMP_FORCE, PLAYER_HEIGHT, PLAYER_RADIUS } from '../types';
import { LevelChunk } from './LevelChunk';
import { createTronBlock } from './StyleBlocks';

interface RhythmTile {
  index: number;
  lane: number;
  mesh: THREE.Object3D;
  body: RAPIER.RigidBody;
  finalX: number;
  finalY: number;
  finalZ: number;
  appearanceOriginX: number;
  appearanceOriginY: number;
  appearanceOriginZ: number;
  appearanceOriginCaptured: boolean;
  appearanceArrivalVelocityX: number;
  appearanceArrivalVelocityZ: number;
  appearancePlannedTurnRadians: number;
  travelBeatsFromPrevious: number;
  songTimedBurst: boolean;
  burstAirStep: boolean;
  halfWidth: number;
  halfDepth: number;
  baseAppearanceBeat: number;
  scheduledAppearanceBeat: number | null;
  positionLocked: boolean;
  enabled: boolean;
  arrivalVelocityX: number;
  arrivalVelocityZ: number;
  plannedTurnRadians: number;
}

interface SongTwinkleStar {
  sprite: THREE.Sprite;
  material: THREE.SpriteMaterial;
  eventTimeSeconds: number;
  baseScale: number;
  restingRotation: number;
  viewOffsetX: number;
  viewOffsetY: number;
  hasTriggered: boolean;
}

interface SpaceParallaxLayer {
  object: THREE.Object3D;
  homePosition: THREE.Vector3;
  followFactor: number;
}

export const KARMA_BPM = 90;
export const KARMA_SECONDS_PER_BEAT = 60 / KARMA_BPM;
// Fitted from the first sustained low-frequency onset sequence in the local
// track: 10.769, 11.440, 12.095, 12.775… (89.99 BPM).
export const KARMA_BEAT_OFFSET_SECONDS = 10.7684;
export const KARMA_LEVEL_ID = 4;
export const KARMA_MOVEMENT_SPEED_CAP = 15;
export const KARMA_RECOVERY_JUMP_SPEED = KARMA_MOVEMENT_SPEED_CAP;

const START_LINE_Z = 10;
const RUNWAY_FRONT_Z = 22;
const FIRST_TILE_Z = -180;
// Keep solid footing through the first charted landing. The first rhythm tile
// is semisolid and sits above this final stretch of runway.
const RUNWAY_END_Z = FIRST_TILE_Z;
const TILE_STRIDE = 10;
const TILE_SIZE = 2.8;
const LANE_SPACING = 2.25;
const INVISIBLE_LANDING_PADDING = 0.5;
const VELOCITY_PROJECTION_GAIN = 0.75;
// Keep authored lane changes strong enough to bend the momentum projection
// into a readable route. Roughly 21% of the chart repeats its two-beat anchor
// lane and therefore still deliberately resolves as a straight segment.
const LANE_INTENT_GAIN = 2.0;
const VERTICAL_TIMING_CORRECTION_GAIN = 0.65;
const MAX_VERTICAL_CORRECTION_DOWN = 0.55;
const MAX_VERTICAL_CORRECTION_UP = 0.8;
const MAX_CONSECUTIVE_VERTICAL_STEP = 1.35;
const FIRST_REVEAL_BEAT = 0;
const FIRST_LANDING_BEAT = FIRST_REVEAL_BEAT + 2;
const TILE_RISE_PER_BEAT =
  JUMP_FORCE * KARMA_SECONDS_PER_BEAT
  - 0.5 * GRAVITY * KARMA_SECONDS_PER_BEAT ** 2;
// A smaller rise makes the ballistic arc last longer than one beat. The
// player would then keep traveling after the next jump input and accumulate an
// overshoot that horizontal placement cannot correctly budget for.
const MIN_CONSECUTIVE_VERTICAL_STEP = TILE_RISE_PER_BEAT;
const APPEARANCE_DURATION_BEATS = 0.275;
const RETARGET_LOCK_PROGRESS = 0.72;
const MAX_MID_ANIMATION_HORIZONTAL_RETARGET = 1.25;
const PROGRESS_LATERAL_TOLERANCE = 3.5;
const PROGRESS_LONGITUDINAL_TOLERANCE = 4.5;
const PROGRESS_VERTICAL_TOLERANCE = PLAYER_HEIGHT * 0.75;
const COURSE_BUILD_BATCH_SIZE = 8;
const MAX_PLATFORM_TURN_RADIANS = THREE.MathUtils.degToRad(50);
const MAX_TWO_TURN_RADIANS = THREE.MathUtils.degToRad(75);
const LANDING_CENTERING_GAIN = 0.9;
const MAX_LANDING_CENTERING_OFFSET = TILE_SIZE / 2 + INVISIBLE_LANDING_PADDING;
// Song-time platform flourishes. "Weekend" repeats at beats 56/136/220 and
// gets one extra tile; the denser "goddamn acrobat" phrase repeats at
// 74/154/238 and gets two. Waveform matching confirms that both sets repeat
// with the same 53 1/3 s and 109 1/3 s offsets.
const SONG_PLATFORM_BURSTS = [
  { firstLandingBeat: 56, extraTileCount: 1 },
  { firstLandingBeat: 74, extraTileCount: 2 },
  { firstLandingBeat: 136, extraTileCount: 1 },
  { firstLandingBeat: 154, extraTileCount: 2 },
  { firstLandingBeat: 220, extraTileCount: 1 },
  { firstLandingBeat: 238, extraTileCount: 2 },
] as const;
const SONG_PLATFORM_BURST_EXTRA_TILE_COUNT = SONG_PLATFORM_BURSTS.reduce(
  (total, burst) => total + burst.extraTileCount,
  0,
);
const BURST_AIR_STEP_WINDOW_SECONDS = 0.13;
const BURST_AIR_STEP_VERTICAL_TOLERANCE = 0.9;
// These three accents are charted directly on the song grid. The star's
// brightest frame lands on the beat rather than following waveform energy.
const STAR_TWINKLE_BEATS = [18, 19, 20] as const;
const STAR_TWINKLE_DURATION_SECONDS = 0.72;
const FINISH_LANDING_BEAT = 244;
const FINISH_ARM_BEAT = FINISH_LANDING_BEAT - 2 - APPEARANCE_DURATION_BEATS;
// Larger follow factors read as farther away: they retain less relative motion
// against the player. Layering these values creates depth while keeping the
// long course inside the finite background geometry.
// The shader sphere is the infinite-color layer and must remain centered on
// the player; finite stars and the planet provide the translational parallax.
const SKY_FOLLOW_FACTOR = 1;
const FAR_STAR_FOLLOW_FACTOR = 0.68;
const NEAR_STAR_FOLLOW_FACTOR = 0.46;
const PLANET_FOLLOW_FACTOR = 0.22;

const PHRASE_A = [-1, -1, 0, 1, 1, 0, -1, 0];
const PHRASE_B = [0, 1, 1, -1, -1, 0, 1, -1];
const PHRASE_C = [-1, 0, 1, 0, -1, -1, 1, 1];
const PHRASE_D = [1, 1, 0, -1, 0, 1, 0, -1];
const PHRASE_E = [0, -1, -1, 1, 0, 1, 1, -1];
const PHRASE_F = [-1, 1, 1, 0, -1, 0, 1, -1];
const PHRASE_G = [1, 0, -1, -1, 0, 1, 1, 0];
const PHRASE_H = [0, 1, -1, 0, 1, -1, -1, 1];
const PHRASE_I = [-1, 1, -1, 1, 0, 1, 1, -1];
const PHRASE_J = [1, -1, 0, -1, 1, 0, -1, 1];
const PHRASE_K = [0, 0, -1, 1, 1, -1, 0, 1];
const PHRASE_L = [1, 0, 0, -1, -1, 1, 0, -1];

// Fixed full-song chart: nine 32-beat sections followed by one final approach
// tile. This is authored/repeatable; only its world placement adapts at runtime.
const KARMA_LANE_PHRASES = [
  // Verse 1
  PHRASE_A, PHRASE_B, PHRASE_C, PHRASE_D,
  // Chorus 1
  PHRASE_E, PHRASE_F, PHRASE_I, PHRASE_J,
  // Verse 2
  PHRASE_B, PHRASE_D, PHRASE_G, PHRASE_C,
  // Chorus 2
  PHRASE_E, PHRASE_I, PHRASE_F, PHRASE_J,
  // Breakdown
  PHRASE_K, PHRASE_A, PHRASE_L, PHRASE_C,
  // Chorus 3
  PHRASE_I, PHRASE_E, PHRASE_J, PHRASE_F,
  // Bridge
  PHRASE_H, PHRASE_K, PHRASE_G, PHRASE_L,
  // Final chorus
  PHRASE_I, PHRASE_J, PHRASE_E, PHRASE_F,
  // Outro
  PHRASE_A, PHRASE_G, PHRASE_C, PHRASE_H,
];
const KARMA_LANE_CHART: number[] = [...KARMA_LANE_PHRASES.flat(), 0];
const FINISH_TILE_INDEX = KARMA_LANE_CHART.length + SONG_PLATFORM_BURST_EXTRA_TILE_COUNT;

/** Fixed-chart obby prototype synchronized to Karma. */
export class Level4 extends LevelChunk {
  private readonly rhythmTiles: RhythmTile[] = [];
  private readonly regularRhythmTiles: RhythmTile[] = [];
  private readonly burstReserveTiles: RhythmTile[] = [];
  private readonly songTwinkleStars: SongTwinkleStar[] = [];
  private readonly spaceParallaxLayers: SpaceParallaxLayer[] = [];
  private readonly lineMaterials: LineMaterial[] = [];
  private finishTile: RhythmTile | null = null;
  private spaceBackdrop: THREE.Group | null = null;
  private readonly spaceBackdropHomePosition = new THREE.Vector3();
  private readonly spaceBackdropPlayerAnchor = new THREE.Vector3();
  private readonly spaceBackdropDelta = new THREE.Vector3();
  private spaceBackdropAnchored = false;
  private startLineCrossed = false;
  private nextTileToSchedule = 0;
  private chartBeatDelay = 0;
  private furthestProgressIndex = -1;
  private verticalTimingCorrection = 0;
  private nextSongPlatformBurst = 0;
  private finishArmed = false;

  constructor() {
    super(KARMA_LEVEL_ID);
  }

  applyWorldOffset(offset: THREE.Vector3): void {
    super.applyWorldOffset(offset);
    // LevelChunk shifts the rendered backdrop, but these cached world-space
    // anchors also need the same rebase or prepareRun restores a stale point.
    this.spaceBackdropHomePosition.add(offset);
    if (this.spaceBackdropAnchored) this.spaceBackdropPlayerAnchor.add(offset);
  }

  unload(scene: THREE.Scene, world: RAPIER.World): void {
    this.rhythmTiles.length = 0;
    this.regularRhythmTiles.length = 0;
    this.burstReserveTiles.length = 0;
    this.songTwinkleStars.length = 0;
    this.spaceParallaxLayers.length = 0;
    this.lineMaterials.length = 0;
    this.finishTile = null;
    this.spaceBackdrop = null;
    this.spaceBackdropAnchored = false;
    this.startLineCrossed = false;
    super.unload(scene, world);
  }

  prepareRun(): void {
    this.startLineCrossed = false;
    this.resetRhythmCourse();
  }

  consumeStartLineCrossing(previousWorldPosition: THREE.Vector3, worldPosition: THREE.Vector3): boolean {
    if (this.startLineCrossed) return false;
    const previousZ = previousWorldPosition.z - this.origin.z;
    const currentZ = worldPosition.z - this.origin.z;
    if (previousZ > START_LINE_Z && currentZ <= START_LINE_Z) {
      this.startLineCrossed = true;
      return true;
    }
    return false;
  }

  resetRhythmCourse(): void {
    this.restoreDefaultCourseOrder();
    this.spaceBackdropAnchored = false;
    this.spaceBackdrop?.position.copy(this.spaceBackdropHomePosition);
    for (const layer of this.spaceParallaxLayers) {
      layer.object.position.copy(layer.homePosition);
    }
    this.nextTileToSchedule = 0;
    this.chartBeatDelay = 0;
    this.furthestProgressIndex = -1;
    this.verticalTimingCorrection = 0;
    this.nextSongPlatformBurst = 0;
    this.finishArmed = false;
    for (const tile of this.rhythmTiles) {
      tile.mesh.visible = false;
      tile.mesh.position.set(tile.finalX, tile.finalY - 5, tile.finalZ);
      tile.mesh.rotation.y = -Math.PI * 0.2;
      tile.mesh.scale.set(0.15, 0.05, 0.15);
      tile.body.setEnabled(false);
      tile.scheduledAppearanceBeat = null;
      tile.positionLocked = false;
      tile.enabled = false;
      tile.arrivalVelocityX = 0;
      tile.arrivalVelocityZ = -1;
      tile.plannedTurnRadians = 0;
      tile.appearanceOriginX = tile.finalX;
      tile.appearanceOriginY = tile.finalY;
      tile.appearanceOriginZ = tile.finalZ;
      tile.appearanceOriginCaptured = false;
      tile.appearanceArrivalVelocityX = tile.arrivalVelocityX;
      tile.appearanceArrivalVelocityZ = tile.arrivalVelocityZ;
      tile.appearancePlannedTurnRadians = tile.plannedTurnRadians;
      tile.travelBeatsFromPrevious = 1;
      tile.songTimedBurst = false;
      tile.burstAirStep = false;
    }
    for (const star of this.songTwinkleStars) {
      star.hasTriggered = false;
      star.sprite.visible = false;
      star.material.opacity = 0;
      star.sprite.scale.set(star.baseScale, star.baseScale, 1);
    }
  }

  updateRhythmCourse(
    songTimeSeconds: number,
    playerPosition: THREE.Vector3,
    playerVelocity: THREE.Vector3,
    playerViewDirection: THREE.Vector3,
  ): void {
    this.updateSongTwinkleStars(songTimeSeconds, playerPosition, playerViewDirection);
    const beatPosition = (songTimeSeconds - KARMA_BEAT_OFFSET_SECONDS) / KARMA_SECONDS_PER_BEAT;
    this.updateSpatialProgress(playerPosition);
    this.armSongPlatformBurstIfNeeded(beatPosition);
    this.armFinishIfNeeded(beatPosition);
    this.scheduleEligibleTiles(beatPosition);

    for (const tile of this.rhythmTiles) {
      if (tile.scheduledAppearanceBeat === null) continue;
      // Anticipate the beat so the animation resolves on the charted
      // appearance beat instead of starting there.
      const animationStartBeat = tile.scheduledAppearanceBeat - APPEARANCE_DURATION_BEATS;
      const rawProgress = (beatPosition - animationStartBeat) / APPEARANCE_DURATION_BEATS;
      if (rawProgress <= 0) continue;

      // Retarget during the early assembly, then reserve the final portion for
      // a stable visual resolve. Late velocity samples otherwise have enough
      // leverage to flip an authored turn across the preceding platform.
      if (!tile.positionLocked) {
        this.positionTileForPlayer(tile, beatPosition, playerPosition, playerVelocity);
        if (!tile.appearanceOriginCaptured) {
          tile.appearanceOriginX = tile.finalX;
          tile.appearanceOriginY = tile.finalY;
          tile.appearanceOriginZ = tile.finalZ;
          tile.appearanceOriginCaptured = true;
          tile.appearanceArrivalVelocityX = tile.arrivalVelocityX;
          tile.appearanceArrivalVelocityZ = tile.arrivalVelocityZ;
          tile.appearancePlannedTurnRadians = tile.plannedTurnRadians;
        } else {
          const retargetX = tile.finalX - tile.appearanceOriginX;
          const retargetZ = tile.finalZ - tile.appearanceOriginZ;
          const retargetDistance = Math.hypot(retargetX, retargetZ);
          if (retargetDistance > MAX_MID_ANIMATION_HORIZONTAL_RETARGET) {
            const retargetScale = MAX_MID_ANIMATION_HORIZONTAL_RETARGET / retargetDistance;
            tile.finalX = tile.appearanceOriginX + retargetX * retargetScale;
            tile.finalZ = tile.appearanceOriginZ + retargetZ * retargetScale;
          }

          // Mid-animation adaptation may translate the landing target, but it
          // must not rewrite the charted turn inherited by later platforms.
          tile.arrivalVelocityX = tile.appearanceArrivalVelocityX;
          tile.arrivalVelocityZ = tile.appearanceArrivalVelocityZ;
          tile.plannedTurnRadians = tile.appearancePlannedTurnRadians;
          tile.body.setTranslation({
            x: tile.finalX,
            y: tile.finalY,
            z: tile.finalZ,
          }, true);
        }
        if (rawProgress >= RETARGET_LOCK_PROGRESS) tile.positionLocked = true;
      }

      tile.mesh.visible = true;
      const progress = Math.min(1, rawProgress);
      const eased = 1 - Math.pow(1 - progress, 3);
      const horizontalProgress = progress * progress * (3 - 2 * progress);
      const overshoot = Math.sin(progress * Math.PI) * (1 - progress) * 0.3;
      const scale = eased + overshoot;
      tile.mesh.scale.set(
        Math.max(0.15, scale),
        Math.max(0.05, eased),
        Math.max(0.15, scale)
      );
      // The logical destination keeps adapting, but the rendered tile folds
      // those updates into one coherent assembly motion from its first
      // prediction. The collider remains disabled until eased reaches 1.
      tile.mesh.position.set(
        THREE.MathUtils.lerp(tile.appearanceOriginX, tile.finalX, horizontalProgress),
        THREE.MathUtils.lerp(tile.appearanceOriginY - 5, tile.finalY, eased),
        THREE.MathUtils.lerp(tile.appearanceOriginZ, tile.finalZ, horizontalProgress),
      );
      tile.mesh.rotation.y = -Math.PI * 0.2 * (1 - eased);

      if (!tile.enabled && progress >= 1) {
        tile.body.setEnabled(true);
        tile.enabled = true;
      }
    }
  }

  updateSpaceBackdropForPlayer(playerPosition: THREE.Vector3): void {
    const backdrop = this.spaceBackdrop;
    if (!backdrop) return;
    if (!this.spaceBackdropAnchored) {
      this.spaceBackdropPlayerAnchor.copy(playerPosition);
      this.spaceBackdropAnchored = true;
    }
    this.spaceBackdropDelta.subVectors(playerPosition, this.spaceBackdropPlayerAnchor);
    backdrop.position.copy(this.spaceBackdropHomePosition);
    for (const layer of this.spaceParallaxLayers) {
      layer.object.position.copy(layer.homePosition).addScaledVector(
        this.spaceBackdropDelta,
        layer.followFactor,
      );
    }
  }

  private registerSpaceParallaxLayer(object: THREE.Object3D, followFactor: number): void {
    this.spaceParallaxLayers.push({
      object,
      homePosition: object.position.clone(),
      followFactor,
    });
  }

  canUseBurstAirStep(songTimeSeconds: number, playerPosition: THREE.Vector3): boolean {
    for (const tile of this.rhythmTiles) {
      if (!tile.burstAirStep || tile.scheduledAppearanceBeat === null) continue;
      const landingBeat = tile.scheduledAppearanceBeat + 2;
      const landingTimeSeconds = KARMA_BEAT_OFFSET_SECONDS
        + landingBeat * KARMA_SECONDS_PER_BEAT;
      if (Math.abs(songTimeSeconds - landingTimeSeconds) > BURST_AIR_STEP_WINDOW_SECONDS) continue;

      const horizontalToleranceX = tile.halfWidth
        + INVISIBLE_LANDING_PADDING + PLAYER_RADIUS;
      const horizontalToleranceZ = tile.halfDepth
        + INVISIBLE_LANDING_PADDING + PLAYER_RADIUS;
      const playerFeetY = playerPosition.y - PLAYER_HEIGHT;
      if (Math.abs(playerPosition.x - tile.finalX) > horizontalToleranceX) continue;
      if (Math.abs(playerPosition.z - tile.finalZ) > horizontalToleranceZ) continue;
      if (Math.abs(playerFeetY - (tile.finalY + 0.25)) > BURST_AIR_STEP_VERTICAL_TOLERANCE) continue;
      return true;
    }
    return false;
  }

  private updateSongTwinkleStars(
    songTimeSeconds: number,
    playerPosition: THREE.Vector3,
    playerViewDirection: THREE.Vector3,
  ): void {
    for (const star of this.songTwinkleStars) {
      const elapsed = songTimeSeconds - star.eventTimeSeconds;
      if (!star.hasTriggered && elapsed >= 0) {
        this.placeTwinkleStarInView(star, playerPosition, playerViewDirection);
        star.hasTriggered = true;
        star.sprite.visible = true;
      }
      if (!star.hasTriggered) continue;

      let intensity = 0;
      if (elapsed >= 0 && elapsed <= STAR_TWINKLE_DURATION_SECONDS) {
        const decay = Math.exp(-elapsed * 5.4);
        const sparkle = 0.9 + Math.cos(elapsed * 42) * 0.1;
        // The first rendered sample at/after the cue is the brightest one;
        // subsequent samples can only decay, so there is no visible pre-flash.
        intensity = decay * sparkle;
      }

      const scale = star.baseScale * (1 + intensity * 3.4);
      star.sprite.scale.set(scale, scale, 1);
      star.material.opacity = 0.22 + intensity * 0.78;
      star.material.rotation = star.restingRotation + intensity * 0.28;
    }
  }

  private placeTwinkleStarInView(
    star: SongTwinkleStar,
    playerPosition: THREE.Vector3,
    playerViewDirection: THREE.Vector3,
  ): void {
    const forward = playerViewDirection.clone().normalize();
    const right = new THREE.Vector3().crossVectors(forward, THREE.Object3D.DEFAULT_UP);
    if (right.lengthSq() < 1e-4) right.set(1, 0, 0);
    else right.normalize();
    const up = new THREE.Vector3().crossVectors(right, forward).normalize();
    const direction = forward
      .addScaledVector(right, star.viewOffsetX)
      .addScaledVector(up, star.viewOffsetY)
      .normalize();
    // Sprites are children of the partially-following backdrop, so convert
    // the player's world-space view ray into that local coordinate system.
    star.sprite.position.copy(playerPosition)
      .sub(this.spaceBackdrop?.position ?? this.spaceBackdropHomePosition)
      .add(direction.multiplyScalar(460));
  }

  private restoreDefaultCourseOrder(): void {
    if (this.regularRhythmTiles.length === 0 || !this.finishTile) return;
    this.rhythmTiles.length = 0;
    this.rhythmTiles.push(
      ...this.regularRhythmTiles,
      ...this.burstReserveTiles,
      this.finishTile,
    );
    for (let i = 0; i < this.rhythmTiles.length; i++) {
      const tile = this.rhythmTiles[i];
      tile.index = i;
      tile.baseAppearanceBeat = FIRST_LANDING_BEAT + i - 2;
      tile.travelBeatsFromPrevious = 1;
      tile.songTimedBurst = false;
      tile.burstAirStep = false;
    }
  }

  private armSongPlatformBurstIfNeeded(beatPosition: number): void {
    const eventIndex = this.nextSongPlatformBurst;
    const event = SONG_PLATFORM_BURSTS[eventIndex];
    if (!event) return;
    const armBeat = event.firstLandingBeat - 2 - APPEARANCE_DURATION_BEATS;
    if (beatPosition < armBeat) return;
    if (this.burstReserveTiles.length !== SONG_PLATFORM_BURST_EXTRA_TILE_COUNT) return;
    if (this.nextTileToSchedule >= this.rhythmTiles.length - 2) return;

    const firstBurstIndex = this.nextTileToSchedule;
    let reserveStart = 0;
    for (let i = 0; i < eventIndex; i++) {
      reserveStart += SONG_PLATFORM_BURSTS[i].extraTileCount;
    }
    const eventReserveTiles = this.burstReserveTiles.slice(
      reserveStart,
      reserveStart + event.extraTileCount,
    );
    if (eventReserveTiles.length !== event.extraTileCount) return;
    for (const reserveTile of eventReserveTiles) {
      const reserveIndex = this.rhythmTiles.indexOf(reserveTile);
      if (reserveIndex >= 0) this.rhythmTiles.splice(reserveIndex, 1);
    }

    // Insert each reserve after the next existing whole-beat tile. As with the
    // larger vocal flourish, the live scheduling frontier keeps the mechanic
    // attached to song time even after an earlier player delay.
    for (let i = 0; i < eventReserveTiles.length; i++) {
      const precedingTileIndex = firstBurstIndex + i * 2;
      const extraTile = eventReserveTiles[i];
      extraTile.lane = this.rhythmTiles[precedingTileIndex].lane;
      this.rhythmTiles.splice(precedingTileIndex + 1, 0, extraTile);
    }

    for (let i = 0; i < this.rhythmTiles.length; i++) {
      this.rhythmTiles[i].index = i;
    }

    const burstEndIndex = firstBurstIndex + event.extraTileCount * 2;
    let appearanceBeat = event.firstLandingBeat - 2;
    for (let i = firstBurstIndex; i < this.rhythmTiles.length; i++) {
      const tile = this.rhythmTiles[i];
      if (i === firstBurstIndex) {
        tile.travelBeatsFromPrevious = 1;
      } else if (i <= burstEndIndex) {
        tile.travelBeatsFromPrevious = 0.5;
        appearanceBeat += 0.5;
      } else {
        tile.travelBeatsFromPrevious = 1;
        appearanceBeat += 1;
      }
      tile.baseAppearanceBeat = appearanceBeat;
      // Keep the first normal-cadence recovery tile on the absolute song grid
      // too. Its n-2 anchor crosses the dense section, so ordinary delayed
      // phase correction is not meaningful until the following tile.
      tile.songTimedBurst = i >= firstBurstIndex && i <= burstEndIndex + 1;
      tile.burstAirStep = i > firstBurstIndex && i <= burstEndIndex;
    }
    this.chartBeatDelay = 0;
    this.nextSongPlatformBurst++;
  }

  private armFinishIfNeeded(beatPosition: number): void {
    if (this.finishArmed || beatPosition < FINISH_ARM_BEAT || !this.finishTile) return;
    this.finishArmed = true;

    // Retire every still-unscheduled course tile and put the finish at the
    // live frontier. The player therefore reaches the large platform with the
    // end of the main song even if earlier recovery changed their map index.
    const existingFinishIndex = this.rhythmTiles.indexOf(this.finishTile);
    if (existingFinishIndex >= 0) this.rhythmTiles.splice(existingFinishIndex, 1);
    const retiredTiles = this.rhythmTiles.splice(this.nextTileToSchedule);
    for (const tile of retiredTiles) {
      tile.mesh.visible = false;
      tile.body.setEnabled(false);
      tile.scheduledAppearanceBeat = null;
      tile.enabled = false;
    }

    const finish = this.finishTile;
    finish.index = this.rhythmTiles.length;
    finish.baseAppearanceBeat = FINISH_LANDING_BEAT - 2;
    finish.travelBeatsFromPrevious = 1;
    finish.songTimedBurst = true;
    finish.burstAirStep = false;
    finish.scheduledAppearanceBeat = null;
    finish.positionLocked = false;
    finish.appearanceOriginCaptured = false;
    this.rhythmTiles.push(finish);
  }

  private updateSpatialProgress(playerPosition: THREE.Vector3): void {
    for (const tile of this.rhythmTiles) {
      if (tile.scheduledAppearanceBeat === null) continue;
      const lateralDistance = Math.abs(playerPosition.x - tile.finalX);
      const longitudinalDistance = Math.abs(playerPosition.z - tile.finalZ);
      const expectedStandingY = tile.finalY + 0.25 + PLAYER_HEIGHT;
      const verticalDistance = Math.abs(playerPosition.y - expectedStandingY);
      if (lateralDistance > tile.halfWidth + PROGRESS_LATERAL_TOLERANCE) continue;
      if (longitudinalDistance > tile.halfDepth + PROGRESS_LONGITUDINAL_TOLERANCE) continue;
      if (verticalDistance > PROGRESS_VERTICAL_TOLERANCE) continue;
      this.furthestProgressIndex = Math.max(this.furthestProgressIndex, tile.index);
    }
  }

  private scheduleEligibleTiles(beatPosition: number): void {
    while (this.nextTileToSchedule < this.rhythmTiles.length) {
      const tile = this.rhythmTiles[this.nextTileToSchedule];
      let appearanceBeat = tile.baseAppearanceBeat
        + (tile.songTimedBurst ? 0 : this.chartBeatDelay);
      const animationStartBeat = appearanceBeat - APPEARANCE_DURATION_BEATS;
      if (beatPosition < animationStartBeat) return;

      // Spatial progress is deliberately independent of grounded/touch state.
      // Reaching tile n-3's lat/long neighborhood authorizes tile n, so double
      // jumps and edge-skims do not starve the player of future platforms.
      const requiredProgressIndex = tile.index - 3;
      if (
        !tile.songTimedBurst
        && requiredProgressIndex >= 0
        && this.furthestProgressIndex < requiredProgressIndex
      ) return;

      // Only shift after the actual appearance beat has been missed. Fixed
      // updates normally observe the animation start a few milliseconds late;
      // treating that harmless sampling delay as a missed beat halves the
      // generation rate by adding one beat to every tile.
      if (!tile.songTimedBurst && beatPosition > appearanceBeat + 1e-3) {
        const delayedAppearanceBeat = Math.ceil(beatPosition - 1e-6);
        this.chartBeatDelay += delayedAppearanceBeat - appearanceBeat;
        appearanceBeat = delayedAppearanceBeat;
      }

      tile.scheduledAppearanceBeat = appearanceBeat;
      tile.positionLocked = false;
      tile.appearanceOriginCaptured = false;
      this.nextTileToSchedule++;
    }
  }

  private positionTileForPlayer(
    tile: RhythmTile,
    beatPosition: number,
    playerPosition: THREE.Vector3,
    playerVelocity: THREE.Vector3,
  ): void {
    const landingBeat = tile.scheduledAppearanceBeat! + 2;
    const secondsUntilLanding = Math.max(
      KARMA_SECONDS_PER_BEAT * 2,
      (landingBeat - beatPosition) * KARMA_SECONDS_PER_BEAT,
    );
    // A temporary stop must not shrink the next few already-frozen platforms.
    // Regular rhythm jumps restore this same canonical speed on recovery.
    const projectedForwardSpeed = KARMA_MOVEMENT_SPEED_CAP;

    const anchorTile = tile.index >= 2 ? this.rhythmTiles[tile.index - 2] : null;
    const anchorLane = anchorTile?.lane ?? 0;
    let x = playerPosition.x
      + playerVelocity.x * secondsUntilLanding * VELOCITY_PROJECTION_GAIN
      + (tile.lane - anchorLane) * LANE_SPACING * LANE_INTENT_GAIN;
    let y = anchorTile
      ? anchorTile.finalY + TILE_RISE_PER_BEAT * 2
      : this.origin.y + TILE_RISE_PER_BEAT * (tile.index + 1);
    let z = playerPosition.z + playerVelocity.z * secondsUntilLanding;
    if (Math.hypot(playerVelocity.x, playerVelocity.z) < 8) {
      z = playerPosition.z - projectedForwardSpeed * secondsUntilLanding;
    }
    const projectedLandingX = x;
    const projectedLandingZ = z;

    if (anchorTile && !tile.songTimedBurst) {
      // Tile n appears on the beat intended to land the player on tile n-2.
      // Predict that landing height from the live jump arc, then let later
      // platforms absorb part of any persistent early/late phase error.
      const anchorReachX = anchorTile.halfWidth
        + INVISIBLE_LANDING_PADDING + PLAYER_RADIUS;
      const anchorReachZ = anchorTile.halfDepth
        + INVISIBLE_LANDING_PADDING + PLAYER_RADIUS;
      const playerIsNearAnchor =
        Math.abs(playerPosition.x - anchorTile.finalX) <= anchorReachX
        && Math.abs(playerPosition.z - anchorTile.finalZ) <= anchorReachZ;
      if (playerIsNearAnchor) {
        const secondsUntilAnchorLanding = Math.max(
          0,
          (tile.scheduledAppearanceBeat! - beatPosition) * KARMA_SECONDS_PER_BEAT,
        );
        const playerFeetY = playerPosition.y - PLAYER_HEIGHT;
        const predictedFeetY = playerFeetY
          + playerVelocity.y * secondsUntilAnchorLanding
          - 0.5 * GRAVITY * secondsUntilAnchorLanding ** 2;
        const anchorTopY = anchorTile.finalY + 0.25;
        const verticalTimingError = predictedFeetY - anchorTopY;
        const desiredVerticalCorrection = THREE.MathUtils.clamp(
          verticalTimingError * VERTICAL_TIMING_CORRECTION_GAIN,
          -MAX_VERTICAL_CORRECTION_DOWN,
          MAX_VERTICAL_CORRECTION_UP,
        );
        this.verticalTimingCorrection = THREE.MathUtils.lerp(
          this.verticalTimingCorrection,
          desiredVerticalCorrection,
          0.35,
        );
      } else {
        // The sample belongs to an earlier platform (typically after a stop),
        // so it says nothing useful about the n-2 landing phase.
        this.verticalTimingCorrection = THREE.MathUtils.lerp(
          this.verticalTimingCorrection,
          0,
          0.2,
        );
      }
      y += this.verticalTimingCorrection;
    }

    // Adaptive projection tells us roughly which way the player should turn.
    // The final placement below translates one landing rectangle by the
    // expected airborne displacement, preserving every possible takeoff point
    // instead of requiring a particular edge or corner.
    const previousTile = tile.index > 0 ? this.rhythmTiles[tile.index - 1] : null;
    if (previousTile && previousTile.scheduledAppearanceBeat !== null) {
      const travelSeconds = tile.travelBeatsFromPrevious * KARMA_SECONDS_PER_BEAT;
      const rhythmicVerticalStep = JUMP_FORCE * travelSeconds
        - 0.5 * GRAVITY * travelSeconds ** 2;
      if (tile.travelBeatsFromPrevious < 1) {
        // The rapid semisolids mark the rising jump arc; they are deliberately
        // passed through and activated by timed inputs instead of landings.
        y = previousTile.finalY + rhythmicVerticalStep;
      } else {
        y = THREE.MathUtils.clamp(
          y,
          previousTile.finalY + MIN_CONSECUTIVE_VERTICAL_STEP,
          previousTile.finalY + MAX_CONSECUTIVE_VERTICAL_STEP,
        );
      }
      const horizontalSpeed = KARMA_MOVEMENT_SPEED_CAP;
      const deltaX = x - previousTile.finalX;
      const deltaZ = z - previousTile.finalZ;
      let candidateDistance = Math.hypot(deltaX, deltaZ);
      let desiredDirectionX = candidateDistance > 0.001 ? deltaX / candidateDistance : 0;
      let desiredDirectionZ = candidateDistance > 0.001 ? deltaZ / candidateDistance : -1;
      if (candidateDistance <= 0.001) {
        const velocityLength = Math.hypot(playerVelocity.x, playerVelocity.z);
        if (velocityLength > 0.001) {
          desiredDirectionX = playerVelocity.x / velocityLength;
          desiredDirectionZ = playerVelocity.z / velocityLength;
        }
      }
      const beforePreviousTile = tile.index > 1 ? this.rhythmTiles[tile.index - 2] : null;
      let appliedTurnRadians = 0;
      let incomingDirectionX = previousTile.arrivalVelocityX;
      let incomingDirectionZ = previousTile.arrivalVelocityZ;
      const incomingDirectionLength = Math.hypot(incomingDirectionX, incomingDirectionZ);
      if (incomingDirectionLength > 0.001) {
        incomingDirectionX /= incomingDirectionLength;
        incomingDirectionZ /= incomingDirectionLength;
      } else if (beforePreviousTile && beforePreviousTile.scheduledAppearanceBeat !== null) {
        const previousDeltaX = previousTile.finalX - beforePreviousTile.finalX;
        const previousDeltaZ = previousTile.finalZ - beforePreviousTile.finalZ;
        const previousDistance = Math.hypot(previousDeltaX, previousDeltaZ);
        if (previousDistance > 0.001) {
          incomingDirectionX = previousDeltaX / previousDistance;
          incomingDirectionZ = previousDeltaZ / previousDistance;
        }
      }

      // Keep the half-beat staircase on the incoming heading. Asking for a
      // strong correction in only 333 ms would turn a timing flourish into an
      // unreadable steering test.
      const signedTurn = tile.travelBeatsFromPrevious < 1
        ? 0
        : Math.atan2(
          incomingDirectionX * desiredDirectionZ - incomingDirectionZ * desiredDirectionX,
          incomingDirectionX * desiredDirectionX + incomingDirectionZ * desiredDirectionZ,
        );
      let maxTurnRadians = MAX_PLATFORM_TURN_RADIANS;
      if (Math.sign(previousTile.plannedTurnRadians) === Math.sign(signedTurn)) {
        maxTurnRadians = Math.min(
          maxTurnRadians,
          Math.max(0, MAX_TWO_TURN_RADIANS - Math.abs(previousTile.plannedTurnRadians)),
        );
      }
      appliedTurnRadians = THREE.MathUtils.clamp(
        signedTurn,
        -maxTurnRadians,
        maxTurnRadians,
      );

      // Air steering rotates velocity over the course of the jump. Its
      // displacement follows the chord halfway between the incoming and final
      // headings, not the fully turned final heading.
      const halfTurn = appliedTurnRadians / 2;
      const chordCos = Math.cos(halfTurn);
      const chordSin = Math.sin(halfTurn);
      const directionX = incomingDirectionX * chordCos - incomingDirectionZ * chordSin;
      const directionZ = incomingDirectionX * chordSin + incomingDirectionZ * chordCos;
      const finalCos = Math.cos(appliedTurnRadians);
      const finalSin = Math.sin(appliedTurnRadians);
      tile.arrivalVelocityX = incomingDirectionX * finalCos - incomingDirectionZ * finalSin;
      tile.arrivalVelocityZ = incomingDirectionX * finalSin + incomingDirectionZ * finalCos;
      tile.plannedTurnRadians = appliedTurnRadians;

      const absoluteHalfTurn = Math.abs(halfTurn);
      const steeringDisplacementFactor = absoluteHalfTurn > 0.001
        ? Math.sin(absoluteHalfTurn) / absoluteHalfTurn
        : 1;
      // Budget horizontal movement for the chart interval: normally one beat,
      // and half a beat for this dense vocal phrase.
      const predictedBeatTravel = horizontalSpeed
        * KARMA_SECONDS_PER_BEAT
        * tile.travelBeatsFromPrevious
        * steeringDisplacementFactor;

      // Consecutive landing colliders are equal axis-aligned rectangles. A pure
      // translation by the expected displacement maps every point on the old
      // rectangle—including all four corners—to the same point on the new one.
      // Adding edge radii here was both unnecessary and what made the old
      // planner silently depend on an ideal corner-to-corner line.
      x = previousTile.finalX + directionX * predictedBeatTravel;
      z = previousTile.finalZ + directionZ * predictedBeatTravel;

      if (
        anchorTile
        && anchorTile.scheduledAppearanceBeat !== null
        && !tile.songTimedBurst
      ) {
        // The equal-rectangle translation above intentionally preserves the
        // prior landing point. Compare it with the n-2-state projection for n,
        // which already includes the fixed placement of n-1, and remove most
        // of the predicted miss. Correcting this two-beat projection (instead
        // of blindly replaying n-2's offset) avoids delayed oscillation.
        const landingOffsetX = THREE.MathUtils.clamp(
          projectedLandingX - x,
          -MAX_LANDING_CENTERING_OFFSET,
          MAX_LANDING_CENTERING_OFFSET,
        );
        const landingOffsetZ = THREE.MathUtils.clamp(
          projectedLandingZ - z,
          -MAX_LANDING_CENTERING_OFFSET,
          MAX_LANDING_CENTERING_OFFSET,
        );
        const longitudinalOffset =
          landingOffsetX * directionX + landingOffsetZ * directionZ;
        // Never pull the course backward to meet a player who lost momentum.
        // The rhythm jump assist restores that momentum; shortening the gap as
        // well would make the guaranteed launch overshoot. Preserve the full
        // lateral correction and only the forward part longitudinally.
        const safeLongitudinalOffset = Math.max(0, longitudinalOffset);
        const safeLandingOffsetX = landingOffsetX
          + directionX * (safeLongitudinalOffset - longitudinalOffset);
        const safeLandingOffsetZ = landingOffsetZ
          + directionZ * (safeLongitudinalOffset - longitudinalOffset);
        x += safeLandingOffsetX * LANDING_CENTERING_GAIN;
        z += safeLandingOffsetZ * LANDING_CENTERING_GAIN;
      }
    } else {
      const firstArrivalX = x - playerPosition.x;
      const firstArrivalZ = z - playerPosition.z;
      const firstArrivalLength = Math.hypot(firstArrivalX, firstArrivalZ);
      if (firstArrivalLength > 0.001) {
        tile.arrivalVelocityX = firstArrivalX / firstArrivalLength;
        tile.arrivalVelocityZ = firstArrivalZ / firstArrivalLength;
      }
      tile.plannedTurnRadians = 0;
    }

    tile.finalX = x;
    tile.finalY = y;
    tile.finalZ = z;
    tile.body.setTranslation({ x, y, z }, true);
    tile.body.userData = { oneWayPlatformTopY: y + 0.25 };
  }

  onResize(width: number, height: number): void {
    super.onResize(width, height);
    for (const material of this.lineMaterials) bindLineMaterialToRenderContext(material);
  }

  getLineMaterialCount(): number {
    return this.lineMaterials.length;
  }

  protected build(scene: THREE.Scene, world: RAPIER.World): void {
    this.deathPlane = {
      fadeStartY: -7,
      fadeEndY: -32,
      respawnLevelId: KARMA_LEVEL_ID,
      respawnLocalPosition: { x: 0, y: PLAYER_HEIGHT, z: 16 },
      respawnYaw: 0,
    };

    this.enqueueBuildStep(() => this.createSpaceBackdrop(scene));
    this.enqueueBuildStep(() => this.createEntry(scene, world));
    for (let start = 0; start < KARMA_LANE_CHART.length; start += COURSE_BUILD_BATCH_SIZE) {
      const end = Math.min(KARMA_LANE_CHART.length, start + COURSE_BUILD_BATCH_SIZE);
      this.enqueueBuildStep(() => this.createCourseBatch(scene, world, start, end));
    }
    this.enqueueBuildStep(() => this.createBurstReserveTiles(scene, world));
    this.enqueueBuildStep(() => this.createFinish(scene, world));
  }

  private createSpaceBackdrop(scene: THREE.Scene): void {
    const backdrop = new THREE.Group();
    backdrop.name = 'KarmaSpaceBackdrop';
    backdrop.userData.noGrapple = true;
    backdrop.position.copy(this.origin);
    backdrop.position.y += PLAYER_HEIGHT;
    this.spaceBackdropHomePosition.copy(backdrop.position);

    const sky = new THREE.Mesh(
      new THREE.SphereGeometry(900, 36, 24),
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        depthWrite: false,
        depthTest: false,
        vertexShader: `
          varying vec3 vDirection;
          void main() {
            vDirection = normalize(position);
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: `
          varying vec3 vDirection;

          float waves(vec3 direction) {
            return sin(direction.x * 8.0 + direction.z * 4.0)
              * sin(direction.z * 11.0 - direction.y * 5.0);
          }

          void main() {
            vec3 direction = normalize(vDirection);
            float vertical = direction.y * 0.5 + 0.5;
            vec3 lower = vec3(0.003, 0.006, 0.025);
            vec3 upper = vec3(0.018, 0.008, 0.070);
            vec3 color = mix(lower, upper, smoothstep(0.05, 0.95, vertical));

            float galacticAxis = direction.y + 0.16
              + 0.12 * sin(direction.x * 3.5 + direction.z * 2.0);
            float galacticBand = exp(-19.0 * galacticAxis * galacticAxis);
            float ribbonVariation = 0.72
              + 0.16 * sin(direction.z * 8.0 + direction.x * 3.0)
              + 0.08 * sin(direction.x * 15.0 - direction.z * 4.0);
            color += galacticBand * ribbonVariation * vec3(0.052, 0.012, 0.078);

            float filamentAxis = galacticAxis - 0.12
              - 0.025 * sin(direction.z * 13.0 + direction.x * 5.0);
            float filament = exp(-120.0 * filamentAxis * filamentAxis);
            color += filament * vec3(0.025, 0.008, 0.040);

            float blueCloud = exp(-42.0 * pow(direction.y - 0.28
              - 0.08 * sin(direction.z * 5.0), 2.0));
            color += blueCloud * (0.45 + 0.35 * waves(direction.zxy))
              * vec3(0.010, 0.045, 0.105);
            gl_FragColor = vec4(color, 1.0);
          }
        `,
      }),
    );
    sky.name = 'KarmaDeepSpaceSky';
    sky.renderOrder = -1000;
    sky.frustumCulled = false;
    backdrop.add(sky);
    this.registerSpaceParallaxLayer(sky, SKY_FOLLOW_FACTOR);

    let randomState = 0x4b41524d;
    const random = (): number => {
      randomState = (Math.imul(randomState, 1664525) + 1013904223) >>> 0;
      return randomState / 0x100000000;
    };
    const starPalette = [
      new THREE.Color(0xffffff),
      new THREE.Color(0xa9cfff),
      new THREE.Color(0xd8b7ff),
      new THREE.Color(0xffd79b),
      new THREE.Color(0xff9edc),
    ];

    const addStarLayer = (
      count: number,
      size: number,
      minRadius: number,
      maxRadius: number,
      opacity: number,
      followFactor: number,
    ): void => {
      const positions = new Float32Array(count * 3);
      const colors = new Float32Array(count * 3);
      for (let i = 0; i < count; i++) {
        const y = random() * 2 - 1;
        const angle = random() * Math.PI * 2;
        const horizontalRadius = Math.sqrt(1 - y * y);
        const radius = THREE.MathUtils.lerp(minRadius, maxRadius, random());
        positions[i * 3] = Math.cos(angle) * horizontalRadius * radius;
        positions[i * 3 + 1] = y * radius;
        positions[i * 3 + 2] = Math.sin(angle) * horizontalRadius * radius;

        const base = starPalette[Math.floor(random() * starPalette.length)];
        const brightness = THREE.MathUtils.lerp(0.55, 1, random());
        colors[i * 3] = base.r * brightness;
        colors[i * 3 + 1] = base.g * brightness;
        colors[i * 3 + 2] = base.b * brightness;
      }

      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      const stars = new THREE.Points(
        geometry,
        new THREE.PointsMaterial({
          size,
          sizeAttenuation: true,
          vertexColors: true,
          transparent: true,
          opacity,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
        }),
      );
      stars.renderOrder = -999;
      stars.frustumCulled = false;
      backdrop.add(stars);
      this.registerSpaceParallaxLayer(stars, followFactor);
    };

    addStarLayer(1800, 1.25, 570, 850, 0.82, FAR_STAR_FOLLOW_FACTOR);
    addStarLayer(420, 2.6, 500, 820, 0.95, NEAR_STAR_FOLLOW_FACTOR);
    this.createSongTwinkleStars(backdrop);

    const planet = new THREE.Group();
    planet.name = 'KarmaRingedPlanet';
    planet.position.set(-430, 245, -650);
    planet.rotation.z = -0.13;
    const planetMesh = new THREE.Mesh(
      new THREE.SphereGeometry(68, 48, 30),
      new THREE.ShaderMaterial({
        // Keep the sphere in the transparent render queue after every star
        // layer, while retaining an opaque silhouette and real depth for
        // foreground gameplay geometry.
        transparent: true,
        depthTest: true,
        depthWrite: true,
        vertexShader: `
          varying vec3 vNormal;
          varying vec3 vViewPosition;
          varying vec3 vLocalPosition;
          void main() {
            vec4 viewPosition = modelViewMatrix * vec4(position, 1.0);
            vNormal = normalize(normalMatrix * normal);
            vViewPosition = -viewPosition.xyz;
            vLocalPosition = normalize(position);
            gl_Position = projectionMatrix * viewPosition;
          }
        `,
        fragmentShader: `
          varying vec3 vNormal;
          varying vec3 vViewPosition;
          varying vec3 vLocalPosition;

          float hash31(vec3 point) {
            return fract(sin(dot(point, vec3(127.1, 311.7, 74.7))) * 43758.5453);
          }

          float valueNoise(vec3 point) {
            vec3 cell = floor(point);
            vec3 local = fract(point);
            local = local * local * (3.0 - 2.0 * local);
            return mix(
              mix(
                mix(hash31(cell), hash31(cell + vec3(1.0, 0.0, 0.0)), local.x),
                mix(hash31(cell + vec3(0.0, 1.0, 0.0)), hash31(cell + vec3(1.0, 1.0, 0.0)), local.x),
                local.y
              ),
              mix(
                mix(hash31(cell + vec3(0.0, 0.0, 1.0)), hash31(cell + vec3(1.0, 0.0, 1.0)), local.x),
                mix(hash31(cell + vec3(0.0, 1.0, 1.0)), hash31(cell + vec3(1.0, 1.0, 1.0)), local.x),
                local.y
              ),
              local.z
            );
          }

          float cloudNoise(vec3 point) {
            float result = valueNoise(point) * 0.56;
            result += valueNoise(point * 2.03 + vec3(8.7, 2.3, 5.1)) * 0.29;
            result += valueNoise(point * 4.11 + vec3(3.2, 9.4, 1.7)) * 0.15;
            return result;
          }

          void main() {
            vec3 normal = normalize(vNormal);
            vec3 viewDirection = normalize(vViewPosition);
            vec3 lightDirection = normalize(vec3(-0.78, 0.52, 0.18));

            float terrain = cloudNoise(vLocalPosition * 2.65 + vec3(2.8, 4.1, 1.6));
            float detail = cloudNoise(vLocalPosition * 7.4 + vec3(9.2, 1.4, 5.7));
            float highlands = smoothstep(0.42, 0.76, terrain + detail * 0.11);
            float paleStone = smoothstep(0.66, 0.86, terrain * 0.82 + detail * 0.24);
            float basin = smoothstep(0.78, 0.91,
              valueNoise(vLocalPosition * 11.0 + vec3(5.4, 8.8, 2.1)));

            vec3 charcoal = vec3(0.105, 0.102, 0.098);
            vec3 weatheredStone = vec3(0.245, 0.225, 0.195);
            vec3 sunBleachedRock = vec3(0.405, 0.365, 0.300);
            vec3 surface = mix(charcoal, weatheredStone, highlands);
            surface = mix(surface, sunBleachedRock, paleStone * 0.42);
            surface *= 1.0 - basin * 0.16;

            float lightFacing = dot(normal, lightDirection);
            float terminator = smoothstep(-0.10, 0.20, lightFacing);
            float diffuse = max(lightFacing, 0.0);
            float fresnel = pow(1.0 - max(dot(normal, viewDirection), 0.0), 3.0);
            vec3 halfDirection = normalize(lightDirection + viewDirection);
            float highlight = pow(max(dot(normal, halfDirection), 0.0), 36.0);

            vec3 nightColor = surface * vec3(0.018, 0.022, 0.030);
            vec3 dayColor = surface * (0.30 + diffuse * 1.05);
            vec3 color = mix(nightColor, dayColor, terminator);
            color += highlight * vec3(0.11, 0.105, 0.095);
            color += fresnel * vec3(0.018, 0.030, 0.045);
            gl_FragColor = vec4(color, 1.0);
          }
        `,
      }),
    );
    planetMesh.rotation.y = 0.38;
    planetMesh.renderOrder = -998;
    planet.add(planetMesh);
    const atmosphere = new THREE.Mesh(
      new THREE.SphereGeometry(75, 28, 18),
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        vertexShader: `
          varying vec3 vNormal;
          varying vec3 vViewPosition;
          void main() {
            vec4 viewPosition = modelViewMatrix * vec4(position, 1.0);
            vNormal = normalize(normalMatrix * normal);
            vViewPosition = -viewPosition.xyz;
            gl_Position = projectionMatrix * viewPosition;
          }
        `,
        fragmentShader: `
          varying vec3 vNormal;
          varying vec3 vViewPosition;
          void main() {
            vec3 normal = normalize(vNormal);
            vec3 viewDirection = normalize(vViewPosition);
            float rim = pow(1.0 - max(dot(normal, viewDirection), 0.0), 2.4);
            vec3 color = mix(vec3(0.08, 0.105, 0.14), vec3(0.18, 0.22, 0.27), rim);
            gl_FragColor = vec4(color, rim * 0.15);
          }
        `,
      }),
    );
    atmosphere.renderOrder = -996;
    planet.add(atmosphere);
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(83, 132, 128, 5),
      new THREE.ShaderMaterial({
        side: THREE.DoubleSide,
        transparent: true,
        depthWrite: false,
        vertexShader: `
          varying float vRadius;
          void main() {
            vRadius = (length(position.xy) - 83.0) / 49.0;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: `
          varying float vRadius;
          void main() {
            float edgeFade = smoothstep(0.0, 0.08, vRadius)
              * (1.0 - smoothstep(0.88, 1.0, vRadius));
            float division = smoothstep(0.035, 0.095, abs(vRadius - 0.62));
            vec3 innerColor = vec3(0.225, 0.215, 0.195);
            vec3 outerColor = vec3(0.405, 0.365, 0.305);
            vec3 color = mix(innerColor, outerColor, vRadius);
            float alpha = edgeFade * 0.30 * division;
            gl_FragColor = vec4(color, alpha);
          }
        `,
      }),
    );
    ring.rotation.set(Math.PI * 0.62, 0.38, Math.PI * 0.30);
    ring.renderOrder = -997;
    planet.add(ring);
    backdrop.add(planet);
    this.registerSpaceParallaxLayer(planet, PLANET_FOLLOW_FACTOR);

    this.spaceBackdrop = backdrop;
    this.addObject(scene, backdrop);
  }

  private createSongTwinkleStars(backdrop: THREE.Group): void {
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 128;
    const context = canvas.getContext('2d');
    if (!context) return;

    const glow = context.createRadialGradient(64, 64, 0, 64, 64, 62);
    glow.addColorStop(0, 'rgba(255,255,255,1)');
    glow.addColorStop(0.08, 'rgba(255,255,255,0.95)');
    glow.addColorStop(0.24, 'rgba(180,220,255,0.36)');
    glow.addColorStop(1, 'rgba(120,170,255,0)');
    context.fillStyle = glow;
    context.fillRect(0, 0, 128, 128);

    context.fillStyle = 'rgba(255,255,255,0.96)';
    context.beginPath();
    context.moveTo(64, 2);
    context.lineTo(69, 56);
    context.lineTo(126, 64);
    context.lineTo(69, 72);
    context.lineTo(64, 126);
    context.lineTo(59, 72);
    context.lineTo(2, 64);
    context.lineTo(59, 56);
    context.closePath();
    context.fill();

    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    const colors = [0xb9dcff, 0xf4e8ff, 0xffe3ad];
    const baseScales = [11, 12, 10.5];
    const viewOffsets = [
      { x: -0.18, y: 0.15 },
      { x: 0.13, y: 0.2 },
      { x: -0.06, y: 0.11 },
    ];

    for (let i = 0; i < STAR_TWINKLE_BEATS.length; i++) {
      const material = new THREE.SpriteMaterial({
        map: texture,
        color: colors[i],
        transparent: true,
        opacity: 0,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const sprite = new THREE.Sprite(material);
      sprite.name = `KarmaSongTwinkleStar${i + 1}`;
      sprite.scale.set(baseScales[i], baseScales[i], 1);
      sprite.renderOrder = -999;
      sprite.frustumCulled = false;
      sprite.visible = false;
      backdrop.add(sprite);
      this.songTwinkleStars.push({
        sprite,
        material,
        eventTimeSeconds: KARMA_BEAT_OFFSET_SECONDS
          + STAR_TWINKLE_BEATS[i] * KARMA_SECONDS_PER_BEAT,
        baseScale: baseScales[i],
        restingRotation: i * 0.18 - 0.18,
        viewOffsetX: viewOffsets[i].x,
        viewOffsetY: viewOffsets[i].y,
        hasTriggered: false,
      });
    }
  }

  private createEntry(scene: THREE.Scene, world: RAPIER.World): void {
    this.addPortal(
      scene,
      world,
      new THREE.Vector3(0, 2, 18),
      new THREE.Euler(0, Math.PI, 0),
      0xff3bd4,
      { destinationLevelId: 1 }
    );

    const runwayLength = RUNWAY_FRONT_Z - RUNWAY_END_Z;
    const start = createTronBlock(
      new THREE.Vector3(this.origin.x, 0, (RUNWAY_FRONT_Z + RUNWAY_END_Z) / 2),
      new THREE.Vector3(12, 0.5, runwayLength),
      {
        edgeColor: 0xff3bd4,
        baseColor: 0x09020b,
        bevelSize: 0.22,
        world,
      }
    );
    this.addObject(scene, start.mesh);
    if (start.body) this.addBody(start.body);
    if (start.lineMaterials) this.lineMaterials.push(...start.lineMaterials);

    const startLine = createTronBlock(
      new THREE.Vector3(this.origin.x, 0.29, START_LINE_Z),
      new THREE.Vector3(11.4, 0.06, 0.45),
      {
        edgeColor: 0xffd84a,
        baseColor: 0xffd84a,
        bevelSize: 0.02,
      }
    );
    this.addObject(scene, startLine.mesh);
    if (startLine.lineMaterials) this.lineMaterials.push(...startLine.lineMaterials);
  }

  private createCourseBatch(
    scene: THREE.Scene,
    world: RAPIER.World,
    startIndex: number,
    endIndex: number,
  ): void {
    for (let i = startIndex; i < endIndex; i++) {
      const lane = KARMA_LANE_CHART[i];
      const landingBeat = FIRST_LANDING_BEAT + i;
      const x = lane * LANE_SPACING;
      const y = TILE_RISE_PER_BEAT * (i + 1);
      const z = FIRST_TILE_Z - i * TILE_STRIDE;
      const edgeColor = i % 4 === 3 ? 0xffd84a : 0xff3bd4;
      const block = createTronBlock(
        new THREE.Vector3(this.origin.x + x, y, z),
        new THREE.Vector3(TILE_SIZE, 0.5, TILE_SIZE),
        {
          edgeColor,
          baseColor: i % 4 === 3 ? 0x0b0902 : 0x080209,
          bevelSize: 0.24,
          world,
        }
      );
      if (!block.body) continue;

      block.body.collider(0).setShape(new RAPIER.Cuboid(
        TILE_SIZE / 2 + INVISIBLE_LANDING_PADDING,
        0.25,
        TILE_SIZE / 2 + INVISIBLE_LANDING_PADDING,
      ));
      block.body.userData = { oneWayPlatformTopY: y + 0.25 };

      this.addObject(scene, block.mesh);
      this.addBody(block.body);
      if (block.lineMaterials) this.lineMaterials.push(...block.lineMaterials);
      const tile: RhythmTile = {
        index: i,
        lane,
        mesh: block.mesh,
        body: block.body,
        finalX: block.mesh.position.x,
        finalY: block.mesh.position.y,
        finalZ: block.mesh.position.z,
        appearanceOriginX: block.mesh.position.x,
        appearanceOriginY: block.mesh.position.y,
        appearanceOriginZ: block.mesh.position.z,
        appearanceOriginCaptured: false,
        appearanceArrivalVelocityX: 0,
        appearanceArrivalVelocityZ: -1,
        appearancePlannedTurnRadians: 0,
        travelBeatsFromPrevious: 1,
        songTimedBurst: false,
        burstAirStep: false,
        halfWidth: TILE_SIZE / 2,
        halfDepth: TILE_SIZE / 2,
        baseAppearanceBeat: landingBeat - 2,
        scheduledAppearanceBeat: null,
        positionLocked: false,
        enabled: false,
        arrivalVelocityX: 0,
        arrivalVelocityZ: -1,
        plannedTurnRadians: 0,
      };
      this.rhythmTiles.push(tile);
      this.regularRhythmTiles.push(tile);
      tile.mesh.visible = false;
      tile.mesh.position.y = tile.finalY - 5;
      tile.mesh.rotation.y = -Math.PI * 0.2;
      tile.mesh.scale.set(0.15, 0.05, 0.15);
      tile.body.setEnabled(false);
    }
  }

  private createBurstReserveTiles(scene: THREE.Scene, world: RAPIER.World): void {
    for (let i = 0; i < SONG_PLATFORM_BURST_EXTRA_TILE_COUNT; i++) {
      const index = KARMA_LANE_CHART.length + i;
      const y = TILE_RISE_PER_BEAT * (index + 1);
      const z = FIRST_TILE_Z - index * TILE_STRIDE;
      const block = createTronBlock(
        new THREE.Vector3(this.origin.x, y, z),
        new THREE.Vector3(TILE_SIZE, 0.5, TILE_SIZE),
        {
          edgeColor: 0x7cf6ff,
          baseColor: 0x031015,
          bevelSize: 0.24,
          world,
        },
      );
      if (!block.body) continue;

      block.body.collider(0).setShape(new RAPIER.Cuboid(
        TILE_SIZE / 2 + INVISIBLE_LANDING_PADDING,
        0.25,
        TILE_SIZE / 2 + INVISIBLE_LANDING_PADDING,
      ));
      block.body.userData = { oneWayPlatformTopY: y + 0.25 };
      this.addObject(scene, block.mesh);
      this.addBody(block.body);
      if (block.lineMaterials) this.lineMaterials.push(...block.lineMaterials);

      const tile: RhythmTile = {
        index,
        lane: 0,
        mesh: block.mesh,
        body: block.body,
        finalX: block.mesh.position.x,
        finalY: block.mesh.position.y,
        finalZ: block.mesh.position.z,
        appearanceOriginX: block.mesh.position.x,
        appearanceOriginY: block.mesh.position.y,
        appearanceOriginZ: block.mesh.position.z,
        appearanceOriginCaptured: false,
        appearanceArrivalVelocityX: 0,
        appearanceArrivalVelocityZ: -1,
        appearancePlannedTurnRadians: 0,
        travelBeatsFromPrevious: 1,
        songTimedBurst: false,
        burstAirStep: false,
        halfWidth: TILE_SIZE / 2,
        halfDepth: TILE_SIZE / 2,
        baseAppearanceBeat: FIRST_LANDING_BEAT + index - 2,
        scheduledAppearanceBeat: null,
        positionLocked: false,
        enabled: false,
        arrivalVelocityX: 0,
        arrivalVelocityZ: -1,
        plannedTurnRadians: 0,
      };
      this.rhythmTiles.push(tile);
      this.burstReserveTiles.push(tile);
      tile.mesh.visible = false;
      tile.mesh.position.y = tile.finalY - 5;
      tile.mesh.rotation.y = -Math.PI * 0.2;
      tile.mesh.scale.set(0.15, 0.05, 0.15);
      tile.body.setEnabled(false);
    }
  }

  private createFinish(scene: THREE.Scene, world: RAPIER.World): void {
    const finishY = TILE_RISE_PER_BEAT * (FINISH_TILE_INDEX + 1);
    const finishZ = FIRST_TILE_Z - FINISH_TILE_INDEX * TILE_STRIDE;
    const finish = createTronBlock(
      new THREE.Vector3(this.origin.x, finishY, finishZ),
      new THREE.Vector3(16, 0.5, 18),
      {
        edgeColor: 0xffd84a,
        baseColor: 0x0b0902,
        bevelSize: 0.3,
        world,
      }
    );
    this.addObject(scene, finish.mesh);
    if (finish.body) {
      finish.body.userData = { oneWayPlatformTopY: finishY + 0.25 };
      this.addBody(finish.body);
      const finishTile: RhythmTile = {
        index: FINISH_TILE_INDEX,
        lane: 0,
        mesh: finish.mesh,
        body: finish.body,
        finalX: finish.mesh.position.x,
        finalY: finish.mesh.position.y,
        finalZ: finish.mesh.position.z,
        appearanceOriginX: finish.mesh.position.x,
        appearanceOriginY: finish.mesh.position.y,
        appearanceOriginZ: finish.mesh.position.z,
        appearanceOriginCaptured: false,
        appearanceArrivalVelocityX: 0,
        appearanceArrivalVelocityZ: -1,
        appearancePlannedTurnRadians: 0,
        travelBeatsFromPrevious: 1,
        songTimedBurst: false,
        burstAirStep: false,
        halfWidth: 8,
        halfDepth: 9,
        baseAppearanceBeat: FIRST_LANDING_BEAT + FINISH_TILE_INDEX - 2,
        scheduledAppearanceBeat: null,
        positionLocked: false,
        enabled: false,
        arrivalVelocityX: 0,
        arrivalVelocityZ: -1,
        plannedTurnRadians: 0,
      };
      this.rhythmTiles.push(finishTile);
      this.finishTile = finishTile;
      finishTile.mesh.visible = false;
      finishTile.mesh.position.y = finishTile.finalY - 5;
      finishTile.mesh.rotation.y = -Math.PI * 0.2;
      finishTile.mesh.scale.set(0.15, 0.05, 0.15);
      finishTile.body.setEnabled(false);
    }
    if (finish.lineMaterials) this.lineMaterials.push(...finish.lineMaterials);
  }
}
