<?php

declare(strict_types=1);

namespace App\DocumentRequests\Services;

use App\Models\Document;
use Illuminate\Support\Facades\Storage;

final class DocumentDownloadUrl
{
    private const int TTL_MINUTES = 5;

    /**
     * Types a browser shows without running active content from the file.
     *
     * @var list<string>
     */
    private const array PREVIEWABLE = ['application/pdf', 'image/jpeg', 'image/png', 'text/plain'];

    public function for(Document $document): string
    {
        return $this->sign($document, 'attachment');
    }

    /** An inline URL for the file viewer, or null when the type is download-only. */
    public function preview(Document $document): ?string
    {
        return in_array($document->mime_type, self::PREVIEWABLE, true)
            ? $this->sign($document, 'inline')
            : null;
    }

    private function sign(Document $document, string $disposition): string
    {
        // S3-compatible storage signs URLs with the browser-reachable endpoint.
        // Local storage signs an application URL and must not initialize an S3 client.
        $disk = config('filesystems.default') === 's3'
            ? Storage::disk('s3-browser')
            : Storage::disk();

        return $disk->temporaryUrl(
            $document->storage_key,
            now()->addMinutes(self::TTL_MINUTES),
            [
                'ResponseContentDisposition' => $disposition.'; filename="'.addcslashes($document->original_name, '\\\"').'"',
                'ResponseContentType'        => $document->mime_type,
            ],
        );
    }
}
