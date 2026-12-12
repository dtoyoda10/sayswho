import { defineConfig } from 'vitest/config';

// Reports print local clock times; the suite pins the zone so expected output is the same on every machine.
process.env.TZ = 'UTC';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    testTimeout: 20_000,
  },
});
