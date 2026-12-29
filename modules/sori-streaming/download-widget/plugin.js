const { withXcodeProject } = require('expo/config-plugins')

const name = 'SoriDownloadWidget'
const folder = '../modules/sori-streaming/download-widget'

module.exports = function withDownloadWidget(config) {
  const bundleIdentifier = `${config.ios.bundleIdentifier}.downloads`
  config.extra ??= {}
  config.extra.eas ??= {}
  const eas = config.extra.eas
  eas.build ??= {}
  eas.build.experimental ??= {}
  eas.build.experimental.ios ??= {}
  eas.build.experimental.ios.appExtensions ??= []
  const extensions = eas.build.experimental.ios.appExtensions
  if (!extensions.some((entry) => entry.targetName === name)) {
    extensions.push({
      targetName: name,
      bundleIdentifier,
    })
  }
  return withXcodeProject(config, (result) => {
    const project = result.modResults
    const objects = project.hash.project.objects
    let target = Object.values(objects.PBXNativeTarget).find(
      (entry) => entry.name === name || entry.name === `"${name}"`,
    )
    if (!target) {
      objects.PBXTargetDependency ??= {}
      objects.PBXContainerItemProxy ??= {}
      const extension = project.addTarget(name, 'app_extension', name, bundleIdentifier)
      target = extension.pbxNativeTarget
      project.addBuildPhase([], 'PBXSourcesBuildPhase', 'Sources', extension.uuid)
      const group = project.addPbxGroup([], name, '../modules/sori-streaming')
      project.addToPbxGroup(group.uuid, project.getFirstProject().firstProject.mainGroup)
      for (const file of [
        'ios/SoriDownloadAttributes.swift',
        'download-widget/SoriDownloadWidget.swift',
      ]) {
        project.addSourceFile(
          file,
          {
            target: extension.uuid,
          },
          group.uuid,
        )
      }
      // Embed before scripts that consume the assembled app bundle.
      const phases = project.getFirstTarget().firstTarget.buildPhases
      const embed = phases.findIndex((phase) => phase.comment === 'Copy Files')
      const resources = phases.findIndex((phase) => phase.comment === 'Resources')
      if (embed > resources && resources >= 0)
        phases.splice(resources + 1, 0, ...phases.splice(embed, 1))
    }
    if (!target.buildPhases.some((phase) => phase.comment === 'Resources')) {
      const targetId = Object.keys(objects.PBXNativeTarget).find(
        (id) => objects.PBXNativeTarget[id] === target,
      )
      project.addBuildPhase(
        [
          '../src/assets/appIcons/icon-gray.png',
        ],
        'PBXResourcesBuildPhase',
        'Resources',
        targetId,
      )
    }
    const list = objects.XCConfigurationList[target.buildConfigurationList]
    for (const entry of list.buildConfigurations) {
      Object.assign(objects.XCBuildConfiguration[entry.value].buildSettings, {
        APPLICATION_EXTENSION_API_ONLY: 'YES',
        CODE_SIGN_STYLE: 'Automatic',
        CURRENT_PROJECT_VERSION: config.ios.buildNumber,
        DEVELOPMENT_TEAM: config.ios.appleTeamId,
        INFOPLIST_FILE: `"${folder}/Info.plist"`,
        IPHONEOS_DEPLOYMENT_TARGET: '16.4',
        MARKETING_VERSION: config.version,
        PRODUCT_BUNDLE_IDENTIFIER: `"${bundleIdentifier}"`,
        SWIFT_VERSION: '5.0',
        TARGETED_DEVICE_FAMILY: '"1,2"',
      })
    }
    return result
  })
}
