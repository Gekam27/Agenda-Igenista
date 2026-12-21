// copia di tidyDictation da src/ui/useDictation.ts (solo per prova con frasi sintetiche)
function tidyDictation(text) {
  const t = text
    .replace(/\s*\b(punto e virgola)\b/gi, ';')
    .replace(/\s*\b(virgola)\b/gi, ',')
    .replace(/\s*\b(due punti)\b/gi, ':')
    .replace(/\s*\b(punto)\b/gi, '.')
    .replace(/\s*\b(a capo|nuova riga)\b\s*/gi, '\n')
    .replace(/\s+([.,;:])/g, '$1')
    .replace(/[ \t]+/g, ' ')
    .trim()
  return t.replace(/(^|[.\n]\s*)([a-zà-ù])/g, (_, p, c) => p + c.toUpperCase())
}
for (const s of ['punto di contatto aperto tra 36 e 37', 'due punti di sanguinamento sul 16', 'sanguinamento in tre punti', 'messo a punto lo spazzolino', 'placca abbondante virgola sanguinamento punto'])
  console.log(JSON.stringify(s), '->', JSON.stringify(tidyDictation(s)))
