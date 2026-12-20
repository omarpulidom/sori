const result = await Bun.build({
  entrypoints: [
    'src/lib/diagnostics/webPoBrowser.ts',
  ],
  target: 'browser',
  format: 'iife',
})

if (!result.success || !result.outputs[0]) {
  throw new Error(result.logs.map((log) => log.message).join('\n'))
}

const script = await result.outputs[0].text()
await Bun.write(
  'src/lib/diagnostics/webPoBrowser.bundle.json',
  `${JSON.stringify(
    {
      script,
    },
    null,
    2,
  )}\n`,
)
