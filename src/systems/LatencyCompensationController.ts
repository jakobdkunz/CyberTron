/** Shared runtime setting for every rhythm/audio presentation clock. */
export class LatencyCompensationController {
  private enabled = true;

  constructor() {
    window.addEventListener('keydown', this.handleKeyDown);
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  apply(rawContextTime: number, pipelineLatencySeconds: number): number {
    return this.enabled
      ? rawContextTime - pipelineLatencySeconds
      : rawContextTime;
  }

  private readonly handleKeyDown = (event: KeyboardEvent): void => {
    if (event.repeat || event.code !== 'KeyK') return;
    event.preventDefault();
    this.enabled = !this.enabled;
  };
}
