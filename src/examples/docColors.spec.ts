import { describe, expect, it } from 'vitest';
import {
  DOC_COLORS_CSS,
  DOC_PALETTE_DARK,
  DOC_PALETTE_LIGHT,
  MIN_CONTRAST,
  contrastRatio,
  contrastWithWhite,
  docColor,
  relativeLuminance,
} from './docColors';

describe('docColor', () => {
  it('devuelve la variable CSS de 1 a 8', () => {
    expect(docColor(0)).toBe('var(--lab-doc-1)');
    expect(docColor(7)).toBe('var(--lab-doc-8)');
  });

  it('es módulo 8 y tolera negativos', () => {
    expect(docColor(8)).toBe('var(--lab-doc-1)');
    expect(docColor(10)).toBe('var(--lab-doc-3)');
    expect(docColor(-1)).toBe('var(--lab-doc-8)');
  });
});

describe('contraste', () => {
  it('luminancia de negro y blanco', () => {
    expect(relativeLuminance('#000000')).toBe(0);
    expect(relativeLuminance('#ffffff')).toBeCloseTo(1, 5);
  });

  it('ratio blanco/negro es 21', () => {
    expect(contrastRatio('#ffffff', '#000000')).toBeCloseTo(21, 5);
  });
});

describe('paleta', () => {
  it('tiene 8 colores por tema', () => {
    expect(DOC_PALETTE_LIGHT).toHaveLength(8);
    expect(DOC_PALETTE_DARK).toHaveLength(8);
  });

  it.each(DOC_PALETTE_LIGHT.map((hex, i) => [i + 1, hex] as const))(
    'claro %i (%s) cumple 4,5:1 con blanco',
    (_n, hex) => {
      expect(contrastWithWhite(hex)).toBeGreaterThanOrEqual(MIN_CONTRAST);
    },
  );

  it.each(DOC_PALETTE_DARK.map((hex, i) => [i + 1, hex] as const))(
    'oscuro %i (%s) cumple 4,5:1 con blanco',
    (_n, hex) => {
      expect(contrastWithWhite(hex)).toBeGreaterThanOrEqual(MIN_CONTRAST);
    },
  );

  it('el bloque CSS declara las 16 variables', () => {
    expect(DOC_COLORS_CSS.match(/--lab-doc-\d: #[0-9a-f]{6};/g)).toHaveLength(16);
    expect(DOC_COLORS_CSS).toContain('.dark {');
  });
});
