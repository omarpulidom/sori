import { BotGuardClient, getChallenge } from 'bgutils-js/botguard'
import type { WebPoSignalOutput } from 'bgutils-js/shared-types'
import { buildURL, getHeaders } from 'bgutils-js/utils'
import { WebPoMinter } from 'bgutils-js/webpo'

const requestKey = 'O43z0dpjhgX20SCx4KAo'

type WebPoWindow = Window & {
  ReactNativeWebView: {
    postMessage: (value: string) => void
  }
  soriMintWebPo: (requestId: number, trackId: string) => Promise<void>
}

const browser = window as unknown as WebPoWindow

async function mint(requestId: number, trackId: string) {
  const post = (payload: object) => {
    browser.ReactNativeWebView.postMessage(
      JSON.stringify({
        requestId,
        ...payload,
      }),
    )
  }

  let client: BotGuardClient | undefined
  try {
    if (window.location.origin !== 'https://www.youtube.com') {
      throw new Error('Origen inesperado para la acreditación WebPO')
    }

    post({
      stage: 'Solicitando acreditación WebPO',
    })
    const challenge = await getChallenge({
      requestKey,
      fetchFunction: fetch.bind(window),
      useYouTubeAPI: true,
    })
    if (!challenge.program || !challenge.globalName) {
      throw new Error('El proveedor no devolvió una acreditación inicial completa')
    }

    // Use the interpreter already loaded by the provider when available.
    // The provider document enforces Trusted Types for new script assignments.
    const vm = (window as unknown as Record<string, unknown>)[challenge.globalName]
    if (!vm || typeof vm !== 'object' || !('a' in vm)) {
      throw new Error('El contexto del proveedor no tiene disponible el intérprete de acreditación')
    }
    client = await BotGuardClient.create({
      program: challenge.program,
      globalName: challenge.globalName,
      globalObject: window,
    })

    const webPoSignalOutput: WebPoSignalOutput = []
    const snapshot = await client.snapshot({
      webPoSignalOutput,
    })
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
    const token = await minter.mint(trackId)
    post({
      token: Array.from(token),
      estimatedTtlSecs,
      mintRefreshThreshold,
    })
  } catch (error) {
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
browser.soriMintWebPo = (requestId, trackId) => {
  const operation = previous.then(() => mint(requestId, trackId))
  previous = operation.catch(() => undefined)
  return operation
}
