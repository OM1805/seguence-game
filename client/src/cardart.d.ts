export type CoinStyle = 'gold' | 'silver' | 'classic' | 'lotus';

export declare const CardArt: {
  /** SVG for a card: 'hand' is a portrait card, 'cell' a square board space. */
  svg(card: string, shape: 'hand' | 'cell'): string;
  /** SVG for a free corner: a round coin with the four suits. */
  coin(style?: CoinStyle): string;
  /** SVG for the back of a card (draw pile). */
  back(): string;
};
