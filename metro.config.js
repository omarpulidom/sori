// Learn more https://docs.expo.io/guides/customizing-metro
const { execFileSync } = require('node:child_process')
const { join } = require('node:path')
const { getDefaultConfig } = require('expo/metro-config')

const { withNativeWind } = require('nativewind/metro')

// Build the generated WebView script before Metro resolves application modules.
execFileSync(
  'bun',
  [
    join(__dirname, 'scripts/build-webpo.mjs'),
  ],
  {
    cwd: __dirname,
    stdio: 'inherit',
  },
)

/** @type {import('expo/metro-config').MetroConfig} */

const config = getDefaultConfig(__dirname)

module.exports = withNativeWind(config, {
  input: './src/global.css',
})
