import { BotGuardClient, getChallenge } from 'bgutils-js/botguard'
import type { WebPoSignalOutput } from 'bgutils-js/shared-types'
import { buildURL, getHeaders } from 'bgutils-js/utils'
import { WebPoMinter } from 'bgutils-js/webpo'

const requestKey = 'O43z0dpjhgX20SCx4KAo'

type WebPoWindow = Window & {
  ReactNativeWebView: {
    postMessage: (value: string) => void
  }
  soriMintWebPo: (
    requestId: number,
    trackId: string,
    reuse?: boolean,
    bundleMs?: number,
  ) => Promise<void>
}

const browser = window as unknown as WebPoWindow

let retained:
  | {
      client: BotGuardClient
      minter: WebPoMinter
      expiresAt: number
      mintRefreshThreshold?: number
    }
  | undefined

async function mint(requestId: number, trackId: string, reuse = false, bundleMs?: number) {
  const timing: Record<string, number> = {}
  if (bundleMs !== undefined) timing.bundleMs = bundleMs
  let phaseStart = performance.now()
  const mark = (phase: string) => {
    const now = performance.now()
    timing[phase] = now - phaseStart
    phaseStart = now
  }
  const post = (payload: object) => {
    browser.ReactNativeWebView.postMessage(
      JSON.stringify({
        requestId,
        ...payload,
        timing,
      }),
    )
  }

  let client: BotGuardClient | undefined
  try {
    if (window.location.origin !== 'https://www.youtube.com') {
      throw new Error('Origen inesperado para la acreditación WebPO')
    }

    if (reuse && retained && retained.expiresAt - Date.now() > 30_000) {
      const token = await retained.minter.mint(trackId)
      post({
        token: Array.from(token),
        estimatedTtlSecs: Math.floor((retained.expiresAt - Date.now()) / 1000),
        mintRefreshThreshold: retained.mintRefreshThreshold,
        reusedMinter: true,
      })
      return
    }
    const previous = retained
    retained = undefined
    await previous?.client.shutdown().catch(() => undefined)
    post({
      stage: 'Solicitando acreditación WebPO',
    })
    mark('prepareMs')
    const challenge = await getChallenge({
      requestKey,
      fetchFunction: fetch.bind(window),
      useYouTubeAPI: true,
    })
    mark('challengeMs')
    if (!challenge.program || !challenge.globalName) {
      throw new Error('El proveedor no devolvió una acreditación inicial completa')
    }

    // Use the interpreter already loaded by the provider when available.
    // The provider document enforces Trusted Types for new script assignments.
    const vm = (window as unknown as Record<string, unknown>)[challenge.globalName]
    timing.interpreterReady = 0
    if (!vm || typeof vm !== 'object' || !('a' in vm)) {
      throw new Error('El contexto del proveedor no tiene disponible el intérprete de acreditación')
    }
    timing.interpreterReady = 1
    client = await BotGuardClient.create({
      program: challenge.program,
      globalName: challenge.globalName,
      globalObject: window,
    })

    mark('clientMs')
    const webPoSignalOutput: WebPoSignalOutput = []
    const snapshot = await client.snapshot({
      webPoSignalOutput,
    })
    mark('snapshotMs')
    const response = await fetch(buildURL('GenerateIT', true), {
      method: 'POST',
      headers: getHeaders(),
      body: JSON.stringify([
        requestKey,
        snapshot,
      ]),
    })
    if (!response.ok) throw new Error(`El proveedor rechazó WebPO (HTTP ${response.status})`)
    const [integrityToken, estimatedTtlSecs, mintRefreshThreshold, websafeFallbackToken] =
      (await response.json()) as [
        string,
        number,
        number,
        string?,
      ]
    mark('integrityMs')
    if (!integrityToken) throw new Error('No se recibió una acreditación WebPO')

    const minter = await WebPoMinter.create(
      {
        integrityToken,
        estimatedTtlSecs,
        mintRefreshThreshold,
        websafeFallbackToken,
      },
      webPoSignalOutput,
    )
    mark('minterMs')
    const token = await minter.mint(trackId)
    mark('mintMs')
    // Only the isolated native prototype opts into minter reuse. Every mint
    // still supplies its own content binding and the provider TTL is respected.
    if (reuse && client && Number.isFinite(estimatedTtlSecs) && estimatedTtlSecs > 30) {
      retained = {
        client,
        minter,
        expiresAt: Date.now() + Math.min(300, estimatedTtlSecs) * 1000,
        mintRefreshThreshold,
      }
      client = undefined
    }
    post({
      token: Array.from(token),
      estimatedTtlSecs,
      mintRefreshThreshold,
      reusedMinter: false,
    })
  } catch (error) {
    const previous = retained
    retained = undefined
    await previous?.client.shutdown().catch(() => undefined)
    post({
      error: error instanceof Error ? error.message : String(error),
    })
  } finally {
    await client?.shutdown().catch(() => undefined)
  }
}

// The same anonymous provider document can serve consecutive requests. Each
// request still obtains its own attestation bound to the selected track.
let previous = Promise.resolve()
browser.soriMintWebPo = (requestId, trackId, reuse, bundleMs) => {
  const operation = previous.then(() => mint(requestId, trackId, reuse, bundleMs))
  previous = operation.catch(() => undefined)
  return operation
}
