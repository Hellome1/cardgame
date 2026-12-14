import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // 引擎测试不依赖 DOM（window/document 在引擎内均有 typeof 守卫）
    environment: 'node',
    include: ['src/**/*.test.ts'],
    // 引擎内部用 setTimeout 推进 AI/座位顺序流程，测试需要真实等待
    testTimeout: 30000,
    hookTimeout: 30000,
  },
});
