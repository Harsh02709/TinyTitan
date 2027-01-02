// Only called by the local worker after the user opts into smaller video copies.
import {
  BufferSource, Conversion, Input, type InputTrack, Logging, LogLevel, MATROSKA,
  MP4, Mp4OutputFormat, Output, Quality, QTFF, StreamTarget, WEBM, WebMOutputFormat,
} from 'mediabunny'

const formats = [MP4, QTFF, WEBM, MATROSKA]
const maxBytes = 64 * 1024 * 1024
const maxSeconds = 300

// The demuxer only exposes video and audio. Count *all* track declarations
// independently so a subtitle or disabled track can't silently disappear.
function trackCount(data: DataView) {
  let count = 0, budget = 32768
  function boxes(start: number, end: number, movie: boolean) {
    for (let pos = start; pos < end;) {
      if (!budget--) throw Error()
      let size = data.getUint32(pos), header = 8
      const id = data.getUint32(pos + 4)
      if (size === 1) {
        header = 16
        size = Number(data.getBigUint64(pos + 8))
      } else if (!size) size = end - pos
      if (size < header || size > end - pos) throw Error()
      if (!movie && id === 0x6d6f6f76) boxes(pos + header, pos + size, true) // moov
      if (movie && id === 0x7472616b) count++ // trak
      pos += size
    }
  }
  function elements(pos: number, end: number, depth: number) {
    function vint(id: boolean) {
      const first = data.getUint8(pos++)
      const length = Math.clz32(first) - 23
      if (length > (id ? 4 : 8)) throw Error()
      let value = id ? first : first & (255 >> length)
      for (let i = 1; i < length; ++i) value = value * 256 + data.getUint8(pos++)
      return value
    }
    while (pos < end) {
      if (!budget--) throw Error()
      const id = vint(true), size = vint(false)
      if (size > end - pos) throw Error()
      if ((depth === 0 && id === 0x18538067) || (depth === 1 && id === 0x1654ae6b)) {
        elements(pos, pos + size, depth + 1) // Segment, Tracks
      }
      if (depth === 2 && id === 0xae) count++ // TrackEntry
      if (depth === 1 && id === 0x1941a469) throw Error() // Attachments
      pos += size
    }
  }
  if (data.getUint32(0) === 0x1a45dfa3) elements(0, data.byteLength, 0)
  else boxes(0, data.byteLength, false)
  return count
}

async function sameTiming(before: InputTrack, after: InputTrack) {
  // Allow frame rounding and codec priming, but reject missing or truncated tracks.
  const length = await before.computeDuration()
  const tolerance = Math.min(0.08, length * 0.05)
  return Math.abs(length - await after.computeDuration()) <= tolerance &&
    Math.abs(await before.getFirstTimestamp() - await after.getFirstTimestamp()) <= tolerance
}

export async function optimizeVideo(file: Blob, quality: number, progress: (fraction: number) => void):
  Promise<{ blob: Blob; extension: 'mp4' | 'webm' } | undefined> {
  if (typeof VideoEncoder === 'undefined' || typeof VideoDecoder === 'undefined' ||
      file.size < 16 || file.size > maxBytes || !(quality >= 0 && quality <= 1)) return
  Logging.level = LogLevel.Silent
  let input: Input | undefined, check: Input | undefined
  try {
    const bytes = await file.arrayBuffer()
    const count = trackCount(new DataView(bytes))
    if (count !== 1 && count !== 2) return
    input = new Input({ formats, source:new BufferSource(bytes) })
    const [video, extra] = await input.getVideoTracks()
    const [audio] = await input.getAudioTracks()
    if (!video || extra || count !== (audio ? 2 : 1)) return
    const width = await video.getDisplayWidth(), height = await video.getDisplayHeight()
    if (Math.min(width, height) < 16 || Math.max(width, height) > 4096 ||
        width * height > 3840 * 2160 || await video.getCodedWidth() * await video.getCodedHeight() > 3840 * 2160 ||
        await video.canBeTransparent() || await video.hasHighDynamicRange()) return
    const duration = await input.computeDuration()
    if (!(duration > 0 && duration <= maxSeconds) ||
        audio && (await audio.getNumberOfChannels() > 2 || !await audio.getCodec())) return
    const stats = await video.computePacketStats(18001)
    if (!stats.packetCount || stats.packetCount > 18000 || stats.averagePacketRate > 61) return

    // Keep native display dimensions, motion and track timings. The slider
    // varies the target bitrate relative to both source bitrate and pixel rate.
    const bitsPerPixel = 0.025 + 0.105 * quality ** 2
    const bitrate = Math.round(Math.min(stats.averageBitrate * (0.25 + 0.65 * quality),
      width * height * stats.averagePacketRate * bitsPerPixel))
    if (!Number.isFinite(bitrate) || bitrate < 24000) return
    const audioCodec = await audio?.getCodec()
    // Copy the original audio where the container permits it.
    const options = audioCodec === 'opus' || audioCodec === 'vorbis' ? ['webm'] as const : ['mp4', 'webm'] as const
    const outputBytes = new Uint8Array(file.size)
    for (const extension of options) {
      const mp4 = extension === 'mp4'
      let length = 0
      const target = new StreamTarget(new WritableStream({
        write({ data, position }) {
          const end = position + data.byteLength
          if (end >= file.size) throw Error()
          outputBytes.set(data, position)
          length = Math.max(length, end)
        },
      }))
      const format = mp4 ? new Mp4OutputFormat({ fastStart:false }) : new WebMOutputFormat()
      const output = new Output({ format, target })
      const conversion = await Conversion.init({
        input, output, showWarnings:false, tags:{},
        video:{ codec:mp4 ? 'avc' : 'vp9', quality:new Quality({ bitrate }), forceTranscode:true },
        audio:{ codec:mp4 ? 'aac' : audioCodec === 'vorbis' ? 'vorbis' : 'opus' },
      })
      if (!conversion.isValid || conversion.discardedTracks.length || conversion.utilizedTracks.length !== count) continue
      conversion.onProgress = progress
      await conversion.execute()
      if (!length) return
      const data = outputBytes.subarray(0, length)
      check = new Input({ formats, source:new BufferSource(data) })
      const [picture] = await check.getVideoTracks()
      const [sound] = await check.getAudioTracks()
      if (!picture || !!sound !== !!audio || (await check.getTracks()).length !== count ||
          await picture.getDisplayWidth() !== width || await picture.getDisplayHeight() !== height ||
          !await sameTiming(video, picture) || (await picture.computePacketStats(18001)).packetCount !== stats.packetCount ||
          !await picture.canDecode()) return
      if (audio && (!await sameTiming(audio, sound) || !await sound.canDecode() ||
          await audio.getNumberOfChannels() !== await sound.getNumberOfChannels())) return
      return { blob:new Blob([data], { type:'video/' + extension }), extension }
    }
  } catch {
    // No usable copy. The caller always retains the original.
  } finally {
    input?.dispose()
    check?.dispose()
  }
}
