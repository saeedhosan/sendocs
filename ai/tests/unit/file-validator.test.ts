import { readFileSync } from 'node:fs'

import { zipSync } from 'fflate'
import { describe, expect, it } from 'vitest'

import { isValidFile, maxFileBytes, maxZipEntries } from '../../app/services/file-validator.js'

const pdf = 'application/pdf'
const docx = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
const xlsx = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
const text = (value: string): Uint8Array => new TextEncoder().encode(value)

function fixture(name: string): Uint8Array {
  return new Uint8Array(readFileSync(new URL(`../fixtures/${name}`, import.meta.url)))
}

describe('isValidFile', () => {
  it.each([
    ['sample.pdf', pdf],
    ['sample.docx', docx],
    ['sample.xlsx', xlsx],
  ])('accepts %s', (name, type) => {
    expect(isValidFile(fixture(name), type)).toBe(true)
  })

  it('accepts UTF-8 text and CSV', () => {
    expect(isValidFile(text('Rent: 1 200 ৳'), 'text/plain')).toBe(true)
    expect(isValidFile(text('a,b\n1,2'), 'text/csv')).toBe(true)
  })

  it.each([
    ['a DOCX declared as PDF', 'sample.docx', pdf],
    ['a PDF declared as DOCX', 'sample.pdf', docx],
    ['an XLSX declared as DOCX', 'sample.xlsx', docx],
    ['a DOCX declared as XLSX', 'sample.docx', xlsx],
    ['a PDF declared as text', 'sample.pdf', 'text/plain'],
  ])('rejects %s (signature mismatch)', (_name, file, type) => {
    expect(isValidFile(fixture(file), type)).toBe(false)
  })

  it('rejects a zip bomb by its compression ratio, without inflating it', () => {
    expect(isValidFile(fixture('bomb.docx'), docx)).toBe(false)
  })

  it('rejects a zip with too many entries', () => {
    const entries: Record<string, Uint8Array> = { 'word/document.xml': text('<w:document/>') }

    for (let index = 0; index <= maxZipEntries; index++) {
      entries[`word/media/${String(index)}.xml`] = text('x')
    }

    expect(isValidFile(zipSync(entries), docx)).toBe(false)
  })

  it('rejects a corrupt zip', () => {
    expect(isValidFile(text('PK\u0003\u0004 not a real zip'), docx)).toBe(false)
  })

  it.each([
    ['NUL bytes', new Uint8Array([0x61, 0x00, 0x62])],
    ['invalid UTF-8', new Uint8Array([0xff, 0xfe, 0xfd])],
  ])('rejects text with %s', (_name, file) => {
    expect(isValidFile(file, 'text/plain')).toBe(false)
  })

  it.each([
    ['an unknown type', text('hello'), 'application/x-msdownload'],
    ['an image', new Uint8Array([0x89, 0x50, 0x4e, 0x47]), 'image/png'],
    ['an empty file', new Uint8Array(), 'text/plain'],
    ['a file over the hard cap', new Uint8Array(maxFileBytes + 1), 'text/plain'],
  ])('rejects %s', (_name, file, type) => {
    expect(isValidFile(file, type)).toBe(false)
  })
})
