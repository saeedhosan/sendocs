import { readFileSync } from 'node:fs'

import { unzipSync, zipSync } from 'fflate'
import { describe, expect, it } from 'vitest'

import { isValidFile, maxCompressionRatio, maxFileBytes, maxUnzippedBytes, maxZipEntries } from '../../app/services/file-validator.js'

const pdf = 'application/pdf'
const docx = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
const xlsx = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
const text = (value: string): Uint8Array => new TextEncoder().encode(value)

function fixture(name: string): Uint8Array {
  return new Uint8Array(readFileSync(new URL(`../fixtures/${name}`, import.meta.url)))
}

/** The sample document with more parts in it. */
function docxWith(parts: Record<string, Uint8Array>, level: 0 | 6 = 6): Uint8Array {
  return zipSync({ ...unzipSync(fixture('sample.docx')), ...parts }, { level })
}

describe('isValidFile', () => {
  it.each([
    ['sample.pdf', pdf],
    ['sample.docx', docx],
    ['sample.xlsx', xlsx],
  ])('accepts %s', async (name, type) => {
    expect(await isValidFile(fixture(name), type)).toBe(true)
  })

  it('accepts UTF-8 text and CSV', async () => {
    expect(await isValidFile(text('Rent: 1 200 ৳'), 'text/plain')).toBe(true)
    expect(await isValidFile(text('a,b\n1,2'), 'text/csv')).toBe(true)
  })

  it.each([
    ['a DOCX declared as PDF', 'sample.docx', pdf],
    ['a PDF declared as DOCX', 'sample.pdf', docx],
    ['an XLSX declared as DOCX', 'sample.xlsx', docx],
    ['a DOCX declared as XLSX', 'sample.docx', xlsx],
    ['a PDF declared as text', 'sample.pdf', 'text/plain'],
  ])('rejects %s (detected type differs)', async (_name, file, type) => {
    expect(await isValidFile(fixture(file), type)).toBe(false)
  })

  it('rejects a zip bomb by its compression ratio, without inflating it', async () => {
    expect(await isValidFile(fixture('bomb.docx'), docx)).toBe(false)
  })

  // Each file is a real document apart from the one limit, so nothing else can
  // be the reason it is rejected.
  it('allows a document at the entry limit and rejects one more', async () => {
    const files = Object.keys(unzipSync(fixture('sample.docx'))).length
    const fill = (count: number): Record<string, Uint8Array> =>
      Object.fromEntries(Array.from({ length: count }, (_, index) => [`word/media/${String(index)}.xml`, text('x')]))

    expect(await isValidFile(docxWith(fill(maxZipEntries - files)), docx)).toBe(true)
    expect(await isValidFile(docxWith(fill(maxZipEntries - files + 1)), docx)).toBe(false)
  })

  it('rejects a document with one part compressed beyond the ratio limit', async () => {
    const zeros = new Uint8Array(1024 * 1024)

    expect(zeros.byteLength / zipSync({ zeros }).byteLength).toBeGreaterThan(maxCompressionRatio)
    expect(await isValidFile(docxWith({ 'word/media/zeros.bin': zeros }), docx)).toBe(false)
  })

  it('rejects a document that unpacks to more than the size limit', async () => {
    const stored = docxWith({ 'word/media/big.bin': new Uint8Array(maxUnzippedBytes) }, 0)

    expect(await isValidFile(stored, docx)).toBe(false)
  })

  it('rejects a plain zip declared as DOCX', async () => {
    expect(await isValidFile(zipSync({ 'notes.txt': text('hello') }), docx)).toBe(false)
  })

  it.each([
    ['a Windows executable declared as text', new Uint8Array([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00, 0x00, 0x00, 0x04]), 'text/plain'],
    ['a PNG declared as PDF', new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 0x49, 0x48, 0x44, 0x52]), pdf],
    ['a PDF header inside text', text('%PDF-1.4 fake'), 'text/plain'],
  ])('rejects %s', async (_name, file, type) => {
    expect(await isValidFile(file, type)).toBe(false)
  })

  it('rejects a corrupt zip', async () => {
    expect(await isValidFile(text('PK\u0003\u0004 not a real zip'), docx)).toBe(false)
  })

  it.each([
    ['NUL bytes', new Uint8Array([0x61, 0x00, 0x62])],
    ['invalid UTF-8', new Uint8Array([0xff, 0xfe, 0xfd])],
  ])('rejects text with %s', async (_name, file) => {
    expect(await isValidFile(file, 'text/plain')).toBe(false)
  })

  it.each([
    ['an unknown type', text('hello'), 'application/x-msdownload'],
    ['a broken image', new Uint8Array([0x89, 0x50, 0x4e, 0x47]), 'image/png'],
    ['an empty file', new Uint8Array(), 'text/plain'],
    ['a file over the hard cap', new Uint8Array(maxFileBytes + 1), 'text/plain'],
  ])('rejects %s', async (_name, file, type) => {
    expect(await isValidFile(file, type)).toBe(false)
  })
})
