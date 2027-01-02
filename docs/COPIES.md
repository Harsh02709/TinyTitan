# Smaller copies before archiving

For backups, keep **Preserve original quality** on. Both archive formats
then restore the original file bytes. JPEG, video and Office files often
already use compression. Repacking them can save little, and archive
headers can make a small file larger. There is no fixed savings percentage.

For sharing, you can trade quality for size on supported files.

1. Add files in **Compress**. Turn off **Preserve original quality**.
2. Choose a quality target from 40 to 95. Lower values favor smaller files.
   The target guides image quality or video bitrate. Actual savings vary.
3. Review the proposed changes. Check pictures and sound. For a document,
   download the copy and open it in the application you use. Keep your
   originals separately. Copies can lose detail, metadata or compatibility.
4. Choose **Fast** or **Balanced** for a specific format. Choose
   [Maximum](DISK.md#maximum) to compare ZIP and .harsh on the same inputs.
   Compression verifies the selected copies and any unchanged originals.
   Extraction cannot recreate information discarded during conversion.

## What can change

| Input | Copy and limits |
| --- | --- |
| JPEG, PNG, WebP | [Photos](../web/photos.ts) use the browser's image decoder and canvas. Standalone PNG can become WebP. JPEG and WebP retain their type. The worker checks decoded dimensions and skips animated PNG and WebP. Limit 24 MiB, 8,192 pixels per side and 16,777,216 pixels total. |
| MP4, MOV, MKV, WebM | [Video](../web/video.ts) uses Mediabunny and WebCodecs to make MP4 or WebM. Limit 64 MiB, five minutes, 18,000 video packets and 3,840 × 2,160 pixels in area. Use one SDR video track and at most one mono or stereo audio track. Additional tracks such as subtitles cause a skip. Encoders depend on the device and browser. |
| PDF | [Document processing](../web/documents.ts) uses pdf-lib to compact supported PDF 1.x files with a single classic cross-reference table. It can re-encode simple RGB JPEGs. Limit 16 MiB and 1,024 pages. Forms, signatures, encryption and many complex structures are skipped. |
| PPTX, DOCX, XLSX | The worker checks the package type, repacks the ZIP and can re-encode embedded JPEG, PNG or WebP images in the same format. It retains XML and relationships. Limit 16 MiB, 1,024 entries and 32 MiB expanded. Legacy PPT, DOC and XLS files stay unchanged. |

[File selection](../web/copies.ts) uses extensions to find candidates.
The [worker](../web/optimize.ts) handles one file at a time, considering
up to 128 candidates within a 256 MiB input budget. Each supported
document can have up to 64 images considered. Unsupported files, failed
conversions, name conflicts and copies that fail to shrink keep their
original bytes. Everything runs locally.

## Checks

TinyTitan decodes a smaller photo again. It reopens videos to check track
counts, timing, display dimensions, video packet count and audio channels.
It reopens rewritten PDFs to compare the page count, objects and streams.
Rebuilt Office packages go through a full ZIP round trip. These checks
cannot establish visual quality or verify every application feature.

After the [development setup](../README.md#develop-and-test), run
`npm test` for document and archive checks. With Chromium, FFmpeg
(libvpx-vp9 and libopus) and ffprobe installed, run
`node scripts/check-video.mjs` to convert a two-second test clip,
check the decoded frames and audio, and confirm a captioned input stays
unchanged.
