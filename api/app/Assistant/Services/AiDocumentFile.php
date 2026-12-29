<?php

declare(strict_types=1);

namespace App\Assistant\Services;

use App\Models\Document;
use GuzzleHttp\Psr7\Utils;
use Illuminate\Support\Facades\Storage;
use Psr\Http\Message\StreamInterface;
use RuntimeException;

/**
 * Opens a document's file for the AI service. The API reads it from
 * storage and sends it in the ingest call, so the AI service never
 * fetches a URL and needs no access to storage.
 */
final class AiDocumentFile
{
    /** A read stream of the file; the caller closes it. */
    public function open(Document $document): StreamInterface
    {
        $defaultDisk   = (string) config('filesystems.default');
        $defaultDriver = config("filesystems.disks.{$defaultDisk}.driver");

        // Read through the internal storage endpoint, never the browser one.
        $disk = $defaultDriver === 's3'
            ? Storage::disk('s3')
            : Storage::disk($defaultDisk);

        $stream = $disk->readStream($document->storage_key);

        if (! is_resource($stream)) {
            throw new RuntimeException('The document file could not be read from storage.');
        }

        return Utils::streamFor($stream);
    }
}
