const { withAndroidManifest, withDangerousMod, withInfoPlist } = require('expo/config-plugins')
const fs = require('node:fs')
const path = require('node:path')

module.exports = function withSoriStreaming(config) {
  config = withInfoPlist(config, (result) => {
    result.modResults.NSAppTransportSecurity = {
      ...result.modResults.NSAppTransportSecurity,
      NSAllowsLocalNetworking: true,
    }
    return result
  })
  config = withAndroidManifest(config, (result) => {
    result.modResults.manifest.application[0].$['android:networkSecurityConfig'] =
      '@xml/sori_network_security_config'
    return result
  })
  return withDangerousMod(config, [
    'android',
    async (result) => {
      const directory = path.join(result.modRequest.platformProjectRoot, 'app/src/main/res/xml')
      fs.mkdirSync(directory, {
        recursive: true,
      })
      fs.writeFileSync(
        path.join(directory, 'sori_network_security_config.xml'),
        '<?xml version="1.0" encoding="utf-8"?>\n<network-security-config><base-config cleartextTrafficPermitted="false" /><domain-config cleartextTrafficPermitted="true"><domain>127.0.0.1</domain></domain-config></network-security-config>\n',
      )
      // The development client also needs to reach Metro over a local HTTP connection.
      const debug = path.join(result.modRequest.platformProjectRoot, 'app/src/debug/res/xml')
      fs.mkdirSync(debug, {
        recursive: true,
      })
      fs.writeFileSync(
        path.join(debug, 'sori_network_security_config.xml'),
        '<?xml version="1.0" encoding="utf-8"?>\n<network-security-config><base-config cleartextTrafficPermitted="true" /></network-security-config>\n',
      )
      return result
    },
  ])
}
