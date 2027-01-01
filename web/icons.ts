const paths = {
  compress: 'M5 3h14v18H5z M12 3v2m0 3v1m0 3v1m-1.5 3h3v2h-3z',
  extract: 'M3 10v10h18V10M3 10l3-4h2m13 4-3-4h-2M12 13V2m-4 4 4-4 4 4',
  benchmark: 'M3 18a10 10 0 1 1 18 0H3z M11 15l6-7 M7 11l-1-1m6-3V5',
  help: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0 M9 9a3 3 0 1 1 4 3q-1 .4-1 2 M12 17h.01',
  folder: 'M2 7V5q0-1 1-1h6l3 3h9q1 0 1 1v10q0 2-2 2H4q-2 0-2-2V7z',
  parts: 'M3 4h5v16H3zM11 4h4v16h-4zM18 4h3v16h-3z',
  plus: 'M12 4v16M4 12h16',
  file: 'M5 3h9l5 5v13H5zM14 3v5h5M8 12h8m-8 4h5',
  moon: 'M20.8 14A9 9 0 0 1 10 3.2 9 9 0 1 0 20.8 14z',
  sun: 'M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0M12 1v2m0 18v2M1 12h2m18 0h2M4 4l1.5 1.5m13 13L20 20M4 20l1.5-1.5m13-13L20 4',
  shield: 'M12 2 4 5v6q0 7 8 11 8-4 8-11V5zM8.5 12l2.5 2.5 5-5',
  sample: 'M9 3h6m-5 0v7L4 19q-1 2 2 2h12q3 0 2-2l-6-9V3M8 14h8',
  close: 'm6 6 12 12M6 18 18 6',
  down: 'M12 2v13m-5-5 5 5 5-5M3 15v5h18v-5',
  arrow: 'M3 12h18m-7-7 7 7-7 7',
  check: 'M4 12l5 5L20 6',
}
export function icon(name: keyof typeof paths) {
  return `<svg aria-hidden="true" viewBox="0 0 24 24"><path d="${paths[name]}"/></svg>`
}
