// Reanimated 4.7 derives worklet dependencies on native, but these packages
// still pass arrays for web. Keep the web calls intact when Metro compiles them.
const dependencyArgument = new Map([
  [
    'useAnimatedStyle',
    1,
  ],
  [
    'useAnimatedProps',
    1,
  ],
  [
    'useAnimatedReaction',
    2,
  ],
  [
    'useAnimatedScrollHandler',
    1,
  ],
  [
    'useDerivedValue',
    1,
  ],
])

function referenceName(node) {
  return node.type === 'MemberExpression' ? node.property.name : node.name
}

module.exports = function nativeDependencyCompat({ types: t }) {
  return {
    name: 'sori-native-dependency-compat',
    visitor: {
      Program(path, { filename, file }) {
        const platform = file.opts.caller?.platform
        if (platform !== 'ios' && platform !== 'android') return

        const modulePath = filename?.replaceAll('\\', '/') ?? ''
        const reanimatedConsumer =
          modulePath.includes('/node_modules/@gorhom/bottom-sheet/') ||
          modulePath.includes('/node_modules/@legendapp/list/') ||
          /\/node_modules\/react-native-css-interop\/(src|dist)\/runtime\/native\/render-component\.[jt]sx?$/.test(
            modulePath,
          )
        const nativeWindRegistry =
          /\/node_modules\/react-native-css-interop\/(src|dist)\/runtime\/components\.[jt]s$/.test(
            modulePath,
          )

        if (reanimatedConsumer) {
          path.traverse({
            CallExpression({ node }) {
              const callee = t.isSequenceExpression(node.callee)
                ? node.callee.expressions.at(-1)
                : node.callee
              const index = dependencyArgument.get(referenceName(callee))
              if (index === undefined || !t.isArrayExpression(node.arguments[index])) return

              if (node.arguments.length === index + 1) node.arguments.pop()
              else node.arguments[index] = t.unaryExpression('void', t.numericLiteral(0))
            },
          })
        }

        if (nativeWindRegistry) {
          // NativeWind reads React Native's deprecated export during registration,
          // even when the app uses its own artwork component.
          path.traverse({
            ImportSpecifier(specifier) {
              if (
                specifier.parent.source.value === 'react-native' &&
                specifier.node.imported.name === 'ImageBackground'
              )
                specifier.remove()
            },
            ExpressionStatement(statement) {
              const call = statement.node.expression
              if (
                t.isCallExpression(call) &&
                call.arguments[0] &&
                referenceName(call.arguments[0]) === 'ImageBackground'
              )
                statement.remove()
            },
          })
        }
      },
    },
  }
}
