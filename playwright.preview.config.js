import { defineConfig } from '@playwright/test';
import base from './playwright.config.js';

// Exercise production chunks on a fresh server. The preview mode uses a project-local build directory.

export default defineConfig({
  ...base,
  webServer: {
    command: 'npx vite build --mode test-preview && npx vite preview --mode test-preview --port 5175 --strictPort',
    url: 'http://localhost:5175',
    reuseExistingServer: false,
    timeout: 180_000,
  },
});
