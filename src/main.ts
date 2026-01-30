import { Game } from './core/Game';

/**
 * Entry point - Initialize and start the game
 */
const game = new Game();
game.init().catch(console.error);
