<?php

declare(strict_types=1);

use App\DocumentRequests\Services\DocumentDownloadUrl;
use App\Models\Document;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Storage;

test('creates a five minute attachment URL using the browser S3 disk', function (): void {
    Carbon::setTestNow(Carbon::create(2026, 10, 8, 22, 0, 0));
    config(['filesystems.default' => 's3']);

    $document = new Document([
        'storage_key'   => 'requests/request/document.pdf',
        'original_name' => 'tax-2026.pdf',
        'mime_type'     => 'application/pdf',
    ]);

    $disk = Mockery::mock();
    $disk->shouldReceive('temporaryUrl')
        ->once()
        ->with(
            $document->storage_key,
            Mockery::on(static fn ($expiresAt): bool => $expiresAt instanceof Carbon
                && $expiresAt->equalTo(Carbon::create(2026, 10, 8, 22, 5, 0))
            ),
            [
                'ResponseContentDisposition' => 'attachment; filename="tax-2026.pdf"',
                'ResponseContentType'        => 'application/pdf',
            ],
        )
        ->andReturn('https://storage.example.test/signed');

    Storage::shouldReceive('disk')
        ->once()
        ->with('s3-browser')
        ->andReturn($disk);

    expect(app(DocumentDownloadUrl::class)->for($document))
        ->toBe('https://storage.example.test/signed');

    Carbon::setTestNow();
});

test('creates a five minute attachment URL using the configured local disk without S3', function (): void {
    Carbon::setTestNow(Carbon::create(2026, 10, 8, 22, 0, 0));
    config(['filesystems.default' => 'local']);

    $document = new Document([
        'storage_key'   => 'requests/request/document.pdf',
        'original_name' => 'tax-2026.pdf',
        'mime_type'     => 'application/pdf',
    ]);

    $disk = Mockery::mock();
    $disk->shouldReceive('temporaryUrl')
        ->once()
        ->with(
            $document->storage_key,
            Mockery::on(static fn ($expiresAt): bool => $expiresAt instanceof Carbon
                && $expiresAt->equalTo(Carbon::create(2026, 10, 8, 22, 5, 0))
            ),
            [
                'ResponseContentDisposition' => 'attachment; filename="tax-2026.pdf"',
                'ResponseContentType'        => 'application/pdf',
            ],
        )
        ->andReturn('https://storage.example.test/signed');

    Storage::shouldReceive('disk')
        ->once()
        ->withNoArgs()
        ->andReturn($disk);

    expect(app(DocumentDownloadUrl::class)->for($document))
        ->toBe('https://storage.example.test/signed');

    Carbon::setTestNow();
});

test('signs an inline URL only for types the browser shows safely', function (string $mimeType, bool $previewable): void {
    config(['filesystems.default' => 'local']);

    $disk = Mockery::mock();
    $disk->shouldReceive('temporaryUrl')
        ->times($previewable ? 1 : 0)
        ->withArgs(fn (string $key, mixed $expiresAt, array $options): bool => $options === [
            'ResponseContentDisposition' => 'inline; filename="file"',
            'ResponseContentType'        => $mimeType,
        ])
        ->andReturn('https://storage.example.test/inline');
    Storage::shouldReceive('disk')->andReturn($disk);

    $document = new Document(['storage_key' => 'key', 'original_name' => 'file', 'mime_type' => $mimeType]);

    expect(app(DocumentDownloadUrl::class)->preview($document))
        ->toBe($previewable ? 'https://storage.example.test/inline' : null);
})->with([
    ['application/pdf', true],
    ['image/png', true],
    ['image/jpeg', true],
    ['text/plain', true],
    ['text/html', false],
    ['image/svg+xml', false],
    ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', false],
]);
