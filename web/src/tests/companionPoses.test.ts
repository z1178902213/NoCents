import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { companionPose, tones, type CompanionPrefs } from '../utils/companionPrefs';

it('每种性格的男女搭档都有独立的日常、说话和贴边插画', () => {
  const drawings = new Set<string>();
  for (const tone of Object.keys(tones) as CompanionPrefs['tone'][]) {
    for (const role of ['female', 'male'] as const) {
      for (const pose of ['idle', 'talk', 'peek'] as const) {
        const path = companionPose(role, tone, pose);
        const bytes = readFileSync(new URL(`../../public${path}`, import.meta.url));
        expect(bytes.toString('ascii', 8, 12), path).toBe('WEBP');
        const hash = createHash('sha256').update(bytes).digest('hex');
        expect(drawings.has(hash), path).toBe(false);
        drawings.add(hash);
      }
    }
  }
  expect(drawings.size).toBe(36);
});
