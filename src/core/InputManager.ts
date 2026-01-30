/**
 * InputManager - Handles keyboard, mouse input and pointer lock
 */
export class InputManager {
  private keys: Record<string, boolean> = {};
  private mouse = { x: 0, y: 0 };
  private _isLocked = false;

  get isLocked(): boolean {
    return this._isLocked;
  }

  get rotation(): { x: number; y: number } {
    return { x: this.mouse.x, y: this.mouse.y };
  }

  isKeyDown(code: string): boolean {
    return this.keys[code] ?? false;
  }

  setup(canvas: HTMLCanvasElement): void {

    window.addEventListener('keydown', (e) => {
      this.keys[e.code] = true;
    });

    window.addEventListener('keyup', (e) => {
      this.keys[e.code] = false;
    });

    window.addEventListener('mousemove', (e) => {
      if (this._isLocked) {
        this.mouse.x -= e.movementX * 0.002;
        this.mouse.y -= e.movementY * 0.002;
        this.mouse.y = Math.max(-Math.PI / 2, Math.min(Math.PI / 2, this.mouse.y));
      }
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
