import { fileURLToPath } from 'node:url'

const entrypoint = fileURLToPath(new URL('../src/lib/audio/webPoBrowser.ts', import.meta.url))
const output = fileURLToPath(new URL('../src/lib/audio/webPoBrowser.bundle.json', import.meta.url))

const result = await Bun.build({
  entrypoints: [
    entrypoint,
  ],
  target: 'browser',
  format: 'iife',
})

if (!result.success || !result.outputs[0]) {
  throw new Error(result.logs.map((log) => log.message).join('\n'))
}

const script = await result.outputs[0].text()
const generated = `${JSON.stringify(
  {
    script,
  },
  null,
  2,
)}\n`
const bundle = Bun.file(output)
if (!(await bundle.exists()) || (await bundle.text()) !== generated) {
  await Bun.write(output, generated)
}
