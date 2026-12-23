import { expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  FormatInitializationMetadata,
  MediaHeader,
  NextRequestPolicy,
  SabrContextSendingPolicy,
  SabrContextUpdate,
  SabrRedirect,
  StreamProtectionStatus,
  UMPPartId,
  VideoPlaybackAbrRequest,
} from 'googlevideo/protos'
import { CompositeBuffer, UmpWriter } from 'googlevideo/ump'

const descriptor = {
  providerId: 'fixture-a',
  url: 'https://rr1---sn-fixture.googlevideo.com/videoplayback?mn=a,b&fvip=1&sig=a%2Bb',
  ustreamerConfig: 'AQIDBA==',
  poToken: 'CQgH',
  clientName: 67,
  clientVersion: '1.0-fixture',
  format: {
    itag: 140,
    lastModified: '123456789',
    xtags: 'fixture-format',
    mimeType: 'audio/mp4; codecs="mp4a.40.2"',
    durationMs: 30000,
    targetDurationSec: 10,
    bitrate: 128000,
    audioTrackId: 'original',
    isDrc: false,
    isVb: false,
    audioCodec: 1,
    spatialCapabilityBitmask: 0,
    numChannels: 2,
  },
}

const formatId = {
  itag: descriptor.format.itag,
  lastModified: descriptor.format.lastModified,
  xtags: descriptor.format.xtags,
}
const encodePart = (codec, data) => codec.encode(data).finish()

function box(type, payload) {
  const header = Buffer.alloc(8)
  header.writeUInt32BE(payload.length + 8)
  header.write(type, 4, 'ascii')
  return Buffer.concat([
    header,
    payload,
  ])
}

function fixtureInitialization() {
  const header = Buffer.alloc(48, 0x5a)
  header[0] = 0
  return Buffer.concat([
    box('ftyp', Buffer.from('M4A ')),
    box(
      'moov',
      Buffer.concat([
        box('mvhd', header),
        box('mvex', Buffer.alloc(0)),
      ]),
    ),
  ])
}

function fragment(number) {
  return Buffer.concat([
    box('moof', box('traf', box('tfhd', Buffer.alloc(4)))),
    box('mdat', Buffer.alloc(200 + number, number)),
  ])
}

function ump(parts) {
  const buffer = new CompositeBuffer()
  const writer = new UmpWriter(buffer)
  for (const [type, bytes] of parts) writer.write(type, bytes)
  return Buffer.concat(buffer.chunks)
}

function media(headerId, number, bytes, truncated = false) {
  const header = encodePart(MediaHeader, {
    headerId,
    videoId: descriptor.providerId,
    formatId,
    isInitializationSegment: number === 0,
    segmentNum: number,
    segmentLengthBytes: String(bytes.length + (truncated ? 1 : 0)),
    timeRange:
      number === 0
        ? undefined
        : {
            startTicks: String((number - 1) * 441000),
            durationTicks: '441000',
            timescale: 44100,
          },
  })
  return [
    [
      UMPPartId.MEDIA_HEADER,
      header,
    ],
    [
      UMPPartId.MEDIA,
      Buffer.concat([
        Buffer.from([
          headerId,
        ]),
        bytes.subarray(0, 3),
      ]),
    ],
    [
      UMPPartId.MEDIA,
      Buffer.concat([
        Buffer.from([
          headerId,
        ]),
        bytes.subarray(3),
      ]),
    ],
    [
      UMPPartId.MEDIA_END,
      Uint8Array.of(headerId),
    ],
  ]
}

function expectedRequest(position, elapsed, bandwidth, initialized = false) {
  return encodePart(VideoPlaybackAbrRequest, {
    clientAbrState: {
      playerTimeMs: String(position),
      audioTrackId: 'original',
      clientViewportIsFlexible: false,
      drcEnabled: false,
      enableVoiceBoost: false,
      mediaCapabilities: {
        videoFormatCapabilities: [],
        audioFormatCapabilities: [
          {
            audioCodec: 1,
            spatialCapabilityBitmask: 0,
            numChannels: 2,
          },
        ],
        hdrModeBitmask: 3,
      },
      elapsedWallTimeMs: String(elapsed),
      timeSinceLastActionMs: String(elapsed),
      timeSinceLastSeek: String(elapsed),
      bandwidthEstimate: String(bandwidth),
      visibility: 2,
      enableSabrHostFallback: true,
      supportsChangeType: false,
      enabledTrackTypesBitfield: 1,
    },
    initializationFormatIds: initialized
      ? [
          formatId,
        ]
      : [],
    bufferedRanges: initialized
      ? [
          {
            formatId,
            startTimeMs: '',
            durationMs: '20000',
            startSegmentIndex: 1,
            endSegmentIndex: 2,
            timeRange: {
              startTicks: '0',
              durationTicks: '20000',
              timescale: 1000,
            },
          },
        ]
      : [],
    videoPlaybackUstreamerConfig: Buffer.from(descriptor.ustreamerConfig, 'base64'),
    selectedAudioFormatIds: [
      formatId,
    ],
    selectedVideoFormatIds: [],
    selectedCaptionFormatIds: [],
    partialSegments: [],
    ssapPlaybackInfos: [],
    field1000: [],
    streamerContext: {
      clientInfo: {
        clientName: descriptor.clientName,
        clientVersion: descriptor.clientVersion,
      },
      poToken: Buffer.from(descriptor.poToken, 'base64'),
      playbackCookie: initialized ? Uint8Array.of(5, 6) : undefined,
      sabrContexts: initialized
        ? [
            {
              type: 9,
              value: Uint8Array.of(9, 8),
            },
          ]
        : [],
      unsentSabrContexts: initialized
        ? [
            7,
          ]
        : [],
    },
  })
}

const testSwift = process.platform === 'darwin' && Bun.which('swiftc') ? test : test.skip

testSwift(
  'native SABR matches googlevideo protobuf requests and UMP, retries confirmed fragments and cancels HTTP',
  () => {
    const directory = mkdtempSync(join(tmpdir(), 'sori-sabr-test-'))
    try {
      const initial = fixtureInitialization()
      const first = fragment(1)
      const second = fragment(2)
      const third = fragment(3)
      const response = ump([
        [
          UMPPartId.FORMAT_INITIALIZATION_METADATA,
          encodePart(FormatInitializationMetadata, {
            videoId: descriptor.providerId,
            formatId,
            mimeType: descriptor.format.mimeType,
            endTimeTicks: '1323000',
            endTimeTimescale: '44100',
            endSegmentNum: '3',
          }),
        ],
        [
          0x10000000,
          Buffer.alloc(300, 0xab),
        ],
        [
          UMPPartId.SABR_CONTEXT_UPDATE,
          encodePart(SabrContextUpdate, {
            type: 7,
            value: Uint8Array.of(1),
            sendByDefault: true,
          }),
        ],
        [
          UMPPartId.SABR_CONTEXT_UPDATE,
          encodePart(SabrContextUpdate, {
            type: 7,
            value: Uint8Array.of(2),
            writePolicy: 2,
          }),
        ],
        [
          UMPPartId.SABR_CONTEXT_UPDATE,
          encodePart(SabrContextUpdate, {
            type: 9,
            value: Uint8Array.of(9, 8),
          }),
        ],
        [
          UMPPartId.SABR_CONTEXT_SENDING_POLICY,
          encodePart(SabrContextSendingPolicy, {
            startPolicy: [
              9,
            ],
            stopPolicy: [
              7,
            ],
            discardPolicy: [],
          }),
        ],
        [
          UMPPartId.NEXT_REQUEST_POLICY,
          encodePart(NextRequestPolicy, {
            playbackCookie: Uint8Array.of(5, 6),
            backoffTimeMs: 0,
          }),
        ],
        [
          UMPPartId.STREAM_PROTECTION_STATUS,
          encodePart(StreamProtectionStatus, {
            status: 1,
          }),
        ],
        ...media(1, 0, initial),
        ...media(2, 1, first),
        ...media(3, 2, second),
        ...media(4, 3, third, true),
      ])
      const tail = ump([
        [
          UMPPartId.SABR_REDIRECT,
          encodePart(SabrRedirect, {
            url: 'https://rr2---sn-fixture.googlevideo.com/videoplayback',
          }),
        ],
        ...media(7, 3, third),
      ])
      const fixture = {
        descriptor,
        initial: initial.toString('base64'),
        first: first.toString('base64'),
        second: second.toString('base64'),
        third: third.toString('base64'),
        response: response.toString('base64'),
        tail: tail.toString('base64'),
        requestInitial: Buffer.from(expectedRequest(0, 0, 0)).toString('base64'),
        requestNext: Buffer.from(expectedRequest(20000, 3000, 16000, true)).toString('base64'),
      }
      const fixturePath = join(directory, 'fixture.json')
      writeFileSync(fixturePath, JSON.stringify(fixture))
      const binary = join(directory, 'sabr-test')
      const compile = Bun.spawnSync([
        'swiftc',
        '-module-cache-path',
        join(directory, 'module-cache'),
        'modules/sori-streaming/ios/SoriDiagnostics.swift',
        'modules/sori-streaming/ios/SoriAudioRegistry.swift',
        'modules/sori-streaming/ios/SoriSabrProtocol.swift',
        'modules/sori-streaming/ios/SoriSabrTransport.swift',
        'tests/native-sabr.swift',
        '-o',
        binary,
      ])
      if (compile.exitCode !== 0) throw new Error(compile.stderr.toString())
      const verified = join(directory, 'verified.txt')
      const result = Bun.spawnSync(
        [
          binary,
          fixturePath,
          verified,
        ],
        {
          stdout: 'pipe',
          stderr: 'pipe',
        },
      )
      if (result.exitCode !== 0 || !result.success) throw new Error(result.stderr.toString())
      const evidence = JSON.parse(readFileSync(verified, 'utf8'))
      expect(evidence.wireEquivalent).toBe(true)
      expect(evidence.confirmedSegments).toEqual([
        1,
        2,
        3,
      ])
      expect(evidence.cancelled).toBe(true)
      const retry = VideoPlaybackAbrRequest.decode(Buffer.from(evidence.retryRequest, 'base64'))
      expect(retry.clientAbrState.playerTimeMs).toBe('19999')
      expect(
        retry.bufferedRanges.map((range) => [
          range.startSegmentIndex,
          range.endSegmentIndex,
        ]),
      ).toEqual([
        [
          1,
          2,
        ],
      ])
      expect(retry.streamerContext.playbackCookie).toEqual(Uint8Array.of(5, 6))
    } finally {
      rmSync(directory, {
        recursive: true,
        force: true,
      })
    }
  },
  45000,
)
