import { strongTitleMatch, titlesOverlap } from '../src/adapters/titles';

describe('strongTitleMatch', () => {
  it('accepts an exact title, including generic words', () => {
    expect(strongTitleMatch('A Game', 'A Game')).toBe(true);
    expect(strongTitleMatch('StarCraft: The Board Game', 'Starcraft: El Juego de Mesa')).toBe(
      true,
    );
  });

  it('rejects a one-word overlap with a different game', () => {
    expect(strongTitleMatch('Quest', 'Warhammer Quest: The Adventure Card Game')).toBe(
      false,
    );
    expect(strongTitleMatch('Quest', 'Minna de Quest')).toBe(false);
    expect(strongTitleMatch('Quest', 'Devir Quest - Juego De Mesa')).toBe(false);
  });

  it('keeps the looser overlap helper for non-cover fields', () => {
    expect(titlesOverlap('Quest', 'Warhammer Quest: The Adventure Card Game')).toBe(true);
  });
});
