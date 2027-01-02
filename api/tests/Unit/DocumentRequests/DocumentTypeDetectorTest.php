<?php

declare(strict_types=1);

use App\DocumentRequests\Services\DocumentTypeDetector;
use Illuminate\Http\UploadedFile;

/** A minimal Office file: a ZIP with its content types and one real part. */
function officeFile(string $name, string $part, string $contentTypes = '<Types/>'): UploadedFile
{
    $path = tempnam(sys_get_temp_dir(), 'office');
    $zip  = new ZipArchive();
    $zip->open($path, ZipArchive::OVERWRITE);
    $zip->addFromString('[Content_Types].xml', $contentTypes);
    $zip->addFromString($part, '<xml/>');
    $zip->close();

    return new UploadedFile($path, $name, test: true);
}

const PDF_CONTENT  = "%PDF-1.4\n%%EOF";
const PNG_CONTENT  = "\x89PNG\r\n\x1a\n\x00\x00\x00\x0dIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x06\x00\x00\x00";
const JPEG_CONTENT = "\xFF\xD8\xFF\xE0\x00\x10JFIF\x00\x01\x01\x00\x00\x01\x00\x01\x00\x00\xFF\xD9";

it('accepts a file whose content matches its extension', function (UploadedFile $file, string $extension, string $mimeType): void {
    expect((new DocumentTypeDetector())->detect($file))->toBe(['extension' => $extension, 'mimeType' => $mimeType]);
})->with([
    'pdf'            => [fn () => UploadedFile::fake()->createWithContent('a.pdf', PDF_CONTENT), 'pdf', 'application/pdf'],
    'uppercase name' => [fn () => UploadedFile::fake()->createWithContent('A.PDF', PDF_CONTENT), 'pdf', 'application/pdf'],
    'png'            => [fn () => UploadedFile::fake()->createWithContent('a.png', PNG_CONTENT), 'png', 'image/png'],
    'jpg'            => [fn () => UploadedFile::fake()->createWithContent('a.jpg', JPEG_CONTENT), 'jpg', 'image/jpeg'],
    'jpeg'           => [fn () => UploadedFile::fake()->createWithContent('a.jpeg', JPEG_CONTENT), 'jpeg', 'image/jpeg'],
    'csv'            => [fn () => UploadedFile::fake()->createWithContent('a.csv', "name,total\nAda,10\n"), 'csv', 'text/csv'],
    'txt'            => [fn () => UploadedFile::fake()->createWithContent('a.txt', 'Plain notes.'), 'txt', 'text/plain'],
    'docx'           => [fn (): UploadedFile => officeFile('a.docx', 'word/document.xml'), 'docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
    'xlsx'           => [fn (): UploadedFile => officeFile('a.xlsx', 'xl/workbook.xml'), 'xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
]);

it('rejects a file whose content does not match its extension', function (UploadedFile $file): void {
    expect((new DocumentTypeDetector())->detect($file))->toBeNull();
})->with([
    'unknown extension' => [fn () => UploadedFile::fake()->createWithContent('a.html', '<p>Hi</p>')],
    'png as pdf'        => [fn () => UploadedFile::fake()->createWithContent('a.pdf', PNG_CONTENT)],
    'pdf as png'        => [fn () => UploadedFile::fake()->createWithContent('a.png', PDF_CONTENT)],
    'pdf as jpg'        => [fn () => UploadedFile::fake()->createWithContent('a.jpg', PDF_CONTENT)],
    'pdf as txt'        => [fn () => UploadedFile::fake()->createWithContent('a.txt', PDF_CONTENT)],
    'text as csv'       => [fn () => UploadedFile::fake()->createWithContent('a.csv', 'one column')],
    'text as docx'      => [fn () => UploadedFile::fake()->createWithContent('a.docx', 'not a zip')],
    'excel as docx'     => [fn (): UploadedFile => officeFile('a.docx', 'xl/workbook.xml')],
    'word as xlsx'      => [fn (): UploadedFile => officeFile('a.xlsx', 'word/document.xml')],
    'macros in docx'    => [fn (): UploadedFile => officeFile('a.docx', 'word/document.xml', '<Types>macroEnabled</Types>')],
]);
