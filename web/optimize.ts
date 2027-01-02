// Made By Harsh Khatri (Harsh02709)
// This worker exists only for explicitly requested copies. No archive reader
// invokes it. The UI still holds every original until the user reviews the result.
import { optimizeDocument } from './documents'
import { optimizePhoto, type Photo } from './photos'
import { optimizeVideo } from './video'

export type Kind = Photo | 'video' | 'pdf' | 'pptx' | 'docx' | 'xlsx'
export type Request = { file: Blob; kind: Kind; quality: number }
export type Response =
  | {kind:'encoding'; fraction:number}
  | {kind:'candidate'; blob?:Blob; extension?:string}

async function convert({file, kind, quality}: Request): Promise<Response> {
  if (kind === 'video') {
    const result = await optimizeVideo(file, quality, fraction => {
      self.postMessage({kind:'encoding', fraction} satisfies Response)
    })
    return {kind:'candidate', ...result}
  }
  if (kind === 'jpeg' || kind === 'png' || kind === 'webp') {
    const blob = await optimizePhoto(file, kind, quality, false)
    return {kind:'candidate', blob, extension:kind === 'png' ? 'webp' : undefined}
  }
  const blob = await optimizeDocument(file, kind, quality, optimizePhoto)
  return {kind:'candidate', blob}
}

self.onmessage = ({data}: MessageEvent<Request>) => {
  convert(data).then(result => self.postMessage(result)).catch(() => {
    self.postMessage({kind:'candidate'} satisfies Response)
  })
}
