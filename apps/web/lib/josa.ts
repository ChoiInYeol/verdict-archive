const HANGUL = 0xac00

/** A name with the particle its last sound asks for: 코스피가, S&P 500이, MTUM이. A number is read in Korean, a letter by its name, and a closing bracket not at all. */
export function josa(name: string, pair: "이/가" | "과/와" | "은/는" | "을/를"): string {
  const read = name.replace(/\)+$/, ""), last = read.charCodeAt(read.length - 1) - HANGUL
  const closed = last >= 0 ? last % 28 > 0 : /[013678LMNR]$/.test(read)
  return name + pair.split("/")[closed ? 0 : 1]
}
