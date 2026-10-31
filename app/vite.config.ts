// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 REQ-0023 REQ-0036 ARC-0012 IMP-0012
import { defineConfig } from 'vite'
// trace: REQ-0040
import react from '@vitejs/plugin-react'
import { registryCheck } from './src/registry-check'

export default defineConfig({
  plugins: [react(), registryCheck()],
  server: { fs: { allow: ['.', '../capsuleer-schemas', '../target/wasm32-unknown-unknown/release'] } },
  test: { environment: 'jsdom', setupFiles: ['./test-setup.mjs'], bail: 1 },
})
