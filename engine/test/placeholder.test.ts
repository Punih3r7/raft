import { describe, expect, it } from 'vitest';
import { ENGINE_PLACEHOLDER } from '../src/placeholder';

describe('engine package placeholder', () => {
  it('exposes the placeholder export', () => {
    expect(ENGINE_PLACEHOLDER).toBe(true);
  });
});
