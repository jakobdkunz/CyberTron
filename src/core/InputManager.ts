/**
 * InputManager - Handles keyboard, mouse input and pointer lock
 */
export class InputManager {
  private keys: Record<string, boolean> = {};
  private keysJustPressed: Record<string, boolean> = {};
  private mouse = { x: 0, y: 0 };
  private mouseButtons: Record<number, boolean> = {};
  private _isLocked = false;
  private _sensitivityMultiplier = 1.0;

  get isLocked(): boolean {
    return this._isLocked;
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

    canvas.addEventListener('click', () => {
      canvas.requestPointerLock();
    });

    document.addEventListener('pointerlockchange', () => {
      this._isLocked = document.pointerLockElement === canvas;
    });
  }

  setRotation(x: number, y: number): void {
    this.mouse.x = x;
    this.mouse.y = y;
  }
}
