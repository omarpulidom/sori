module.exports = (api) => {
  api.cache(true)
  return {
    plugins: [
      './babel/native-dependency-compat',
    ],
    presets: [
      [
        'babel-preset-expo',
        {
          jsxImportSource: 'nativewind',
        },
      ],
      'nativewind/babel',
    ],
  }
}
