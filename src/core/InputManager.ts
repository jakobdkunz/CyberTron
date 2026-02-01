/**
 * InputManager - Handles keyboard, mouse input and pointer lock
 */
export class InputManager {
  private keys: Record<string, boolean> = {};
  private keysJustPressed: Record<string, boolean> = {};
  private mouse = { x: 0, y: 0 };
  private mouseButtons: Record<number, boolean> = {};
  private _isLocked = false;
  private _wasJustUnlocked = false; // True for one frame after pointer lock is lost
  private _wasJustLocked = false; // True for one frame after pointer lock is acquired
  private _sensitivityMultiplier = 1.0;
  private canvas: HTMLCanvasElement | null = null;
  private _autoLockOnClick = true; // Whether clicking canvas should request pointer lock

  get isLocked(): boolean {
    return this._isLocked;
  }

  /**
   * Returns true only on the first check after pointer lock was lost
   * Useful for detecting ESC press since browser exits lock before key event
   */
  wasJustUnlocked(): boolean {
    if (this._wasJustUnlocked) {
      this._wasJustUnlocked = false;
      return true;
    }
    return false;
  }

  /**
   * Returns true only on the first check after pointer lock was acquired
   */
  wasJustLocked(): boolean {
    if (this._wasJustLocked) {
      this._wasJustLocked = false;
      return true;
    }
    return false;
  }

  /**
   * Enable or disable automatic pointer lock on canvas click
   */
  setAutoLockOnClick(enabled: boolean): void {
    this._autoLockOnClick = enabled;
  }

  /**
   * Request pointer lock on the canvas
   */
  requestPointerLock(): void {
    if (this.canvas) {
      this.canvas.requestPointerLock().catch(() => {
        // Ignore errors - can fail if user exits lock before request completes
      });
    }
  }

  /**
   * Release pointer lock
   */
  exitPointerLock(): void {
    if (document.pointerLockElement) {
      document.exitPointerLock();
    }
  }

  get rotation(): { x: number; y: number } {
    return { x: this.mouse.x, y: this.mouse.y };
  }
  
  setSensitivityMultiplier(multiplier: number): void {
    this._sensitivityMultiplier = multiplier;
  }

  isKeyDown(code: string): boolean {
    return this.keys[code] ?? false;
  }

  /**
   * Returns true only on the first frame a key is pressed
   * Call this in update loop - it auto-clears after being read
   */
  wasKeyJustPressed(code: string): boolean {
    if (this.keysJustPressed[code]) {
      this.keysJustPressed[code] = false;
      return true;
    }
    return false;
  }

  isMouseButtonDown(button: number): boolean {
    return this.mouseButtons[button] ?? false;
  }

  // Convenience methods
  isLeftMouseDown(): boolean {
    return this.isMouseButtonDown(0);
  }

  isRightMouseDown(): boolean {
    return this.isMouseButtonDown(2);
  }

  setup(canvas: HTMLCanvasElement): void {
    window.addEventListener('keydown', (e) => {
      if (!this.keys[e.code]) {
        this.keysJustPressed[e.code] = true;
      }
      this.keys[e.code] = true;
    });

    window.addEventListener('keyup', (e) => {
      this.keys[e.code] = false;
    });

    window.addEventListener('mousemove', (e) => {
      if (this._isLocked) {
        const sensitivity = 0.002 * this._sensitivityMultiplier;
        this.mouse.x -= e.movementX * sensitivity;
        this.mouse.y -= e.movementY * sensitivity;
        this.mouse.y = Math.max(-Math.PI / 2, Math.min(Math.PI / 2, this.mouse.y));
      }
    });

    window.addEventListener('mousedown', (e) => {
      this.mouseButtons[e.button] = true;
    });

    window.addEventListener('mouseup', (e) => {
      this.mouseButtons[e.button] = false;
    });

    // Prevent context menu on right-click
    canvas.addEventListener('contextmenu', (e) => {
      e.preventDefault();
    });

    // Store canvas reference for manual pointer lock control
    this.canvas = canvas;

    canvas.addEventListener('click', () => {
      if (this._autoLockOnClick) {
        canvas.requestPointerLock().catch(() => {
          // Ignore - browser may have ~1s cooldown after ESC
        });
      }
    });

    document.addEventListener('pointerlockchange', () => {
      const wasLocked = this._isLocked;
      this._isLocked = document.pointerLockElement === canvas;
      // Track when we just lost the lock (e.g., user pressed ESC)
      if (wasLocked && !this._isLocked) {
        this._wasJustUnlocked = true;
      }
      // Track when we just acquired the lock
      if (!wasLocked && this._isLocked) {
        this._wasJustLocked = true;
      }
    });
  }

  setRotation(x: number, y: number): void {
    this.mouse.x = x;
    this.mouse.y = y;
  }
}
